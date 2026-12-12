import type { Diagnostic } from "../../../types.js";
import type { Bundle } from "../../../bundle/types.js";
import { compileSource } from "../../../compiler/compileSource.js";
import { getCompiledEdgeSourceSpan } from "../../../compiler/types.js";
import { interpretMembershipReferences } from "../../../diagrams/membership.js";
import { resolveDocumentDiagrams } from "../../../diagrams/resolveDiagrams.js";
import { semanticEdgeIdentity } from "../../../relationships/edgeIdentity.js";
import { inspectDocumentText } from "../../inspect.js";
import type { GuidedDocumentSnapshotInput, GuidedNewDocumentSnapshotInput } from "../sharedContracts.js";
import { createGuidedDocumentSnapshot, createNewGuidedDocumentSnapshot } from "../snapshot.js";
import { deepFreeze } from "../immutability.js";
import type { GuidedDocumentSnapshotV2 } from "./contracts.js";

/** A source mapping failure is an authoring diagnostic, not a guessed association. */
export class GuidedSnapshotV2MappingError extends Error {
  readonly code: string;
  readonly diagnostics: Diagnostic[];
  constructor(file: string, message: string, code = "guided_addition.occurrence_mapping_failed") {
    super(message);
    this.name = "GuidedSnapshotV2MappingError";
    this.code = code;
    this.diagnostics = [{ stage: "authoring", code: this.code, severity: "error", message, file }];
  }
}

function capability(bundle: Bundle): GuidedDocumentSnapshotV2["capability"] {
  const descriptor = bundle.contracts.diagram_membership;
  return {
    supported: !!descriptor,
    ...(descriptor ? { declaration_type: descriptor.declaration_type, membership_property: descriptor.membership_property } : {}),
    enabled_view_ids: descriptor
      ? bundle.views.views.filter((view) => view.projection.named_diagrams?.enabled).map((view) => view.id)
      : []
  };
}
export function createGuidedDocumentSnapshotV2(bundle: Bundle, input: GuidedDocumentSnapshotInput): GuidedDocumentSnapshotV2 {
  const base = createGuidedDocumentSnapshot(bundle, input);
  const file = input.path ?? input.document_ref;
  const inspected = inspectDocumentText(bundle, file, input.text);
  if (inspected.kind !== "sdd-inspected-document") throw new GuidedSnapshotV2MappingError(file, "Unable to inspect source occurrences");
  const compiled = compileSource({ path: file, text: inspected.source.text }, bundle);
  if (!compiled.graph) throw new GuidedSnapshotV2MappingError(file, "Unable to map compiled source occurrences");
  const graph = compiled.graph;
  const resolution = resolveDocumentDiagrams(graph, bundle);
  const descriptor = bundle.contracts.diagram_membership;
  const references = (value: string | undefined): string[] => value === undefined || !descriptor
    ? []
    : interpretMembershipReferences(value, bundle)
      .filter((entry) => !entry.reason)
      .map((entry) => entry.reference)
      .sort((a, b) => a.localeCompare(b));
  const handles = new Map<typeof graph.edges[number], string>();
  const matched = new Set<string>();
  for (const edge of graph.edges) {
    const span = getCompiledEdgeSourceSpan(edge);
    const candidates = [...inspected.handleIndex.values()].filter((target) =>
      target.kind === "edge_line" && span && target.line.span.startOffset === span.startOffset &&
      target.line.span.endOffset === span.endOffset
    );
    if (candidates.length !== 1 || candidates[0].kind !== "edge_line") throw new GuidedSnapshotV2MappingError(file, "Compiled relationship source span is missing or ambiguous");
    const target = candidates[0];
    const item = inspected.resource.body_items.find((entry) => entry.handle === target.handle)?.edge;
    if (!item || matched.has(target.handle) || semanticEdgeIdentity(edge, bundle) !== semanticEdgeIdentity({
      from: target.parent_node.id, type: item.rel_type, to: item.to, to_name: item.to_name,
      event: item.event, guard: item.guard, effect: item.effect, props: item.props
    }, bundle)) {
      throw new GuidedSnapshotV2MappingError(file, "Compiled relationship does not uniquely match its source occurrence");
    }
    matched.add(target.handle);
    handles.set(edge, target.handle);
  }
  if (matched.size !== base.edges.length) throw new GuidedSnapshotV2MappingError(file, "Source relationships are missing compiled occurrences");
  const byHandle = new Map([...handles].map(([edge, handle]) => [handle, edge]));
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const snapshot: GuidedDocumentSnapshotV2 = {
    kind: "sdd-guided-document-snapshot-v2",
    snapshot_version: "2.0",
    base,
    capability: capability(bundle),
    diagrams: resolution.diagrams.map((diagram) => ({
      diagram_id: diagram.diagramId,
      declaration_handle: base.nodes.find((node) => node.node_id === diagram.diagramId)!.handle,
      name: diagram.diagramName,
      ...(diagram.viewId ? { view_id: diagram.viewId } : {}),
      node_ids: [...diagram.nodeIds],
      edge_handles: diagram.edges.map((edge) => handles.get(edge)!),
      inclusions: diagram.inclusions.map((entry) => ({ node_id: entry.nodeId, reasons: [...entry.reasons] })),
      diagnostics: diagram.diagnostics
    })),
    node_assignments: graph.nodes.filter((node) => node.type !== descriptor?.declaration_type).map((node) => ({
      node_id: node.id,
      diagram_ids: references(descriptor ? node.props[descriptor.membership_property] : undefined)
    })),
    edges: base.edges.map((source) => {
      const edge = byHandle.get(source.handle)!;
      const from = nodesById.get(edge.from);
      const to = nodesById.get(edge.to);
      if (!from || !to) {
        const missing = !from ? edge.from : edge.to;
        const error = new GuidedSnapshotV2MappingError(file, `Relationship endpoint '${missing}' does not resolve to a node`, "guided_addition.unresolved_endpoint");
        error.diagnostics[0].span = getCompiledEdgeSourceSpan(edge);
        throw error;
      }
      return {
        handle: source.handle, from: edge.from, from_type: from.type, type: edge.type,
        to: edge.to, to_type: to.type, source_order: source.source_order,
        line: getCompiledEdgeSourceSpan(edge)!.line, to_name: edge.to_name, event: edge.event,
        guard: edge.guard, effect: edge.effect, props: { ...edge.props },
        explicit_diagram_ids: references(descriptor ? edge.props[descriptor.membership_property] : undefined)
      };
    }),
    diagnostics: resolution.diagnostics
  };
  return deepFreeze(snapshot);
}
export function createNewGuidedDocumentSnapshotV2(bundle: Bundle, input: GuidedNewDocumentSnapshotInput): GuidedDocumentSnapshotV2 {
  return deepFreeze({
    kind: "sdd-guided-document-snapshot-v2", snapshot_version: "2.0",
    base: createNewGuidedDocumentSnapshot(bundle, input), capability: capability(bundle),
    diagrams: [], node_assignments: [], edges: [], diagnostics: []
  });
}
