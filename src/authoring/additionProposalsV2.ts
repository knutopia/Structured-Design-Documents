import { readFile } from "node:fs/promises";
import { computeBundleFingerprint, stringifyCanonicalJson } from "../bundle/fingerprint.js";
import type { Bundle } from "../bundle/types.js";
import { getBundleValidationProfileFallback } from "../bundle/toolDefaults.js";
import { compileSource } from "../compiler/compileSource.js";
import { edgeMembershipEligibility, nodeMembershipEligibility, normalizeMembershipReferences } from "../diagrams/membership.js";
import { sortDiagnostics, type Diagnostic } from "../diagnostics/types.js";
import { createGuidanceCatalog } from "./guidedAddition/catalog.js";
import { createGuidedOpaqueId } from "./guidedAddition/identifiers.js";
import { proposedEdge } from "./guidedAddition/v2/newAddition.js";
import { semanticEdgeIdentity } from "../relationships/edgeIdentity.js";
import { createGuidedDocumentSnapshotV2, createNewGuidedDocumentSnapshotV2 } from "./guidedAddition/v2/snapshot.js";
import type { CompletedAdditionProposalV2 } from "./guidedAddition/v2/contracts.js";
import type { ChangeOperation, ChangeSetResult, ChangeSetMode, ProfileId, ViewId } from "./contracts.js";
import { createChangeSetJournal, type ChangeSetJournal } from "./journal.js";
import { executeChangeOperations } from "./mutations.js";
import { createEmptyDocumentBootstrap } from "./bootstrap.js";
import { computeDocumentRevision, normalizeTextToLf } from "./revisions.js";
import type { AuthoringWorkspace } from "./workspace.js";
import { createWarningReview, verifyProposal } from "./additionProposalsV1.js";

export interface ApplyAdditionProposalV2Args {
  proposal: CompletedAdditionProposalV2;
  mode?: ChangeSetMode;
  validate_profile?: ProfileId;
  projection_views?: ViewId[];
  projection_diagrams?: string[];
  accepted_warning_token?: string;
}
const same = (a: unknown, b: unknown) => stringifyCanonicalJson(a) === stringifyCanonicalJson(b);
const keys = (v: unknown, allowed: string[]) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every(k => allowed.includes(k));

export async function applyAdditionProposalV2(
  workspace: AuthoringWorkspace,
  bundle: Bundle,
  args: ApplyAdditionProposalV2Args,
  journal: ChangeSetJournal = createChangeSetJournal(workspace)
) {
  const proposal = args.proposal;
  const context = proposal?.document_context;
  const path = typeof context?.path === "string" ? context.path : context?.document_ref ?? "";
  const mode = args.mode ?? "dry_run";
  const error = (message: string, code = "guided_addition.choice_unavailable"): Diagnostic => ({ stage: "authoring", code, severity: "error", message, file: path });
  const reject = async (diagnostics: Diagnostic[]) => {
    const changeSet: ChangeSetResult = {
      kind: "sdd-change-set",
      change_set_id: journal.createChangeSetId(),
      path,
      origin: "apply_addition_proposal",
      document_effect: "updated",
      base_revision: context?.base_revision,
      mode,
      status: "rejected",
      undo_eligible: false,
      operations: [],
      summary: {
        node_insertions: [], node_deletions: [], node_renames: [], property_changes: [],
        edge_insertions: [], edge_deletions: [], ordering_changes: []
      },
      diagnostics: sortDiagnostics(diagnostics)
    };
    if (mode === "dry_run") await journal.recordChangeSet(changeSet);
    return {
      kind: "sdd-addition-proposal-result" as const,
      proposal,
      base_revision: context?.base_revision,
      mode,
      status: "rejected" as const,
      change_set: changeSet,
      created_targets: [],
      diagnostics: changeSet.diagnostics
    };
  };
  if (
    !proposal || proposal.kind !== "sdd-addition-proposal" || proposal.proposal_version !== "2.0" ||
    !keys(context, ["document_ref", "path", "document_precondition", "base_revision", "bundle_fingerprint"]) ||
    typeof context?.path !== "string" || !context.path || typeof context.document_ref !== "string" ||
    typeof context.base_revision !== "string" || typeof context.bundle_fingerprint !== "string" ||
    !keys(proposal.intent, ["kind", "proposal", "element"]) || !Array.isArray(proposal.assignments) ||
    (mode !== "dry_run" && mode !== "commit")
  ) {
    return reject([error("Invalid v2 proposal shape or version")]);
  }
  const { proposal_id, ...withoutId } = proposal;
  if (proposal_id !== createGuidedOpaqueId("addp", withoutId)) return reject([error("Proposal identity does not match its content")]);
  let resolved: ReturnType<AuthoringWorkspace["resolveDocumentPath"]>;
  try {
    resolved = workspace.resolveDocumentPath(context.path);
  } catch {
    return reject([error("Invalid document path")]);
  }
  if (context.document_ref !== resolved.publicPath || context.path !== resolved.publicPath || (context.document_precondition !== undefined && context.document_precondition !== "must_not_exist")) return reject([error("Invalid document context")]);
  if (computeBundleFingerprint(bundle) !== context.bundle_fingerprint) return reject([error("Bundle fingerprint has changed", "guided_addition.state_stale")]);
  const creates = context.document_precondition === "must_not_exist";
  let text: string;
  try {
    text = normalizeTextToLf(await readFile(resolved.absolutePath, "utf8"));
    if (creates) return reject([error("Document already exists", "guided_addition.state_stale")]);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    if (!creates) return reject([error("Document does not exist", "sdd.document_missing")]);
    text = createEmptyDocumentBootstrap(bundle).text;
  }
  if (computeDocumentRevision(text) !== context.base_revision) return reject([error("Document revision has changed", "guided_addition.state_stale")]);
  const descriptor = bundle.contracts.diagram_membership;
  let snapshot: ReturnType<typeof createGuidedDocumentSnapshotV2>;
  try {
    snapshot = creates
      ? createNewGuidedDocumentSnapshotV2(bundle, { document_ref: resolved.publicPath, path: resolved.publicPath })
      : createGuidedDocumentSnapshotV2(bundle, { document_ref: resolved.publicPath, path: resolved.publicPath, text });
  } catch (cause) {
    const sourceDiagnostics = cause && typeof cause === "object" && "diagnostics" in cause ? (cause as { diagnostics?: unknown }).diagnostics : undefined;
    return reject(Array.isArray(sourceDiagnostics) ? sourceDiagnostics as Diagnostic[] : [error("Cannot inspect document")]);
  }
  const membershipErrors = snapshot.diagnostics.filter(item => item.severity === "error");
  if (membershipErrors.length) return reject(membershipErrors);
  const compiled = compileSource({ path: resolved.publicPath, text }, bundle);
  if (!creates && !compiled.graph) return reject(compiled.diagnostics);
  const graph = compiled.graph ?? { nodes: [], edges: [] };
  const operations: ChangeOperation[] = [];
  let createdTargets: ReturnType<typeof verifyProposal>["createdTargets"] = [];
  let diagnostics: Diagnostic[] = [];
  const inner = proposal.intent.kind === "ordinary_addition" || proposal.intent.kind === "create_diagram"
    ? proposal.intent.proposal
    : undefined;
  if (inner) {
    if (
      !inner.addition || !["standalone_node", "relationship"].includes(inner.addition.kind) ||
      !inner.document_context || !Array.isArray(inner.node_organization)
    ) return reject([error("Malformed inner proposal")]);
    if (!keys(proposal.intent, ["kind", "proposal"]) || !same(inner.document_context, context)) return reject([error("Inner proposal context does not match")]);
    const node = inner.addition.kind === "standalone_node"
      ? inner.addition.node
      : inner.addition.new_node;
    const relationship = inner.addition?.kind === "relationship" ? inner.addition.relationship : undefined;
    if (
      (node && (!Array.isArray(node.fields) || node.fields.some(f => !f || typeof f.field_id !== "string"))) ||
      (relationship && (!Array.isArray(relationship.fields) || relationship.fields.some(f => !f || typeof f.field_id !== "string")))
    ) return reject([error("Malformed proposal fields")]);
    if (descriptor && (
      node?.fields?.some(f => f.field_id === `node_property:${descriptor.membership_property}`) ||
      relationship?.fields?.some(f => f.field_id === `edge_property:${descriptor.membership_property}`)
    )) return reject([error("Membership must use assignments")]);
    if (proposal.intent.kind === "create_diagram") {
      const typeField = node?.fields?.find(f => f.field_id === `node_property:${descriptor?.type_property}`);
      if (
        !descriptor || inner.addition.kind !== "standalone_node" ||
        node?.node_type !== descriptor.declaration_type || !typeField ||
        !snapshot.capability.enabled_view_ids.includes(typeField.raw_value) || proposal.assignments.length
      ) return reject([error("Invalid diagram declaration")]);
    } else if (descriptor && node?.node_type === descriptor.declaration_type) return reject([error("Diagram declaration requires create intent")]);
    // Metadata is never a relationship endpoint or organization anchor.
    const isMetadataRef = (value: unknown): boolean => {
      if (!value || typeof value !== "object") return false;
      if (Array.isArray(value)) return value.some(isMetadataRef);
      const record = value as Record<string, unknown>;
      if (record.kind === "existing_node" && graph.nodes.find(n => n.id === record.node_id)?.type === descriptor?.declaration_type) return true;
      return Object.values(record).some(isMetadataRef);
    };
    if (isMetadataRef(inner.addition) || isMetadataRef(inner.node_organization)) return reject([error("Diagram metadata cannot be an anchor")]);
    try {
      const verified = verifyProposal(createGuidanceCatalog(bundle), snapshot.base, inner, path);
      if (verified.diagnostics.some(d => d.severity === "error")) return reject(verified.diagnostics);
      operations.push(...verified.operations);
      createdTargets = verified.createdTargets;
      diagnostics = verified.diagnostics;
    } catch {
      return reject([error("Malformed inner proposal")]);
    }
  } else if (proposal.intent.kind !== "assign_existing" || !keys(proposal.intent, ["kind", "element"])) return reject([error("Invalid proposal intent")]);
  if (proposal.assignments.length && !descriptor) return reject([error("Named diagrams are unsupported")]);
  const seen = new Set<string>();
  for (const assignment of proposal.assignments) {
    if (
      !keys(assignment, ["element", "diagram_ids"]) ||
      !["content", "new_node", "existing"].includes(assignment.element) ||
      !Array.isArray(assignment.diagram_ids) || !assignment.diagram_ids.length ||
      assignment.diagram_ids.some(id => typeof id !== "string") ||
      new Set(assignment.diagram_ids).size !== assignment.diagram_ids.length || seen.has(assignment.element)
    ) return reject([error("Invalid assignment")]);
    seen.add(assignment.element);
    let handle: string | undefined;
    let node: typeof graph.nodes[number] | undefined;
    let edge: typeof graph.edges[number] | undefined;
    let existing: string[] = [];
    if (assignment.element === "existing" && proposal.intent.kind === "assign_existing") {
      const ref = proposal.intent.element;
      if (ref?.kind === "node" && keys(ref, ["kind", "handle", "node_id"])) {
        const source = snapshot.base.nodes.find(n => n.handle === ref.handle && n.node_id === ref.node_id);
        node = graph.nodes.find(n => n.id === source?.node_id);
        handle = source?.handle;
        existing = snapshot.node_assignments.find(n => n.node_id === node?.id)?.diagram_ids ?? [];
      } else if (ref?.kind === "edge" && keys(ref, ["kind", "handle"])) {
        const source = snapshot.edges.find(e => e.handle === ref.handle);
        if (source) {
          edge = source;
          handle = source.handle;
          existing = source.explicit_diagram_ids;
        }
      }
    } else if (inner && assignment.element !== "existing") {
      const newNode = inner.addition.kind === "standalone_node" ? inner.addition.node : inner.addition.new_node;
      const isNode = assignment.element === "new_node" || inner.addition.kind === "standalone_node";
      if (isNode && newNode && (assignment.element !== "new_node" || inner.addition.kind === "relationship")) {
        node = { id: newNode.node_id, type: newNode.node_type, name: newNode.name, props: {} };
        handle = createdTargets.find(t => t.kind === "node")?.temp_handle;
      } else if (!isNode && inner.addition.kind === "relationship") {
        const rel = inner.addition.relationship;
        const id = (ref: typeof rel.from) => ref.kind === "existing_node" ? ref.node_id : newNode?.node_id ?? "";
        edge = {
          from: id(rel.from), to: id(rel.to), type: rel.triple.relationship_type,
          to_name: null, event: null, guard: null, effect: null, props: {}
        };
        handle = createdTargets.find(t => t.kind === "edge")?.temp_handle;
      }
    }
    if (!handle || (!node && !edge)) return reject([error("Assignment element is unavailable")]);
    for (const id of assignment.diagram_ids) {
      const diagram = snapshot.diagrams.find(d => d.diagram_id === id);
      const view = bundle.views.views.find(v => v.id === diagram?.view_id);
      const newNode = inner?.addition.kind === "relationship" ? inner.addition.new_node : undefined;
      const endpoint = (id: string) => graph.nodes.find(n => n.id === id) ?? (newNode?.node_id === id ? { id, type: newNode.node_type, name: newNode.name, props: {} } : undefined);
      if (!diagram || !view) return reject([error(`Diagram '${id}' is unavailable or incompatible`)]);
      const eligibility = node
        ? nodeMembershipEligibility(node, view, bundle)
        : edgeMembershipEligibility(edge!, endpoint(edge!.from), endpoint(edge!.to), view, bundle);
      if (!eligibility.eligible) return reject([error(`Diagram '${id}' is unavailable or incompatible`)]);
    }
    const added = assignment.diagram_ids.filter(id => !existing.includes(id));
    if (added.length) {
      const raw_value = normalizeMembershipReferences([...existing, ...added], bundle);
      operations.push(node
        ? { kind: "set_node_property", node_handle: handle, key: descriptor!.membership_property, value_kind: "quoted_string", raw_value }
        : { kind: "set_edge_property", edge_handle: handle, key: descriptor!.membership_property, value_kind: "quoted_string", raw_value });
    }
  }
  if (proposal.intent.kind === "assign_existing" && (!seen.has("existing") || seen.size !== 1)) return reject([error("Existing assignment requires exactly one target set")]);
  if (!operations.length) return { kind: "sdd-addition-proposal-no-change" as const, proposal, base_revision: context.base_revision, mode, diagnostics: [] as Diagnostic[] };
  const reviewWarnings = (candidate: Readonly<ChangeSetResult>) => {
    const edge = inner ? proposedEdge(inner) : undefined;
    const duplicateRule = bundle.contracts.common_rules.find(rule => rule.rule_logic?.kind === "duplicate_edge_identity");
    const duplicateWarnings = candidate.diagnostics.filter(item => item.code === `validate.${duplicateRule?.id}`);
    // Validation also reports duplicates elsewhere in the document. Only use the
    // proposed relationship's friendly label when its warning is unambiguous.
    const identifiesProposal = edge && duplicateWarnings.length === 1 &&
      duplicateWarnings[0].relatedIds?.[0] === edge.from && duplicateWarnings[0].relatedIds?.[1] === edge.to &&
      snapshot.edges.some(existing => semanticEdgeIdentity(existing, bundle) === semanticEdgeIdentity(edge, bundle));
    const warningProposal = identifiesProposal && inner ? inner : { proposal_id: proposal.proposal_id, document_context: context };
    return createWarningReview(bundle, warningProposal, candidate, proposal.proposal_id);
  };
  let guarded: ReturnType<typeof createWarningReview>;
  const executed = await executeChangeOperations(
    workspace,
    bundle,
    {
      path: resolved.publicPath,
      base_revision: context.base_revision,
      mode,
      operations,
      validate_profile: args.validate_profile ?? getBundleValidationProfileFallback(bundle),
      projection_views: args.projection_views,
      projection_diagrams: args.projection_diagrams,
      origin: "apply_addition_proposal",
      allowEmptyTemplateBootstrap: creates,
      ...(creates ? {
        initialDocument: {
          kind: "must_not_exist" as const,
          text,
          existsDiagnostic: error("Document already exists", "guided_addition.state_stale")
        }
      } : {}),
      ...(mode === "commit" ? {
        preCommitGuard: (candidate: Readonly<ChangeSetResult>) => {
          guarded = reviewWarnings(candidate);
          return !guarded || args.accepted_warning_token === guarded.acceptance_token
            ? []
            : [error("The exact warning set must be accepted", "guided_addition.warning_acceptance_required")];
        }
      } : {})
    },
    journal
  );
  const warning = guarded ?? reviewWarnings(executed.changeSet);
  const mappedTargets = executed.changeSet.status === "applied" ? createdTargets.flatMap((target) => {
    const handle = executed.tempHandleMapping.get(target.temp_handle);
    return handle ? [{
      local_id: target.local_id,
      kind: target.kind,
      handle,
      ...(target.parent_local_id ? { parent_local_id: target.parent_local_id } : {})
    }] : [];
  }) : [];
  return {
    kind: "sdd-addition-proposal-result" as const,
    proposal,
    base_revision: context.base_revision,
    resulting_revision: executed.changeSet.resulting_revision,
    mode,
    status: executed.changeSet.status,
    change_set: executed.changeSet,
    created_targets: mappedTargets,
    diagnostics: sortDiagnostics([...diagnostics, ...executed.changeSet.diagnostics]),
    ...(warning ? { warning_review: warning } : {})
  };
}

export type ApplyAdditionProposalV2Result = Awaited<ReturnType<typeof applyAdditionProposalV2>>;
