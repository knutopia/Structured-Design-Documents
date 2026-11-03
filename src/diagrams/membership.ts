import type { Bundle, ViewSpec } from "../bundle/types.js";
import type { CompiledEdge, CompiledNode } from "../compiler/types.js";

export type MembershipEligibility = { eligible: true } | { eligible: false; reason: string };
export function nodeMembershipEligibility(node: CompiledNode, view: ViewSpec, bundle: Bundle): MembershipEligibility {
  if (!view.projection.named_diagrams?.enabled) return { eligible: false, reason: "view_disabled" };
  if (node.type === bundle.contracts.diagram_membership?.declaration_type) return { eligible: false, reason: "metadata" };
  return view.projection.include_node_types.includes(node.type) ? { eligible: true } : { eligible: false, reason: "node_type" };
}
export function edgeMembershipEligibility(edge: CompiledEdge, from: CompiledNode | undefined, to: CompiledNode | undefined, view: ViewSpec, bundle: Bundle): MembershipEligibility {
  if (!view.projection.named_diagrams?.enabled) return { eligible: false, reason: "view_disabled" };
  if (!from || !to) return { eligible: false, reason: "missing_endpoint" };
  if (!bundle.contracts.relationships.find((r) => r.type === edge.type)?.allowed_endpoints.some((p) => p.from === from.type && p.to === to.type)) return { eligible: false, reason: "endpoint_types" };
  if (!view.projection.include_edge_types.includes(edge.type)) return { eligible: false, reason: "edge_type" };
  if (!nodeMembershipEligibility(from, view, bundle).eligible || !nodeMembershipEligibility(to, view, bundle).eligible) return { eligible: false, reason: "node_type" };
  return { eligible: true };
}
/** Parse without silently discarding malformed or repeated entries. */
export function interpretMembershipReferences(raw: string, bundle: Bundle): Array<{ reference: string; reason?: "invalid" | "repeated" }> {
  const descriptor = bundle.contracts.diagram_membership;
  if (!descriptor) return [];
  const pattern = new RegExp(`^(?:${bundle.syntax.lexical.id_pattern})$`);
  const seen = new Set<string>();
  return raw.split(descriptor.references.delimiter).map((part) => {
    const reference = descriptor.references.trim ? part.trim() : part;
    if (!reference || !pattern.test(reference)) return { reference, reason: "invalid" as const };
    if (seen.has(reference)) return { reference, reason: "repeated" as const };
    seen.add(reference);
    return { reference };
  });
}
export function normalizeMembershipReferences(references: Iterable<string>, bundle: Bundle): string {
  const descriptor = bundle.contracts.diagram_membership;
  if (!descriptor) throw new Error("Loaded bundle does not support named diagrams");
  const values = [...new Set(references)].sort((a, b) => a.localeCompare(b));
  const serialized = values.join(descriptor.references.delimiter);
  if (interpretMembershipReferences(serialized, bundle).some((entry) => entry.reason)) throw new Error("Invalid membership reference");
  return serialized;
}
