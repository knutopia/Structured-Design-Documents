import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import type { Bundle } from "../src/bundle/types.js";
import { createGuidedDocumentSnapshotV2, createNewGuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/snapshot.js";
import { createGuidedAdditionRuntimeV2 } from "../src/authoring/guidedAddition/v2/planner.js";
import type { GuidedAdditionActionV2, GuidedAdditionResultV2, GuidedAdditionRuntimeV2, GuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/contracts.js";

let bundle: Bundle;
let snapshot: GuidedDocumentSnapshotV2;
let runtime: GuidedAdditionRuntimeV2;
beforeAll(async () => {
  bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "proof.sdd", path: "proof.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  runtime = createGuidedAdditionRuntimeV2(bundle);
});
function actions(result: GuidedAdditionResultV2): Array<{ display: string; action: GuidedAdditionActionV2 }> {
  if (result.kind !== "sdd-guided-addition-step") throw new Error(`Expected a step, got ${result.kind}`);
  if (result.page.kind === "choice") return result.page.choices;
  if (!("choices" in result.page.page)) throw new Error("Expected a choice, got form");
  return result.page.page.choices.map(c => ({ display: c.display, action: { kind: "ordinary", action: c.action } }));
}
function choose(result: GuidedAdditionResultV2, predicate: (action: GuidedAdditionActionV2) => boolean) {
  const choice = actions(result).find(c => predicate(c.action));
  expect(choice, actions(result).map(c => c.display).join("\n")).toBeDefined();
  return runtime.advance(snapshot, result.state, choice!.action);
}
const ordinary = (kind: string) => (a: GuidedAdditionActionV2) => a.kind === "ordinary" && a.action.kind === kind;
function anchor() {
  const n = snapshot.base.nodes.find(n => n.node_id === "S-001")!;
  return { kind: "existing_node" as const, handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name };
}
function setFilter(r: GuidedAdditionResultV2, selector: {kind:"all"}|{kind:"view";view_id:string}|{kind:"named";diagram_id:string}) {
  r = choose(r, a => a.kind === "open_selector" || (a.kind === "ordinary" && a.action.kind === "open_diagram_filter"));
  return choose(r, a => a.kind === "set_selector" && JSON.stringify(a.selector) === JSON.stringify(selector));
}
function connect(r: GuidedAdditionResultV2, direction: "outgoing" | "incoming", order: "relationship_first" | "existing_node_first", selector?: {kind:"view";view_id:string}|{kind:"named";diagram_id:string}) {
  r = choose(r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_route" && a.action.direction === direction && a.action.selection_order === order);
  if (selector) r = setFilter(r, selector);
  if (order === "relationship_first") r = choose(r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_combination" && a.action.triple.relationship_type === "PRECEDES" && a.action.triple.from_type === "ScenarioStep" && a.action.triple.to_type === "ScenarioStep");
  if (selector?.kind === "named") {
    expect(actions(r).some(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_existing_endpoint" && c.action.action.node.node_id === "S-003")).toBe(false);
    r = choose(r, a => a.kind === "set_scope" && a.scope === "document");
    expect(actions(r).find(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_existing_endpoint" && c.action.action.node.node_id === "S-003")?.display).toContain("not in this diagram");
  }
  r = choose(r, a => a.kind === "ordinary" && a.action.kind === "choose_existing_endpoint" && a.action.node.node_id === "S-003");
  for (let i = 0; i < 6 && r.kind === "sdd-guided-addition-step" && r.state.progress.kind !== "new_assignment"; i++) {
    r = choose(r, a => a.kind === "ordinary" && ((a.action.kind === "choose_relationship_for_endpoint" && a.action.triple.relationship_type === "PRECEDES") || (a.action.kind === "set_relationship_detail_disclosure" && !a.action.disclose)));
  }
  expect(r.kind).toBe("sdd-guided-addition-step");
  return r;
}

describe("independent named workflow acceptance", () => {
  for (const direction of ["outgoing", "incoming"] as const) for (const order of ["relationship_first", "existing_node_first"] as const) {
    it(`${direction} ${order} preserves direction, named context and nonmember expansion`, () => {
      let r = connect(runtime.begin(snapshot, { workflow_version: "2.0", anchor: anchor() }), direction, order, { kind: "named", diagram_id: "DG-012" });
      const offered = actions(r);
      expect(offered.some(c => c.display === "Add to Normal checkout (DG-012)")).toBe(true);
      r = choose(r, a => a.kind === "choose_assignment" && a.choice === "suggested");
      expect(r.kind).toBe("sdd-guided-addition-complete");
      if (r.kind !== "sdd-guided-addition-complete" || r.proposal.intent.kind !== "ordinary_addition") throw new Error("Expected addition");
      const addition = r.proposal.intent.proposal.addition;
      if (addition.kind !== "relationship" || addition.relationship.from.kind !== "existing_node" || addition.relationship.to.kind !== "existing_node") throw new Error("Expected existing endpoints");
      expect([addition.relationship.from.node_id, addition.relationship.to.node_id]).toEqual(direction === "outgoing" ? ["S-001", "S-003"] : ["S-003", "S-001"]);
      expect(r.proposal.assignments).toEqual([{ element: "content", diagram_ids: ["DG-012"] }]);
      expect(r.review.lines.join("\n")).toContain("Standalone help (S-003)");
      expect(r.review.effects[0]?.added_diagram_ids).toEqual(["DG-012"]);
      expect(r.review.effects[0]?.endpoint_node_ids).toEqual(["S-003"]);
    });
  }
  it("does not infer assignments from no selector or from a type-only selector", () => {
    for (const selector of [undefined, { kind: "view" as const, view_id: "scenario_flow" }]) {
      const r = connect(runtime.begin(snapshot, { workflow_version: "2.0", anchor: anchor() }), "outgoing", "relationship_first", selector);
      expect(actions(r).some(c => c.action.kind === "choose_assignment" && c.action.choice === "suggested")).toBe(false);
      expect(actions(r).some(c => c.action.kind === "choose_assignment" && c.action.choice === "choose")).toBe(true);
    }
  });
  it("retains separate starting-node and relationship selectors without inventing a winner", () => {
    let r = runtime.begin(snapshot, { workflow_version: "2.0" });
    r = choose(r, a => a.kind === "choose_entry" && a.entry === "relationship");
    r = setFilter(r, { kind: "named", diagram_id: "DG-013" });
    expect(actions(r).some(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_starting_node" && c.action.action.node.node_type === "Diagram")).toBe(false);
    r = choose(r, a => a.kind === "ordinary" && a.action.kind === "choose_starting_node" && a.action.node.node_id === "S-001");
    r = connect(r, "outgoing", "relationship_first", { kind: "named", diagram_id: "DG-012" });
    expect(r.state.selectors.starting_node).toEqual({ kind: "named", diagram_id: "DG-013" });
    expect(r.state.selectors["outgoing.relationship_first"]).toEqual({ kind: "named", diagram_id: "DG-012" });
    expect(actions(r).some(c => c.action.kind === "choose_assignment" && c.action.choice === "suggested")).toBe(false);
  });
  it("an empty draft filters eligible node types and remains a useful starting point", () => {
    let r = runtime.begin(snapshot, { workflow_version: "2.0" });
    r = choose(r, a => a.kind === "choose_entry" && a.entry === "standalone");
    r = setFilter(r, { kind: "named", diagram_id: "DG-014" });
    expect(actions(r).some(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_standalone_node_type" && c.action.action.node_type === "ScenarioStep")).toBe(true);
    expect(actions(r).some(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_standalone_node_type" && c.action.action.node_type === "Diagram")).toBe(false);
  });
});

it("rejects a hidden nonmember action, stale state, and a runtime from another bundle", async () => {
  let r = runtime.begin(snapshot, { workflow_version: "2.0", anchor: anchor() });
  r = choose(r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_route" && a.action.direction === "outgoing" && a.action.selection_order === "relationship_first");
  r = setFilter(r, { kind: "named", diagram_id: "DG-012" });
  r = choose(r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_combination" && a.action.triple.relationship_type === "PRECEDES" && a.action.triple.to_type === "ScenarioStep");
  const n = snapshot.base.nodes.find(n => n.node_id === "S-003")!;
  expect(() => runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_existing_endpoint", node: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name } } })).toThrow();
  const offered = actions(r)[0]!.action;
  expect(() => runtime.advance(snapshot, { ...r.state, document_context: { ...r.state.document_context, revision: "stale" } }, offered)).toThrow();
  const other = createGuidedAdditionRuntimeV2(await loadBundle("bundle/v0.1/manifest.yaml"));
  expect(() => other.begin(snapshot, { workflow_version: "2.0" })).toThrow();
});

it("keeps the v2 workflow pure and the CLI free of language and mutation ownership", () => {
  for (const name of fs.readdirSync("src/authoring/guidedAddition/v2").filter(n => n.endsWith(".ts"))) {
    const source = fs.readFileSync(`src/authoring/guidedAddition/v2/${name}`, "utf8");
    expect(source, name).not.toMatch(/from ["']node:fs|from ["'][^"']*\/(?:mutations|workspace|cli)\//);
  }
  const client = fs.readFileSync("src/cli/guidedAddition.ts", "utf8");
  expect(client).not.toMatch(/bundle\.(contracts|views|authoring|profiles|vocab|syntax)|insert_node_block|insert_edge_line|resolveDocumentDiagrams|MembershipEligibility/);
});


it("explains a real loaded bundle with no enabled named types without a required empty picker", async () => {
  const root = fs.mkdtempSync("/tmp/sdd-no-named-types-");
  try {
    fs.cpSync("bundle/v0.2", root, { recursive: true });
    const file = path.join(root, "core/views.yaml");
    const views = YAML.parse(fs.readFileSync(file, "utf8"));
    for (const view of views.views) view.projection.named_diagrams.enabled = false;
    fs.writeFileSync(file, YAML.stringify(views));
    const loaded = await loadBundle(path.join(root, "manifest.yaml"));
    const blank = createNewGuidedDocumentSnapshotV2(loaded, { document_ref: "blank.sdd" });
    const engine = createGuidedAdditionRuntimeV2(loaded);
    let r = engine.begin(blank, { workflow_version: "2.0" });
    if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("Expected entry");
    expect(r.page.lines.join(" ")).toContain("no named diagram types");
    expect(actions(r).map(c => c.display)).toEqual(["Add a standalone node"]);
    r = engine.advance(blank, r.state, actions(r)[0]!.action);
    expect(actions(r).some(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_standalone_node_type" && c.action.action.node_type === "ScenarioStep")).toBe(true);
    expect(actions(r).some(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_standalone_node_type" && c.action.action.node_type === "Diagram")).toBe(false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

it("gives an empty eligible-content list a usable return action", () => {
  const text = 'SDD-TEXT 0.2\nDiagram DG-001 "Empty"\ndiagram_type=scenario_flow\nEND\nPlace P-001 "Other content"\nEND\n';
  const empty = createGuidedDocumentSnapshotV2(bundle, { document_ref: "empty.sdd", text });
  let r = runtime.begin(empty, { workflow_version: "2.0" });
  r = runtime.advance(empty, r.state, { kind: "choose_entry", entry: "assign_existing" });
  r = runtime.advance(empty, r.state, { kind: "choose_target", diagram_id: "DG-001" });
  r = runtime.advance(empty, r.state, { kind: "choose_element_kind", element_kind: "edge" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("Expected empty content page");
  expect(r.page.lines.join(" ")).toContain("No eligible content");
  expect(r.page.choices.some(c => c.action.kind === "back")).toBe(true);
});


it("offers useful creation actions for a document containing only empty diagrams", () => {
  const empty = createGuidedDocumentSnapshotV2(bundle, { document_ref: "empty.sdd", text: 'SDD-TEXT 0.2\nDiagram DG-001 "Empty"\ndiagram_type=scenario_flow\nEND\n' });
  const r = runtime.begin(empty, { workflow_version: "2.0" });
  expect(actions(r).map(c => c.display)).toEqual(["Add a standalone node", "Create a named diagram"]);
  expect(() => runtime.advance(empty, r.state, { kind: "choose_entry", entry: "relationship" })).toThrow();
});
