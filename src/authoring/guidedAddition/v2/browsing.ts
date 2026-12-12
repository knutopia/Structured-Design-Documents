import type { Bundle } from "../../../bundle/types.js";
import { edgeMembershipEligibility } from "../../../diagrams/membership.js";
import { relationshipBrowseId } from "../v1/filters.js";
import type { GuidedAdditionStateV1, GuidedChoicePageV1 } from "../v1/contracts.js";
import type { GuidedAdditionActionV2, GuidedAdditionStateV2, GuidedChoiceV2, GuidedDocumentSnapshotV2, GuidedPageV2 } from "./contracts.js";

export function eligibilityExplanation(reason: string): string {
  switch (reason) {
    case "node_type": return "the diagram type does not include an endpoint or node type as primary content";
    case "edge_type": return "the diagram type does not include this relationship type as primary content";
    case "endpoint_types": return "the relationship does not permit these endpoint types";
    case "metadata": return "diagram declarations are not primary content";
    case "view_disabled": return "named diagrams are not enabled for this diagram type";
    default: return "the required endpoint is unavailable";
  }
}

export function browseId(state: GuidedAdditionStateV1): string | undefined {
  const p = state.progress;
  if (p.kind === "browse_diagram_filter") return p.browse_id;
  if (p.kind === "browse_starting_node") return "starting_node";
  if (p.kind === "standalone.browse_node_type") return "standalone_node_type";
  if (p.kind === "relationship_first.browse_combination" || p.kind === "existing_node_first.browse_endpoint") return relationshipBrowseId(p.route);
  if (p.kind === "relationship_first.browse_endpoint" || p.kind === "existing_node_first.choose_relationship") return relationshipBrowseId(p.draft.route);
  return undefined;
}
const item = (id: string, display: string, action: GuidedAdditionActionV2, description?: string): GuidedChoiceV2 => ({ choice_id: id, display, action, ...(description ? { description } : {}) });
export function namedBrowsePage(bundle: Bundle, snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2, ordinary: GuidedAdditionStateV1, page: GuidedChoicePageV1): GuidedPageV2 | undefined {
  const id = browseId(ordinary);
  if (!id) return undefined;
  const selector = state.selectors[id] ?? { kind: "all" as const };
  const diagram = selector.kind === "named" ? snapshot.diagrams.find(d => d.diagram_id === selector.diagram_id) : undefined;
  const view = diagram && bundle.views.views.find(v => v.id === diagram.view_id);
  if (ordinary.progress.kind === "browse_diagram_filter") {
    const choices: GuidedChoiceV2[] = page.choices.flatMap(c => {
      const a = c.action;
      if (a.kind === "clear_diagram_filter") return [item(c.choice_id, "All diagram types", { kind: "set_selector", browse_id: id, selector: { kind: "all" } })];
      if (a.kind === "set_diagram_filter") return [item(c.choice_id, c.display, { kind: "set_selector", browse_id: id, selector: { kind: "view", view_id: a.diagram_id } }, c.description)];
      return [];
    });
    choices.push(...snapshot.diagrams.filter(d => d.view_id && snapshot.capability.enabled_view_ids.includes(d.view_id)).map(d => item(d.declaration_handle, `${d.name} — ${d.diagram_id} — ${bundle.views.views.find(v => v.id === d.view_id)?.name} (${d.node_ids.length} nodes, ${d.edge_handles.length} relationships)`, { kind: "set_selector", browse_id: id, selector: { kind: "named", diagram_id: d.diagram_id } })));
    return { kind: "choice", page_id: `guided-v2:selector:${id}`, title: "Choose a diagram filter", lines: ["A filter changes the choices shown; it does not assign content."], choices };
  }
  if (!diagram) {
    if (ordinary.progress.kind !== "relationship_first.browse_endpoint") return undefined;
    const label = selector.kind === "view" ? bundle.views.views.find(v => v.id === selector.view_id)?.name ?? selector.view_id : "All diagram types";
    return { kind: "choice", page_id: `guided-v2:browse:${id}`, title: page.content.title, lines: [`Filter: ${label}`], choices: [item("filter", "Change diagram filter", { kind: "open_selector", browse_id: id }), ...page.choices.map(c => item(c.choice_id, c.display, { kind: "ordinary", action: c.action }, c.description))] };
  }
  const scope = state.scopes?.[id] ?? "members";
  const tripleEligibility = (t: { from_type: string; to_type: string; relationship_type: string }) => {
    if (!view) return { eligible: false as const, reason: "view_disabled" };
    const from = { id: "", type: t.from_type, name: "", props: {} }; const to = { id: "", type: t.to_type, name: "", props: {} };
    return edgeMembershipEligibility({ from: "", to: "", type: t.relationship_type, to_name: null, event: null, guard: null, effect: null, props: {} }, from, to, view, bundle);
  };
  const lines = [`Diagram: ${diagram.name} (${diagram.diagram_id}) — ${view?.name ?? diagram.view_id} — ${diagram.node_ids.length} nodes, ${diagram.edge_handles.length} relationships`];
  const choices: GuidedChoiceV2[] = [];
  if (ordinary.progress.kind === "relationship_first.browse_endpoint") choices.push(item("filter", "Change diagram filter", { kind: "open_selector", browse_id: id }));
  for (const c of page.choices) {
    const a = c.action;
    if (a.kind === "open_diagram_filter") { choices.push(item(c.choice_id, `Change diagram filter (${diagram.name})`, { kind: "ordinary", action: a })); continue; }
    if (a.kind === "choose_starting_node" || a.kind === "choose_existing_endpoint") {
      const member = diagram.node_ids.includes(a.node.node_id);
      if (!member && scope === "members") continue;
      const eligibility = a.kind === "choose_existing_endpoint" && a.triple ? tripleEligibility(a.triple) : undefined;
      choices.push(item(c.choice_id, `${c.display}${member ? "" : " — not in this diagram"}${eligibility && !eligibility.eligible ? ` — cannot be assigned: ${eligibilityExplanation(eligibility.reason)}` : ""}`, { kind: "ordinary", action: a }, c.description)); continue;
    }
    if ((a.kind === "choose_relationship_combination" || a.kind === "choose_relationship_for_endpoint") && view) {
      const eligibility = tripleEligibility(a.triple);
      choices.push(item(c.choice_id, `${c.display}${eligibility.eligible ? "" : ` — cannot be assigned: ${eligibilityExplanation(eligibility.reason)}`}`, { kind: "ordinary", action: a }, c.description)); continue;
    }
    choices.push(item(c.choice_id, c.display, { kind: "ordinary", action: a }, c.description));
  }
  if (ordinary.progress.kind === "browse_starting_node" || ordinary.progress.kind === "relationship_first.browse_endpoint" || ordinary.progress.kind === "existing_node_first.browse_endpoint") {
    choices.push(item("scope", scope === "members" ? "Browse the rest of the document" : "Show this diagram's nodes", { kind: "set_scope", browse_id: id, scope: scope === "members" ? "document" : "members" }));
    if (!choices.some(c => c.action.kind === "ordinary" && (c.action.action.kind === "choose_starting_node" || c.action.action.kind === "choose_existing_endpoint"))) lines.push("No matching nodes are included. Browse the document or change the filter.");
  }
  return { kind: "choice", page_id: `guided-v2:browse:${id}`, title: page.content.title, lines, choices };
}
