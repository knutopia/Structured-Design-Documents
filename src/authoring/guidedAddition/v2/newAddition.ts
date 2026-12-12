import type { Bundle, ViewSpec } from "../../../bundle/types.js";
import type { CompiledEdge, CompiledNode } from "../../../compiler/types.js";
import { edgeMembershipEligibility, nodeMembershipEligibility } from "../../../diagrams/membership.js";
import { semanticEdgeIdentity } from "../../../relationships/edgeIdentity.js";
import type { CompletedAdditionProposalV1, NodeRefV1 } from "../v1/contracts.js";
import type { GuidedDocumentSnapshotV2, GuidedEdgeOccurrenceV2 } from "./contracts.js";

function node(ref: NodeRefV1, proposal: CompletedAdditionProposalV1): CompiledNode {
  if (ref.kind === "existing_node") return { id: ref.node_id, type: ref.node_type, name: ref.name, props: {} };
  const addition = proposal.addition;
  const n = addition.kind === "standalone_node" ? addition.node : addition.new_node!;
  return { id: n.node_id, type: n.node_type, name: n.name, props: {} };
}
export function proposedEdge(proposal: CompletedAdditionProposalV1): CompiledEdge | undefined {
  if (proposal.addition.kind !== "relationship") return undefined;
  const rel = proposal.addition.relationship;
  const get = (id: string) => rel.fields.find(f => f.field_id === `edge_annotation:${id}`)?.raw_value || null;
  return { from: node(rel.from, proposal).id, to: node(rel.to, proposal).id, type: rel.triple.relationship_type, to_name: null, event: get("event"), guard: get("guard"), effect: get("effect"), props: Object.fromEntries(rel.fields.filter(f => f.field_id.startsWith("edge_property:")).map(f => [f.field_id.slice("edge_property:".length), f.raw_value])) };
}
export function matches(snapshot: GuidedDocumentSnapshotV2, proposal: CompletedAdditionProposalV1, bundle: Bundle): GuidedEdgeOccurrenceV2[] {
  if (proposal.addition.kind !== "relationship" || proposal.addition.new_node) return [];
  const edge = proposedEdge(proposal)!;
  return snapshot.edges.filter(candidate => semanticEdgeIdentity(candidate, bundle) === semanticEdgeIdentity(edge, bundle));
}
export function eligibilityNew(proposal: CompletedAdditionProposalV1, view: ViewSpec, bundle: Bundle, element: "content" | "new_node") {
  const addition = proposal.addition;
  if (element === "new_node") return addition.kind === "relationship" && addition.new_node ? nodeMembershipEligibility(node(addition.new_node.ref, proposal), view, bundle) : { eligible: false as const, reason: "missing_endpoint" };
  if (addition.kind === "standalone_node") return nodeMembershipEligibility(node(addition.node.ref, proposal), view, bundle);
  return edgeMembershipEligibility(proposedEdge(proposal)!, node(addition.relationship.from, proposal), node(addition.relationship.to, proposal), view, bundle);
}
export function eligibleNew(proposal: CompletedAdditionProposalV1, view: ViewSpec, bundle: Bundle, element: "content" | "new_node"): boolean { return eligibilityNew(proposal, view, bundle, element).eligible; }
export function proposedEndpoints(proposal: CompletedAdditionProposalV1): CompiledNode[] {
  if (proposal.addition.kind !== "relationship") return [];
  const endpoints = [node(proposal.addition.relationship.from, proposal), node(proposal.addition.relationship.to, proposal)];
  return endpoints.filter((value, index) => endpoints.findIndex(other => other.id === value.id) === index);
}
