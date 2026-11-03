import type { Bundle } from "../../../bundle/types.js";
import { computeBundleFingerprint, stringifyCanonicalJson } from "../../../bundle/fingerprint.js";
import { createGuidedOpaqueId } from "../identifiers.js";
import { createGuidedAdditionEngineV1 } from "../v1/planner.js";
import { browseId, eligibilityExplanation, namedBrowsePage } from "./browsing.js";
import { eligibilityNew, eligibleNew, matches, proposedEndpoints } from "./newAddition.js";
import { edgeMembershipEligibility, nodeMembershipEligibility } from "../../../diagrams/membership.js";
import { GuidedAdditionV1DomainError, type GuidedAdditionResultV1, type GuidedAdditionStateV1 } from "../v1/contracts.js";
import type { BeginGuidedAdditionRequestV2, ExistingElementRefV2, GuidedAdditionActionV2, GuidedAdditionResultV2, GuidedAdditionRuntimeV2, GuidedAdditionStateV2, GuidedDocumentSnapshotV2, GuidedChoiceV2 } from "./contracts.js";

/** The v1 engine owns ordinary authoring and organization; v2 owns its entry and presentation. */
export function createGuidedAdditionRuntimeV2(bundle: Bundle): GuidedAdditionRuntimeV2 {
  const ordinary = createGuidedAdditionEngineV1(bundle);
  const descriptor = bundle.contracts.diagram_membership;
  const enabled = bundle.views.views.filter((view) => view.projection.named_diagrams?.enabled);
  const fingerprint = computeBundleFingerprint(bundle);
  function assertBinding(snapshot: GuidedDocumentSnapshotV2, state?: GuidedAdditionStateV2): void {
    if (snapshot.kind !== "sdd-guided-document-snapshot-v2" || snapshot.snapshot_version !== "2.0" || snapshot.base.bundle_fingerprint !== fingerprint) throw new Error("Guided Addition snapshot does not match this bundle.");
    if (state && (state.kind !== "sdd-guided-addition-state" || state.workflow_version !== "2.0" || state.document_context.revision !== snapshot.base.revision || state.document_context.bundle_fingerprint !== fingerprint || state.document_context.document_ref !== snapshot.base.document_ref || state.document_context.document_precondition !== snapshot.base.document_precondition)) throw new Error("Guided Addition state no longer matches the document.");
  }
  const diagramName = (snapshot: GuidedDocumentSnapshotV2, id: string) => { const d = snapshot.diagrams.find(x => x.diagram_id === id); return `${d?.name ?? id} (${id})`; };
  const compatible = (snapshot: GuidedDocumentSnapshotV2, proposal: import("../v1/contracts.js").CompletedAdditionProposalV1, element: "content" | "new_node") => snapshot.diagrams.filter(d => { const view = enabled.find(v => v.id === d.view_id); return !!view && eligibleNew(proposal, view, bundle, element); });
  const reasonFor = (snapshot: GuidedDocumentSnapshotV2, proposal: import("../v1/contracts.js").CompletedAdditionProposalV1, id: string, element: "content" | "new_node") => { const view = enabled.find(v => v.id === snapshot.diagrams.find(d => d.diagram_id === id)?.view_id); const value = view ? eligibilityNew(proposal, view, bundle, element) : { eligible: false as const, reason: "view_disabled" }; return value.eligible ? "" : eligibilityExplanation(value.reason); };
  function suggested(state: GuidedAdditionStateV2): string | undefined {
    const ids = [...new Set(Object.values(state.selectors).filter((s): s is { kind: "named"; diagram_id: string } => s.kind === "named").map(s => s.diagram_id))];
    return ids.length === 1 ? ids[0] : undefined;
  }
  function newPage(snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2): GuidedAdditionResultV2 {
    if (state.progress.kind !== "new_assignment") throw new Error("Invalid addition state.");
    const { proposal, phase } = state.progress;
    const make = (choice_id: string, display: string, action: GuidedAdditionActionV2): GuidedChoiceV2 => ({ choice_id, display, action });
    let title = ""; const lines: string[] = []; let choices: GuidedChoiceV2[] = [];
    if (phase === "reuse") {
      title = "Matching relationships already exist"; lines.push("Choose an occurrence to assign it, or create a separate relationship.");
      choices = matches(snapshot, proposal, bundle).map(e => {
        const label = (id: string) => { const n = snapshot.base.nodes.find(x => x.node_id === id); return n ? `${n.name} (${id})` : id; };
        const details = [e.event && `trigger: ${e.event}`, e.guard && `condition: ${e.guard}`, e.effect && `effect: ${e.effect}`, ...Object.entries(e.props).filter(([key]) => key !== descriptor?.membership_property).map(([key, value]) => `${key}: ${value}`)].filter(Boolean);
        return make(e.handle, `${label(e.from)} ${e.type} ${label(e.to)}${details.length ? ` — ${details.join(", ")}` : ""} — line ${e.line}`, { kind: "choose_element", element: { kind: "edge", handle: e.handle } });
      });
      choices.push(make("new", "Create another relationship", { kind: "continue" }));
    } else if (phase === "suggest") {
      title = "Assign this addition to diagrams";
      const diagrams = compatible(snapshot, proposal, "content");
      const selected = suggested(state);
      const incompatible = (state.assignments.find(a => a.element === "content")?.diagram_ids ?? []).filter(id => !diagrams.some(d => d.diagram_id === id));
      const staleNode = (state.assignments.find(a => a.element === "new_node")?.diagram_ids ?? []).filter(id => !compatible(snapshot, proposal, "new_node").some(d => d.diagram_id === id));
      if (incompatible.length) lines.push(...incompatible.map(id => `Previously chosen ${diagramName(snapshot, id)} cannot include this addition: ${reasonFor(snapshot, proposal, id, "content")}. Choose assignments again.`));
      if (staleNode.length) {
        lines.push(`The independent node assignment to ${staleNode.map(id => diagramName(snapshot, id)).join(", ")} is no longer compatible.`);
        choices.push(make("clear_node", "Clear incompatible independent node assignments", { kind: "set_assignments", assignments: state.assignments.map(a => a.element === "new_node" ? { ...a, diagram_ids: a.diagram_ids.filter(id => !staleNode.includes(id)) } : a).filter(a => a.diagram_ids.length > 0) }));
      }
      const selectedNames = [...new Set(Object.values(state.selectors).filter(s => s.kind === "named").map(s => s.kind === "named" ? s.diagram_id : ""))];
      if (selectedNames.length > 1) lines.push(`Different browsing steps selected ${selectedNames.map(id => diagramName(snapshot, id)).join(" and ")}. Choose assignments explicitly.`);
      if (!snapshot.diagrams.length) lines.push("There are no named diagrams yet. The addition will remain unassigned.");
      else if (selected && !diagrams.some(d => d.diagram_id === selected)) lines.push(`${diagramName(snapshot, selected)} cannot include this addition: ${reasonFor(snapshot, proposal, selected, "content")}. Choose a compatible diagram or leave it unassigned.`);
      else if (!diagrams.length) lines.push("No named diagram can include this addition.");
      if (selected && !staleNode.length && diagrams.some(d => d.diagram_id === selected)) choices.push(make("suggested", `Add to ${diagramName(snapshot, selected)}`, { kind: "choose_assignment", choice: "suggested" }));
      if (diagrams.length && !staleNode.length) choices.push(make("choose", "Choose diagrams", { kind: "choose_assignment", choice: "choose" }));
      if (!staleNode.length) choices.push(make("unassigned", "Leave unassigned", { kind: "choose_assignment", choice: "unassigned" }));
    } else {
      const element: "content" | "new_node" = phase === "content" ? "content" : "new_node";
      title = phase === "content" ? "Choose diagrams for this addition" : "Assign the new node independently";
      if (phase === "new_node") lines.push("An independent assignment keeps the node included separately from its relationships. The default is no explicit assignment.");
      const selected = state.assignments.find(a => a.element === element)?.diagram_ids ?? [];
      const diagrams = compatible(snapshot, proposal, element);
      choices = diagrams.map(d => {
        const ids = selected.includes(d.diagram_id) ? selected.filter(id => id !== d.diagram_id) : [...selected, d.diagram_id];
        const rest = state.assignments.filter(a => a.element !== element);
        return make(d.diagram_id, `${selected.includes(d.diagram_id) ? "[x]" : "[ ]"} ${diagramName(snapshot, d.diagram_id)}`, { kind: "set_assignments", assignments: [...rest, ...(ids.length ? [{ element, diagram_ids: ids }] : [])] });
      });
      const invalid = selected.filter(id => !diagrams.some(d => d.diagram_id === id));
      choices.unshift(...invalid.map(id => make(`invalid:${id}`, `[x] ${diagramName(snapshot, id)} — incompatible; deselect`, { kind: "set_assignments", assignments: [...state.assignments.filter(a => a.element !== element), ...(selected.filter(value => value !== id).length ? [{ element, diagram_ids: selected.filter(value => value !== id) }] : [])] })));
      if (!choices.length) lines.push("No compatible diagrams are available.");
      if (!invalid.length) choices.push(make("done", "Done", { kind: "continue" }));
    }
    return { kind: "sdd-guided-addition-step", api_version: "2.0", state, page: { kind: "choice", page_id: `guided-v2:new:${phase}`, title, lines, choices }, diagnostics: [] };
  }
  function finishNew(snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2): GuidedAdditionResultV2 {
    if (state.progress.kind !== "new_assignment") throw new Error("Invalid addition state.");
    const { proposal, review } = state.progress;
    for (const assignment of state.assignments) if ((assignment.element !== "content" && assignment.element !== "new_node") || assignment.diagram_ids.some(id => !compatible(snapshot, proposal, assignment.element as "content" | "new_node").some(d => d.diagram_id === id))) throw new Error("An assignment is no longer compatible; choose diagrams again.");
    const body = { kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: proposal.document_context, intent: { kind: "ordinary_addition" as const, proposal }, assignments: state.assignments };
    const content = state.assignments.find(a => a.element === "content")?.diagram_ids ?? [];
    const nodeTargets = state.assignments.find(a => a.element === "new_node")?.diagram_ids ?? [];
    const endpoints = proposedEndpoints(proposal);
    const lines = [...review.lines, content.length ? `Assign ${proposal.addition.kind === "relationship" ? "relationship" : "node"} to ${content.map(id => diagramName(snapshot, id)).join(", ")}.` : `Leave ${proposal.addition.kind === "relationship" ? "relationship" : "node"} unassigned.`, ...(nodeTargets.length ? [`Assign new node independently to ${nodeTargets.map(id => diagramName(snapshot, id)).join(", ")}.`] : []), ...content.flatMap(id => { const d = snapshot.diagrams.find(x => x.diagram_id === id)!; const newly = endpoints.filter(n => !d.node_ids.includes(n.id)); return newly.length ? [`${diagramName(snapshot, id)} will also include ${newly.map(n => `${n.name} (${n.id})`).join(" and ")} as ${newly.length === 1 ? "a relationship endpoint" : "relationship endpoints"}.`] : []; })];
    const effects = state.assignments.map(a => ({ element: a.element, existing_diagram_ids: [], added_diagram_ids: a.diagram_ids, resulting_diagram_ids: a.diagram_ids, endpoint_node_ids: a.element === "content" ? endpoints.filter(n => a.diagram_ids.some(id => !snapshot.diagrams.find(d => d.diagram_id === id)?.node_ids.includes(n.id))).map(n => n.id) : [] }));
    return { kind: "sdd-guided-addition-complete", api_version: "2.0", state, proposal: { ...body, proposal_id: createGuidedOpaqueId("addp", body) }, review: { title: review.title, lines, effects }, diagnostics: [] };
  }
  function eligible(snapshot: GuidedDocumentSnapshotV2, diagramId: string, element: ExistingElementRefV2): boolean {
    const diagram = snapshot.diagrams.find((value) => value.diagram_id === diagramId);
    const view = enabled.find((value) => value.id === diagram?.view_id);
    if (!view) return false;
    const node = (id: string) => { const n = snapshot.base.nodes.find((value) => value.node_id === id); return n ? { id: n.node_id, type: n.node_type, name: n.name, props: {} } : undefined; };
    if (element.kind === "node") { const n = node(element.node_id); return !!n && snapshot.base.nodes.some(value => value.node_id === element.node_id && value.handle === element.handle) && nodeMembershipEligibility(n, view, bundle).eligible; }
    const e = snapshot.edges.find((value) => value.handle === element.handle);
    return !!e && edgeMembershipEligibility(e, node(e.from), node(e.to), view, bundle).eligible;
  }
  function existingPage(snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2): GuidedAdditionResultV2 {
    const progress = state.progress;
    const choice = (choice_id: string, display: string, action: GuidedAdditionActionV2, description?: string): GuidedChoiceV2 => ({ choice_id, display, action, ...(description ? { description } : {}) });
    let title = ""; let lines: string[] = []; let choices: GuidedChoiceV2[] = [];
    if (progress.kind === "select_target") {
      title = "Choose a named diagram";
      choices = snapshot.diagrams.filter((d) => enabled.some(v => v.id === d.view_id) && (!progress.anchor || eligible(snapshot, d.diagram_id, progress.anchor))).map(d => choice(d.diagram_id, `${d.name} — ${d.diagram_id} — ${enabled.find(v => v.id === d.view_id)?.name}`, { kind: "choose_target", diagram_id: d.diagram_id }));
      if (!choices.length) { lines = [snapshot.diagrams.length && progress.anchor ? "No named diagram can include this node." : "Create a named diagram before assigning existing content."]; choices = [choice("back", "Return to entry choices", { kind: "back" })]; }
    } else if (progress.kind === "select_element_kind") {
      title = "What would you like to assign?"; lines = [`Diagram: ${snapshot.diagrams.find(d => d.diagram_id === progress.diagram_id)?.name} (${progress.diagram_id})`];
      choices = [choice("node", "Node", { kind: "choose_element_kind", element_kind: "node" }), choice("edge", "Relationship", { kind: "choose_element_kind", element_kind: "edge" })];
    } else if (progress.kind === "select_element") {
      const diagram = snapshot.diagrams.find(d => d.diagram_id === progress.diagram_id)!;
      title = `Choose a ${progress.element_kind === "node" ? "node" : "relationship"} to add`; lines = [`Diagram: ${diagram.name} (${diagram.diagram_id})`];
      if (progress.element_kind === "node") choices = snapshot.base.nodes.flatMap(n => {
        const element = { kind: "node" as const, handle: n.handle, node_id: n.node_id };
        if (!eligible(snapshot, diagram.diagram_id, element)) return [];
        const reasons = diagram.inclusions.find(i => i.node_id === n.node_id)?.reasons ?? [];
        const status = reasons.includes("explicit_node") ? "explicitly assigned" : reasons.includes("assigned_edge_endpoint") ? "included through a relationship" : "not included";
        return [choice(n.handle, `${n.name} (${n.node_id}, ${n.node_type}) — ${status}`, { kind: "choose_element", element })];
      });
      else choices = snapshot.edges.flatMap(e => {
        const element = { kind: "edge" as const, handle: e.handle }; if (!eligible(snapshot, diagram.diagram_id, element)) return [];
        const details = [e.event && `trigger: ${e.event}`, e.guard && `condition: ${e.guard}`, e.effect && `effect: ${e.effect}`, ...Object.entries(e.props).filter(([k]) => k !== descriptor?.membership_property).map(([k,v]) => `${k}: ${v}`)].filter(Boolean).join(", ");
        const names = (id: string) => { const n = snapshot.base.nodes.find(x => x.node_id === id); return n ? `${n.name} (${id})` : id; };
        return [choice(e.handle, `${names(e.from)} ${e.type} ${names(e.to)}${details ? ` — ${details}` : ""} — line ${e.line}${e.explicit_diagram_ids.includes(diagram.diagram_id) ? " — explicitly assigned" : ""}`, { kind: "choose_element", element })];
      });
      if (!choices.length) { lines.push("No eligible content is available. Choose another diagram or content type."); choices.push(choice("back", "Choose another content type", { kind: "back" })); }
    } else if (progress.kind === "select_assignments" && progress.element) {
      title = "Choose diagram assignments"; lines = ["Select additional diagrams, then choose Done. Existing assignments will be kept."];
      const selected = state.assignments.find(a => a.element === "existing")?.diagram_ids ?? [];
      const saved = progress.element.kind === "node" ? snapshot.node_assignments.find(n => n.node_id === (progress.element as {node_id: string}).node_id)?.diagram_ids ?? [] : snapshot.edges.find(e => e.handle === progress.element!.handle)?.explicit_diagram_ids ?? [];
      if (saved.length) lines.push(`Already assigned and kept: ${saved.map(id => { const d = snapshot.diagrams.find(x => x.diagram_id === id); return `${d?.name ?? id} (${id})`; }).join(", ")}.`);
      choices = snapshot.diagrams.filter(d => !saved.includes(d.diagram_id) && eligible(snapshot, d.diagram_id, progress.element!)).map(d => {
        const next = selected.includes(d.diagram_id) ? selected.filter(id => id !== d.diagram_id) : [...selected, d.diagram_id];
        return choice(d.diagram_id, `${selected.includes(d.diagram_id) ? "[x]" : "[ ]"} ${d.name} (${d.diagram_id})`, { kind: "set_assignments", assignments: next.length ? [{ element: "existing", diagram_ids: next }] : [] });
      });
      choices.push(choice("done", "Done", { kind: "continue" }));
    } else throw new Error("Invalid assignment state.");
    return { kind: "sdd-guided-addition-step", api_version: "2.0", state, page: { kind: "choice", page_id: `guided-v2:${progress.kind}`, title, lines, choices }, diagnostics: [] };
  }
  function present(snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2, result: GuidedAdditionResultV1, creating: boolean): GuidedAdditionResultV2 {
    state = { ...state, progress: creating ? { kind: "create_diagram", state: result.state } : { kind: "ordinary", state: result.state } };
    if (!creating && descriptor && snapshot.diagrams.length && !state.reuse_checked && !state.assignments_confirmed && result.kind === "sdd-guided-addition-step" && (result.state.progress.kind === "relationship.choose_organization" || result.state.progress.kind === "relationship.choose_order" || result.state.progress.kind === "relationship.confirm_effect")) {
      const draft = result.state.progress.draft;
      if (!draft.new_node && draft.remote_endpoint?.kind === "existing_node") {
        const ready = ordinary.render(snapshot.base, { ...result.state, progress: { kind: "relationship.ready", draft: { ...draft, node_organization: [] } } });
        if (ready.kind === "sdd-guided-addition-complete" && matches(snapshot, ready.proposal, bundle).length) return newPage(snapshot, { ...state, progress: { kind: "new_assignment", proposal: ready.proposal, review: ready.review, phase: "reuse", resume_state: result.state } });
      }
    }
    if (result.kind === "sdd-guided-addition-complete") {
      if (!creating && descriptor && enabled.length && snapshot.diagrams.length) {
        const next: GuidedAdditionStateV2 = { ...state, progress: { kind: "new_assignment", proposal: result.proposal, review: result.review, phase: matches(snapshot, result.proposal, bundle).length && !state.assignments_confirmed && !state.reuse_checked ? "reuse" : "suggest" } };
        if (state.assignments_confirmed) {
          const valid = state.assignments.every(a => (a.element === "content" || a.element === "new_node") && a.diagram_ids.every(id => compatible(snapshot, result.proposal, a.element as "content" | "new_node").some(d => d.diagram_id === id)));
          if (valid && (result.proposal.addition.kind !== "relationship" || !result.proposal.addition.new_node || state.new_node_assignment_confirmed)) return finishNew(snapshot, next);
          if (valid && result.proposal.addition.kind === "relationship" && result.proposal.addition.new_node) return newPage(snapshot, { ...next, progress: { ...next.progress as Extract<GuidedAdditionStateV2["progress"], {kind:"new_assignment"}>, phase: "new_node" } });
        }
        return newPage(snapshot, next);
      }
      const intent = { kind: creating ? "create_diagram" as const : "ordinary_addition" as const, proposal: result.proposal };
      const body = { kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: result.proposal.document_context, intent, assignments: [] };
      const typeId = creating && result.proposal.addition.kind === "standalone_node" ? result.proposal.addition.node.fields.find((field) => field.field_id === `node_property:${descriptor?.type_property}`)?.raw_value : undefined;
      const typeName = enabled.find((view) => view.id === typeId)?.name;
      return { kind: "sdd-guided-addition-complete", api_version: "2.0", state, proposal: { ...body, proposal_id: createGuidedOpaqueId("addp", body) }, review: { title: creating ? "Review named diagram" : result.review.title, lines: [...result.review.lines, ...(creating ? [`Diagram type: ${typeName ?? typeId} (${typeId})`, "This diagram has no members yet."] : descriptor && enabled.length && !snapshot.diagrams.length ? ["There are no named diagrams yet; this addition will remain unassigned."] : [])], effects: [] }, diagnostics: result.diagnostics };
    }
    let page = structuredClone(result.page);
    if (!creating && result.state.progress.kind === "browse_starting_node" && state.selectors.starting_node?.kind === "named" && state.scopes?.starting_node === "document") {
      const unfiltered = ordinary.render(snapshot.base, { ...result.state, browse_filters: { ...result.state.browse_filters, starting_node: { diagram_id: null } } });
      if (unfiltered.kind === "sdd-guided-addition-step") page = structuredClone(unfiltered.page);
    }
    if ("fields" in page && descriptor) {
      page.fields = page.fields.filter((field) => field.field_id !== `node_property:${descriptor.membership_property}` && field.field_id !== `edge_property:${descriptor.membership_property}`);
      if (creating) page.fields = page.fields.map((field) => ({ ...field, label: field.field_id === "node_id" ? "Diagram ID" : field.label.replace(/^New node /, ""), ...(field.field_id === `node_property:${descriptor.type_property}` ? { allowed_values: enabled.map((view) => view.id) } : {}) }));
    }
    if ("choices" in page && !creating && descriptor) {
      page.choices = page.choices.filter((choice) => {
        const action = choice.action;
        if (action.kind === "choose_standalone_node_type") return action.node_type !== descriptor.declaration_type;
        if (action.kind === "choose_starting_node" || action.kind === "choose_existing_endpoint") return action.node.node_type !== descriptor.declaration_type;
        return true;
      });
      if (result.state.progress.kind === "choose_relationship_route" && enabled.length) {
        const anchor = result.state.progress.anchor;
        return { kind: "sdd-guided-addition-step", api_version: "2.0", state, page: { kind: "choice", page_id: "guided-v2:anchor", title: page.content.title, lines: page.content.lines, choices: [...page.choices.map(c => ({ choice_id: c.choice_id, display: c.display, ...(c.description ? { description: c.description } : {}), action: { kind: "ordinary" as const, action: c.action } })), { choice_id: "assign_anchor", display: `Add ${anchor.name} (${anchor.node_id}) to a named diagram`, action: { kind: "choose_element" as const, element: { kind: "node" as const, handle: anchor.handle, node_id: anchor.node_id } } }] }, diagnostics: result.diagnostics };
      }
      const namedPage = namedBrowsePage(bundle, snapshot, state, result.state, page);
      if (namedPage) return { kind: "sdd-guided-addition-step", api_version: "2.0", state, page: namedPage, diagnostics: result.diagnostics };
    }
    const value_labels = creating && descriptor ? { [`node_property:${descriptor.type_property}`]: Object.fromEntries(enabled.map((view) => [view.id, view.name])) } : undefined;
    const preferChoicePrompt = !!descriptor && "choices" in page && (page.page_kind === "choose_node_detail_disclosure" || page.page_kind === "choose_relationship_detail_disclosure");
    return { kind: "sdd-guided-addition-step", api_version: "2.0", state, page: { kind: "ordinary", page, ...(value_labels ? { value_labels } : {}), ...(preferChoicePrompt ? { prefer_choice_prompt: true } : {}) }, diagnostics: result.diagnostics };
  }
  function begin(snapshot: GuidedDocumentSnapshotV2, request: BeginGuidedAdditionRequestV2): GuidedAdditionResultV2 {
    assertBinding(snapshot);
    if (request.workflow_version !== "2.0") throw new Error("Guided Addition workflow version must be 2.0");
    if (request.anchor && request.anchor.node_type === descriptor?.declaration_type) throw new Error("A diagram declaration cannot be used as a relationship anchor.");
    const initial = ordinary.begin(snapshot.base, { workflow_version: "1.0", ...(request.anchor ? { anchor: request.anchor } : {}) });
    const state: GuidedAdditionStateV2 = { kind: "sdd-guided-addition-state", workflow_version: "2.0", document_context: initial.state.document_context, selectors: {}, assignments: [], progress: { kind: "entry" } };
    if (!descriptor || request.anchor) return present(snapshot, state, initial, false);
    const hasContent = snapshot.base.nodes.some(node => node.node_type !== descriptor.declaration_type);
    const choices: Extract<GuidedAdditionResultV2, {kind: "sdd-guided-addition-step"}>["page"] = { kind: "choice", page_id: "guided-v2:entry", title: "What would you like to add?", lines: enabled.length ? [] : ["This bundle currently offers no named diagram types."], choices: [
      { choice_id: "standalone", display: "Add a standalone node", action: { kind: "choose_entry", entry: "standalone" } },
      ...(!hasContent ? [] : [{ choice_id: "relationship", display: "Add a relationship", action: { kind: "choose_entry" as const, entry: "relationship" as const } }]),
      ...(enabled.length ? [{ choice_id: "diagram", display: "Create a named diagram", action: { kind: "choose_entry" as const, entry: "create_diagram" as const } }, ...(!hasContent ? [] : [{ choice_id: "assign", display: "Add an existing node or relationship to a named diagram", action: { kind: "choose_entry" as const, entry: "assign_existing" as const } }])] : [])
    ] };
    return { kind: "sdd-guided-addition-step", api_version: "2.0", state, page: choices, diagnostics: [] };
  }
  function advance(snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2, action: GuidedAdditionActionV2): GuidedAdditionResultV2 {
    assertBinding(snapshot, state);
    if (state.progress.kind === "entry" && action.kind === "choose_entry") {
      if ((action.entry === "relationship" || action.entry === "assign_existing") && !snapshot.base.nodes.some(node => node.node_type !== descriptor?.declaration_type)) throw new Error("Add a node before connecting or assigning existing content.");
      if (!descriptor || !["standalone", "relationship", "create_diagram", "assign_existing"].includes(action.entry) || ((action.entry === "relationship" || action.entry === "assign_existing") && snapshot.base.document_precondition === "must_not_exist") || ((action.entry === "create_diagram" || action.entry === "assign_existing") && !enabled.length)) throw new Error("This choice is unavailable.");
      if (action.entry === "assign_existing") return existingPage(snapshot, { ...state, progress: { kind: "select_target" } });
      let result = ordinary.begin(snapshot.base, { workflow_version: "1.0" });
      if (snapshot.base.document_precondition !== "must_not_exist") result = ordinary.advance(snapshot.base, result.state, { kind: "choose_addition_kind", addition_kind: action.entry === "relationship" ? "relationship" : "standalone_node" });
      if (action.entry === "create_diagram") result = ordinary.advance(snapshot.base, result.state, { kind: "choose_standalone_node_type", node_type: descriptor.declaration_type });
      return present(snapshot, state, result, action.entry === "create_diagram");
    }
    if (["select_target", "select_element_kind", "select_element", "select_assignments"].includes(state.progress.kind)) {
      const page = existingPage(snapshot, state);
      if (page.kind !== "sdd-guided-addition-step" || page.page.kind !== "choice" || !page.page.choices.some(c => stringifyCanonicalJson(c.action) === stringifyCanonicalJson(action))) throw new Error("This choice is unavailable.");
      if (action.kind === "back") {
        if (state.progress.kind === "select_element") return existingPage(snapshot, { ...state, progress: { kind: "select_element_kind", diagram_id: state.progress.diagram_id } });
        if (state.progress.kind === "select_target" && state.progress.anchor?.kind === "node") {
          const handle = state.progress.anchor.handle;
          const n = snapshot.base.nodes.find(value => value.handle === handle);
          if (n) return begin(snapshot, { workflow_version: "2.0", anchor: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name } });
        }
        return begin(snapshot, { workflow_version: "2.0" });
      }
      if (action.kind === "choose_target") return state.progress.kind === "select_target" && state.progress.anchor ? existingPage(snapshot, { ...state, assignments: [{ element: "existing", diagram_ids: [action.diagram_id] }], progress: { kind: "select_assignments", element: state.progress.anchor } }) : existingPage(snapshot, { ...state, progress: { kind: "select_element_kind", diagram_id: action.diagram_id } });
      if (action.kind === "choose_element_kind" && state.progress.kind === "select_element_kind") return existingPage(snapshot, { ...state, progress: { kind: "select_element", diagram_id: state.progress.diagram_id, element_kind: action.element_kind } });
      if (action.kind === "choose_element" && state.progress.kind === "select_element") return existingPage(snapshot, { ...state, assignments: [{ element: "existing", diagram_ids: [state.progress.diagram_id] }], progress: { kind: "select_assignments", element: action.element } });
      if (action.kind === "set_assignments") return existingPage(snapshot, { ...state, assignments: action.assignments });
      if (action.kind === "continue" && state.progress.kind === "select_assignments" && state.progress.element) {
        const element = state.progress.element;
        const existing = element.kind === "node" ? snapshot.node_assignments.find(n => n.node_id === element.node_id)?.diagram_ids ?? [] : snapshot.edges.find(e => e.handle === element.handle)?.explicit_diagram_ids ?? [];
        const requested = state.assignments.find(a => a.element === "existing")?.diagram_ids ?? [];
        const added = requested.filter(id => !existing.includes(id));
        if (!added.length) return { kind: "sdd-guided-addition-no-change", api_version: "2.0", state, diagnostics: [] };
        const context = { document_ref: snapshot.base.document_ref, ...(snapshot.base.path ? { path: snapshot.base.path } : {}), ...(snapshot.base.document_precondition ? { document_precondition: snapshot.base.document_precondition } : {}), base_revision: snapshot.base.revision, bundle_fingerprint: snapshot.base.bundle_fingerprint };
        const body = { kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: context, intent: { kind: "assign_existing" as const, element }, assignments: state.assignments };
        const edge = element.kind === "edge" ? snapshot.edges.find(e => e.handle === element.handle) : undefined;
        const namedNode = (id: string) => { const n = snapshot.base.nodes.find(x => x.node_id === id); return n ? `${n.name} (${id})` : id; };
        const label = element.kind === "node" ? namedNode(element.node_id) : edge ? `${namedNode(edge.from)} ${edge.type} ${namedNode(edge.to)} (line ${edge.line})` : "relationship";
        const display = (id: string) => { const d = snapshot.diagrams.find(x => x.diagram_id === id); return `${d?.name ?? id} (${id})`; };
        const endpoints = edge ? [...new Set([edge.from, edge.to])].filter(id => added.some(target => !snapshot.diagrams.find(d => d.diagram_id === target)?.node_ids.includes(id))) : [];
        const nodeLabel = (id: string) => { const n = snapshot.base.nodes.find(x => x.node_id === id); return n ? `${n.name} (${id})` : id; };
        return { kind: "sdd-guided-addition-complete", api_version: "2.0", state, proposal: { ...body, proposal_id: createGuidedOpaqueId("addp", body) }, review: { title: "Review proposed assignment", lines: [`Add ${label} to ${added.map(display).join(", ")}.`, ...(endpoints.length ? [`The relationship's endpoints ${endpoints.map(nodeLabel).join(" and ")} will also be included.`] : []), ...(existing.length ? [`Keep existing assignments: ${existing.map(display).join(", ")}.`] : [])], effects: [{ element: label, existing_diagram_ids: existing, added_diagram_ids: added, resulting_diagram_ids: [...new Set([...existing, ...added])], endpoint_node_ids: endpoints }] }, diagnostics: [] };
      }
    }
    if (state.progress.kind === "new_assignment") {
      const page = newPage(snapshot, state);
      if (page.kind !== "sdd-guided-addition-step" || page.page.kind !== "choice" || !page.page.choices.some(c => stringifyCanonicalJson(c.action) === stringifyCanonicalJson(action))) throw new Error("This choice is unavailable.");
      const progress = state.progress;
      const hasNewNode = progress.proposal.addition.kind === "relationship" && !!progress.proposal.addition.new_node;
      const nextOrFinish = (next: GuidedAdditionStateV2): GuidedAdditionResultV2 => hasNewNode ? newPage(snapshot, { ...next, progress: { ...progress, phase: "new_node" } }) : finishNew(snapshot, next);
      if (action.kind === "choose_element" && progress.phase === "reuse") {
        const selected = suggested(state);
        const targets = selected && eligible(snapshot, selected, action.element) ? [{ element: "existing" as const, diagram_ids: [selected] }] : [];
        return existingPage(snapshot, { ...state, assignments: targets, progress: { kind: "select_assignments", element: action.element } });
      }
      if (action.kind === "continue" && progress.phase === "reuse") return progress.resume_state ? present(snapshot, { ...state, reuse_checked: true }, ordinary.render(snapshot.base, progress.resume_state), false) : newPage(snapshot, { ...state, reuse_checked: true, progress: { ...progress, phase: "suggest" } });
      if (action.kind === "set_assignments") return newPage(snapshot, { ...state, assignments: action.assignments });
      if (action.kind === "choose_assignment" && progress.phase === "suggest") {
        if (action.choice === "choose") return newPage(snapshot, { ...state, progress: { ...progress, phase: "content" } });
        const id = action.choice === "suggested" ? suggested(state) : undefined;
        return nextOrFinish({ ...state, assignments: [...state.assignments.filter(a => a.element === "new_node"), ...(id ? [{ element: "content" as const, diagram_ids: [id] }] : [])], assignments_confirmed: true });
      }
      if (action.kind === "continue" && progress.phase === "content") return nextOrFinish({ ...state, assignments_confirmed: true });
      if (action.kind === "continue" && progress.phase === "new_node") return finishNew(snapshot, { ...state, new_node_assignment_confirmed: true });
    }
    if (state.progress.kind === "ordinary" && action.kind === "choose_element" && state.progress.state.progress.kind === "choose_relationship_route") {
      const anchor = state.progress.state.progress.anchor;
      if (action.element.kind !== "node" || action.element.handle !== anchor.handle || action.element.node_id !== anchor.node_id || !enabled.length) throw new Error("This choice is unavailable.");
      return existingPage(snapshot, { ...state, progress: { kind: "select_target", anchor: action.element } });
    }
    if ((state.progress.kind === "ordinary" || state.progress.kind === "create_diagram") && state.progress.state && action.kind === "ordinary") {
      if (descriptor && (action.action.kind === "submit_new_node_fields" || action.action.kind === "submit_relationship_fields") && action.action.values.some(v => v.field_id === `node_property:${descriptor.membership_property}` || v.field_id === `edge_property:${descriptor.membership_property}`)) throw new Error("Diagram membership must be selected through assignments.");
      if (descriptor && state.progress.kind === "create_diagram" && action.action.kind === "submit_new_node_fields") {
        const type = action.action.values.find(v => v.field_id === `node_property:${descriptor.type_property}`)?.raw_value;
        if (type && !enabled.some(view => view.id === type)) throw new GuidedAdditionV1DomainError("guided_addition.invalid_diagram_type", "Choose an enabled diagram type.", [{ stage: "authoring", code: "guided_addition.invalid_diagram_type", severity: "error", message: "Choose an enabled diagram type.", file: snapshot.base.path ?? snapshot.base.document_ref }], state.progress.state);
      }
      if (descriptor && state.progress.kind === "ordinary") {
        if (action.action.kind === "choose_standalone_node_type" && action.action.node_type === descriptor.declaration_type) throw new Error("Use Create a named diagram for diagram declarations.");
        if ((action.action.kind === "choose_starting_node" || action.action.kind === "choose_existing_endpoint") && action.action.node.node_type === descriptor.declaration_type) throw new Error("A diagram declaration cannot be used as a relationship endpoint.");
      }
      const visible = present(snapshot, state, ordinary.render(snapshot.base, state.progress.state), state.progress.kind === "create_diagram");
      if (visible.kind === "sdd-guided-addition-step" && visible.page.kind === "choice" && !visible.page.choices.some(c => stringifyCanonicalJson(c.action) === stringifyCanonicalJson(action))) throw new Error("This choice is unavailable.");
      let nextState = state;
      if (["choose_starting_node", "choose_relationship_route", "choose_relationship_combination", "choose_existing_endpoint", "create_new_endpoint", "choose_relationship_for_endpoint", "submit_relationship_fields", "set_relationship_detail_disclosure"].includes(action.action.kind)) nextState = { ...nextState, reuse_checked: false };
      if (action.action.kind === "choose_starting_node") nextState = { ...nextState, selectors: Object.fromEntries(Object.entries(state.selectors).filter(([id]) => id === "starting_node")), scopes: Object.fromEntries(Object.entries(state.scopes ?? {}).filter(([id]) => id === "starting_node")), assignments: [], assignments_confirmed: false, new_node_assignment_confirmed: false };
      if (action.action.kind === "choose_relationship_route") {
        const currentRoute = `${action.action.direction}.${action.action.selection_order}`;
        nextState = { ...nextState, selectors: Object.fromEntries(Object.entries(state.selectors).filter(([id]) => id === "starting_node" || id === currentRoute)), scopes: Object.fromEntries(Object.entries(state.scopes ?? {}).filter(([id]) => id === "starting_node" || id === currentRoute)), assignments: [], assignments_confirmed: false, new_node_assignment_confirmed: false };
      }
      let engineState = state.progress.state;
      const expandedStart = engineState.progress.kind === "browse_starting_node" && state.selectors.starting_node?.kind === "named" && state.scopes?.starting_node === "document" && action.action.kind === "choose_starting_node";
      if (expandedStart) engineState = { ...engineState, browse_filters: { ...engineState.browse_filters, starting_node: { diagram_id: null } } };
      const advanced = structuredClone(ordinary.advance(snapshot.base, engineState, action.action));
      if (expandedStart) advanced.state.browse_filters.starting_node = state.progress.state.browse_filters.starting_node!;
      return present(snapshot, nextState, advanced, state.progress.kind === "create_diagram");
    }
    if (state.progress.kind === "ordinary" && (action.kind === "set_selector" || action.kind === "set_scope" || action.kind === "open_selector")) {
      const engineState = state.progress.state;
      const current = present(snapshot, state, ordinary.render(snapshot.base, engineState), false);
      if (current.kind !== "sdd-guided-addition-step" || current.page.kind !== "choice" || !current.page.choices.some(c => stringifyCanonicalJson(c.action) === stringifyCanonicalJson(action))) throw new Error("This choice is unavailable.");
      if (action.kind === "set_scope") return present(snapshot, { ...state, scopes: { ...state.scopes, [action.browse_id]: action.scope } }, ordinary.render(snapshot.base, engineState), false);
      if (action.kind === "open_selector") {
        if (engineState.progress.kind === "browse_diagram_filter" || browseId(engineState) !== action.browse_id) throw new Error("This filter is unavailable.");
        const next: GuidedAdditionStateV1 = { ...engineState, progress: { kind: "browse_diagram_filter", browse_id: action.browse_id, return_progress: engineState.progress } };
        return present(snapshot, state, ordinary.render(snapshot.base, next), false);
      }
      const selected = action.selector;
      const diagram = selected.kind === "named" ? snapshot.diagrams.find(d => d.diagram_id === selected.diagram_id) : undefined;
      const viewId = selected.kind === "view" ? selected.view_id : selected.kind === "named" ? diagram?.view_id : undefined;
      if (selected.kind === "named" && !viewId) throw new Error("This diagram is unavailable.");
      const result = ordinary.advance(snapshot.base, engineState, viewId ? { kind: "set_diagram_filter", browse_id: action.browse_id, diagram_id: viewId } : { kind: "clear_diagram_filter", browse_id: action.browse_id });
      return present(snapshot, { ...state, selectors: { ...state.selectors, [action.browse_id]: selected }, scopes: { ...state.scopes, [action.browse_id]: "members" } }, result, false);
    }
    throw new Error("This choice is unavailable.");
  }
  function restore(snapshot: GuidedDocumentSnapshotV2, previous: GuidedAdditionResultV2, current: GuidedAdditionStateV2): GuidedAdditionResultV2 {
    assertBinding(snapshot, current); assertBinding(snapshot, previous.state);
    const prior = previous.state;
    const state = current.assignments_confirmed && (prior.progress.kind === "ordinary" || prior.progress.kind === "new_assignment") ? { ...prior, assignments: structuredClone(current.assignments), assignments_confirmed: true, new_node_assignment_confirmed: current.new_node_assignment_confirmed } : prior;
    if (state.progress.kind === "entry") return begin(snapshot, { workflow_version: "2.0" });
    if (state.progress.kind === "ordinary" || state.progress.kind === "create_diagram") {
      if (!state.progress.state) throw new Error("Invalid guided state.");
      return present(snapshot, state, ordinary.render(snapshot.base, state.progress.state), state.progress.kind === "create_diagram");
    }
    if (state.progress.kind === "new_assignment") return newPage(snapshot, state);
    return existingPage(snapshot, state);
  }
  function discardFormDrafts(action: GuidedAdditionActionV2): boolean {
    return action.kind === "choose_entry" || (action.kind === "ordinary" && ["choose_addition_kind", "choose_starting_node", "choose_relationship_route", "choose_standalone_node_type", "choose_relationship_combination", "choose_existing_endpoint", "create_new_endpoint", "choose_relationship_for_endpoint"].includes(action.action.kind));
  }
  return { begin, advance, restore, discardFormDrafts };
}
