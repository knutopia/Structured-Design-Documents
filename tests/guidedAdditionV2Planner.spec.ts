import path from "node:path";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import { createGuidedDocumentSnapshotV2, createNewGuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/snapshot.js";
import { createGuidedAdditionRuntimeV2 } from "../src/authoring/guidedAddition/v2/planner.js";

describe("v2 diagram creation", () => {
  it("offers an enabled type in the initial form and reviews an empty draft", async () => {
    const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
    const snapshot = createNewGuidedDocumentSnapshotV2(bundle, { document_ref: "draft.sdd", path: "draft.sdd" });
    const runtime = createGuidedAdditionRuntimeV2(bundle);
    let result = runtime.begin(snapshot, { workflow_version: "2.0" });
    expect(result.kind).toBe("sdd-guided-addition-step");
    if (result.kind !== "sdd-guided-addition-step") return;
    expect(result.page.kind).toBe("choice");
    result = runtime.advance(snapshot, result.state, { kind: "choose_entry", entry: "create_diagram" });
    if (result.kind !== "sdd-guided-addition-step" || result.page.kind !== "ordinary" || !("fields" in result.page.page)) throw new Error("expected form");
    const typeKey = `node_property:${bundle.contracts.diagram_membership!.type_property}`;
    const typeField = result.page.page.fields.find(field => field.field_id === typeKey)!;
    expect(typeField.required).toBe(true);
    expect(typeField.allowed_values?.length).toBeGreaterThan(0);
    const type = typeField.allowed_values![0]!;
    expect(result.page.value_labels?.[typeKey]?.[type]).toBe(bundle.views.views.find(view => view.id === type)?.name);
    result = runtime.advance(snapshot, result.state, { kind: "ordinary", action: { ...result.page.page.submit_action, values: [
      { field_id: "node_id", value_kind: "bare_value", raw_value: "DG-001" },
      { field_id: "name", value_kind: "quoted_string", raw_value: "Draft" },
      { field_id: typeKey, value_kind: "bare_value", raw_value: type }
    ] } });
    // Optional details may be offered before completion.
    if (result.kind === "sdd-guided-addition-step" && result.page.kind === "ordinary" && "choices" in result.page.page) {
      const decline = result.page.page.choices.find(choice => choice.action.kind === "set_node_detail_disclosure" && !choice.action.disclose);
      if (decline) result = runtime.advance(snapshot, result.state, { kind: "ordinary", action: decline.action });
    }
    expect(result.kind).toBe("sdd-guided-addition-complete");
    if (result.kind === "sdd-guided-addition-complete") {
      expect(result.proposal.intent.kind).toBe("create_diagram");
      expect(result.review.lines.join(" ")).toContain("no members yet");
      expect(result.review.lines.filter((line) => line.startsWith("Diagram type:")))
        .toEqual([`Diagram type: ${bundle.views.views.find(view => view.id === type)?.name} (${type})`]);
    }
  });
});

it("offers distinct exact relationship occurrences and preserves prior assignments in review", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  let r = runtime.begin(snapshot, { workflow_version: "2.0" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_entry", entry: "assign_existing" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_target", diagram_id: "DG-012" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_element_kind", element_kind: "edge" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected edge choices");
  expect(r.page.choices).toHaveLength(3);
  expect(r.page.choices.map(c => c.display).join("\n")).toContain("condition: retry");
  expect(new Set(r.page.choices.map(c => c.display)).size).toBe(3);
  const retry = r.page.choices.find(c => c.display.includes("condition: retry"))!;
  r = runtime.advance(snapshot, r.state, retry.action);
  r = runtime.advance(snapshot, r.state, { kind: "continue" });
  expect(r.kind).toBe("sdd-guided-addition-complete");
  if (r.kind === "sdd-guided-addition-complete") {
    expect(r.review.lines.join(" ")).toContain("Payment recovery (DG-013)");
    expect(r.review.lines.join(" ")).not.toContain("will also be included");
    expect(r.proposal.assignments).toEqual([{ element: "existing", diagram_ids: ["DG-012"] }]);
  }
});

it("keeps a named selector in the relationship-first endpoint context and allows clearing and reselecting", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  const n = snapshot.base.nodes.find(x => x.node_id === "S-001")!;
  let r = runtime.begin(snapshot, { workflow_version: "2.0", anchor: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_route", direction: "outgoing", selection_order: "relationship_first" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "open_diagram_filter", browse_id: "outgoing.relationship_first" } });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "outgoing.relationship_first", selector: { kind: "named", diagram_id: "DG-012" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_combination", triple: { from_type: "ScenarioStep", relationship_type: "PRECEDES", to_type: "ScenarioStep" } } });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected endpoint choices");
  expect(r.page.lines.join(" ")).toContain("Normal checkout");
  expect(r.page.choices.map(c => c.display).join(" ")).toContain("Payment");
  expect(r.page.choices.map(c => c.display).join(" ")).not.toContain("Standalone help");
  r = runtime.advance(snapshot, r.state, { kind: "set_scope", browse_id: "outgoing.relationship_first", scope: "document" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected endpoint choices");
  expect(r.page.choices.map(c => c.display).join(" ")).toContain("Standalone help");
  r = runtime.advance(snapshot, r.state, { kind: "open_selector", browse_id: "outgoing.relationship_first" });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "outgoing.relationship_first", selector: { kind: "all" } });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected endpoint choices");
  expect(r.page.choices.some(c => c.action.kind === "open_selector")).toBe(true);
  r = runtime.advance(snapshot, r.state, { kind: "open_selector", browse_id: "outgoing.relationship_first" });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "outgoing.relationship_first", selector: { kind: "named", diagram_id: "DG-014" } });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected endpoint choices");
  expect(r.page.lines.join(" ")).toContain("Empty draft");
  expect(r.page.choices.some(c => c.action.kind === "set_scope")).toBe(true);
});

it.each([
  ["outgoing", "relationship_first"], ["outgoing", "existing_node_first"],
  ["incoming", "relationship_first"], ["incoming", "existing_node_first"]
] as const)("preserves %s %s direction through named filtering and an explicit assignment", async (direction, selection_order) => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  const n = snapshot.base.nodes.find(x => x.node_id === "S-001")!;
  let r = runtime.begin(snapshot, { workflow_version: "2.0", anchor: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_route", direction, selection_order } });
  const id = `${direction}.${selection_order}`;
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "open_diagram_filter", browse_id: id } });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: id, selector: { kind: "named", diagram_id: "DG-012" } });
  const options = () => {
    if (r.kind !== "sdd-guided-addition-step") throw new Error("expected step");
    return r.page.kind === "choice" ? r.page.choices.map(c => c.action) : "choices" in r.page.page ? r.page.page.choices.map(c => ({ kind: "ordinary" as const, action: c.action })) : [];
  };
  const choose = (pred: (a: ReturnType<typeof options>[number]) => boolean) => { const action = options().find(pred); if (!action) throw new Error(`choice unavailable ${JSON.stringify(options())}`); r = runtime.advance(snapshot, r.state, action); };
  const triple = (a: ReturnType<typeof options>[number]) => a.kind === "ordinary" && a.action.kind === "choose_relationship_combination" && a.action.triple.relationship_type === "PRECEDES" && a.action.triple.from_type === "ScenarioStep" && a.action.triple.to_type === "ScenarioStep";
  const endpoint = (a: ReturnType<typeof options>[number]) => a.kind === "ordinary" && a.action.kind === "choose_existing_endpoint" && a.action.node.node_id === "S-002";
  if (selection_order === "relationship_first") { choose(triple); choose(endpoint); } else { choose(endpoint); if (options().some(a => a.kind === "ordinary" && a.action.kind === "choose_relationship_for_endpoint")) choose(a => a.kind === "ordinary" && a.action.kind === "choose_relationship_for_endpoint" && a.action.triple.relationship_type === "PRECEDES"); }
  for (let i = 0; i < 8 && r.kind === "sdd-guided-addition-step" && r.state.progress.kind !== "new_assignment"; i++) {
    const actions = options();
    const action = actions.find(a => a.kind === "ordinary" && a.action.kind === "set_relationship_detail_disclosure" && !a.action.disclose) ?? actions.find(a => a.kind === "ordinary" && a.action.kind === "choose_existing_target_organization" && a.action.organization === "leave_current");
    if (!action) throw new Error(`unhandled page ${JSON.stringify(r)}`);
    r = runtime.advance(snapshot, r.state, action);
  }
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected assignment");
  if (r.state.progress.kind === "new_assignment" && r.state.progress.phase === "reuse") r = runtime.advance(snapshot, r.state, { kind: "continue" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_assignment", choice: "suggested" });
  expect(r.kind).toBe("sdd-guided-addition-complete");
  if (r.kind === "sdd-guided-addition-complete" && r.proposal.intent.kind === "ordinary_addition") {
    const p = r.proposal.intent.proposal;
    expect(p.intent).toMatchObject({ direction, selection_order });
    expect(p.addition.kind).toBe("relationship");
    if (p.addition.kind === "relationship") expect([p.addition.relationship.from.kind === "existing_node" ? p.addition.relationship.from.node_id : "", p.addition.relationship.to.kind === "existing_node" ? p.addition.relationship.to.node_id : ""]).toEqual(direction === "outgoing" ? ["S-001", "S-002"] : ["S-002", "S-001"]);
    expect(r.proposal.assignments).toEqual([{ element: "content", diagram_ids: ["DG-012"] }]);
  }
});

it("browses nodes outside the named view while retaining the named context", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const source = fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") + '\nMetric M-001 "Outside metric"\nEND\n';
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: source });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  let r = runtime.begin(snapshot, { workflow_version: "2.0" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_entry", entry: "relationship" });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "open_diagram_filter", browse_id: "starting_node" } });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "starting_node", selector: { kind: "named", diagram_id: "DG-012" } });
  r = runtime.advance(snapshot, r.state, { kind: "set_scope", browse_id: "starting_node", scope: "document" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected nodes");
  const metric = r.page.choices.find(c => c.display.includes("Outside metric"));
  expect(metric?.display).toContain("not in this diagram");
  r = runtime.advance(snapshot, r.state, metric!.action);
  expect(r.state.selectors.starting_node).toEqual({ kind: "named", diagram_id: "DG-012" });
});

it("assigns an endpoint-derived anchor explicitly, and recognizes an already explicit anchor", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  const start = (id: string) => { const n = snapshot.base.nodes.find(x => x.node_id === id)!; return runtime.begin(snapshot, { workflow_version: "2.0", anchor: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name } }); };
  let r = start("S-002");
  const n = snapshot.base.nodes.find(x => x.node_id === "S-002")!;
  r = runtime.advance(snapshot, r.state, { kind: "choose_element", element: { kind: "node", handle: n.handle, node_id: n.node_id } });
  r = runtime.advance(snapshot, r.state, { kind: "choose_target", diagram_id: "DG-012" });
  r = runtime.advance(snapshot, r.state, { kind: "continue" });
  expect(r.kind).toBe("sdd-guided-addition-complete");
  if (r.kind === "sdd-guided-addition-complete") expect(r.proposal.assignments).toEqual([{ element: "existing", diagram_ids: ["DG-012"] }]);
  const explicit = snapshot.base.nodes.find(x => x.node_id === "S-001")!;
  r = start("S-001");
  r = runtime.advance(snapshot, r.state, { kind: "choose_element", element: { kind: "node", handle: explicit.handle, node_id: explicit.node_id } });
  r = runtime.advance(snapshot, r.state, { kind: "choose_target", diagram_id: "DG-013" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected choices");
  expect(r.page.lines.join(" ")).toContain("Already assigned and kept");
  r = runtime.advance(snapshot, r.state, { kind: "continue" });
  expect(r.kind).toBe("sdd-guided-addition-no-change");
});

it("explains absent diagrams and returns to entry without an empty picker", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const text = 'SDD-TEXT 0.2\nScenarioStep S-001 "First"\nEND\n';
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  let r = runtime.begin(snapshot, { workflow_version: "2.0" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_entry", entry: "assign_existing" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected explanation");
  expect(r.page.lines.join(" ")).toContain("Create a named diagram");
  r = runtime.advance(snapshot, r.state, { kind: "back" });
  expect(r.state.progress.kind).toBe("entry");
});

it("keeps confirmed targets across Back and requires a choice when edited content becomes incompatible", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  let r = runtime.begin(snapshot, { workflow_version: "2.0" });
  r = runtime.advance(snapshot, r.state, { kind: "choose_entry", entry: "standalone" });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "open_diagram_filter", browse_id: "standalone_node_type" } });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "standalone_node_type", selector: { kind: "named", diagram_id: "DG-012" } });
  const typePage = r;
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_standalone_node_type", node_type: "ScenarioStep" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "submit_new_node_fields", local_node_id: "node_1", field_group: "primary", values: [{ field_id: "node_id", value_kind: "bare_value", raw_value: "S-004" }, { field_id: "name", value_kind: "quoted_string", raw_value: "New" }] } });
  function choices() { if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "ordinary" || !("choices" in r.page.page)) throw new Error("expected ordinary choices"); return r.page.page.choices; }
  if (choices().some(c => c.action.kind === "set_node_detail_disclosure")) r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "set_node_detail_disclosure", disclose: false } });
  const order = choices().find(c => c.action.kind === "choose_same_level_order")!;
  const beforeOrder = r;
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: order.action });
  r = runtime.advance(snapshot, r.state, { kind: "choose_assignment", choice: "suggested" });
  expect(r.kind).toBe("sdd-guided-addition-complete");
  const selected = r.state;
  r = runtime.restore(snapshot, beforeOrder, selected);
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: order.action });
  expect(r.kind).toBe("sdd-guided-addition-complete");
  if (r.kind === "sdd-guided-addition-complete") expect(r.proposal.assignments).toEqual([{ element: "content", diagram_ids: ["DG-012"] }]);
  // Return to the type picker, broaden it, and replace the content with a Metric.
  r = runtime.restore(snapshot, typePage, selected);
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "open_diagram_filter", browse_id: "standalone_node_type" } });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "standalone_node_type", selector: { kind: "all" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_standalone_node_type", node_type: "Metric" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "submit_new_node_fields", local_node_id: "node_1", field_group: "primary", values: [{ field_id: "node_id", value_kind: "bare_value", raw_value: "M-001" }, { field_id: "name", value_kind: "quoted_string", raw_value: "Metric" }] } });
  if (choices().some(c => c.action.kind === "set_node_detail_disclosure")) r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "set_node_detail_disclosure", disclose: false } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: choices().find(c => c.action.kind === "choose_same_level_order")!.action });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected compatibility decision");
  expect(r.page.lines.join(" ")).toContain("Previously chosen Normal checkout (DG-012) cannot include this addition");
  expect(r.state.assignments).toEqual([{ element: "content", diagram_ids: ["DG-012"] }]);
});

it("offers structural relationship reuse before organization and resumes organization for a deliberate duplicate", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const text = 'SDD-TEXT 0.2\nDiagram DG-001 "Map"\n  diagram_type=ia_place_map\nEND\nPlace P-001 "Home"\n  CONTAINS P-002\nEND\nPlace P-002 "Detail"\nEND\n';
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  const n = snapshot.base.nodes.find(x => x.node_id === "P-001")!;
  let r = runtime.begin(snapshot, { workflow_version: "2.0", anchor: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_route", direction: "outgoing", selection_order: "relationship_first" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_combination", triple: { from_type: "Place", relationship_type: "CONTAINS", to_type: "Place" } } });
  const target = snapshot.base.nodes.find(x => x.node_id === "P-002")!;
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_existing_endpoint", node: { kind: "existing_node", handle: target.handle, node_id: target.node_id, node_type: target.node_type, name: target.name } } });
  if (r.kind === "sdd-guided-addition-step" && r.page.kind === "ordinary" && "choices" in r.page.page && r.page.page.choices.some(c => c.action.kind === "set_relationship_detail_disclosure")) r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "set_relationship_detail_disclosure", disclose: false } });
  expect(r.state.progress.kind).toBe("new_assignment");
  if (r.state.progress.kind !== "new_assignment") throw new Error("expected reuse");
  expect(r.state.progress.phase).toBe("reuse");
  expect(r.state.progress.resume_state?.progress.kind).toBe("relationship.choose_organization");
  r = runtime.advance(snapshot, r.state, { kind: "continue" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "ordinary") throw new Error("expected organization");
  expect(r.page.page.page_kind).toBe("choose_existing_target_organization");
});

it("assigns a new relationship and independently assigns its new endpoint only when requested", async () => {
  const bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml"));
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", path: "fixture.sdd", text: fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8") });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  const anchor = snapshot.base.nodes.find(x => x.node_id === "S-001")!;
  let r = runtime.begin(snapshot, { workflow_version: "2.0", anchor: { kind: "existing_node", handle: anchor.handle, node_id: anchor.node_id, node_type: anchor.node_type, name: anchor.name } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_route", direction: "outgoing", selection_order: "relationship_first" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "open_diagram_filter", browse_id: "outgoing.relationship_first" } });
  r = runtime.advance(snapshot, r.state, { kind: "set_selector", browse_id: "outgoing.relationship_first", selector: { kind: "named", diagram_id: "DG-012" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "choose_relationship_combination", triple: { from_type: "ScenarioStep", relationship_type: "PRECEDES", to_type: "ScenarioStep" } } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "create_new_endpoint", node_type: "ScenarioStep" } });
  r = runtime.advance(snapshot, r.state, { kind: "ordinary", action: { kind: "submit_new_node_fields", local_node_id: "node_1", field_group: "primary", values: [{ field_id: "node_id", value_kind: "bare_value", raw_value: "S-004" }, { field_id: "name", value_kind: "quoted_string", raw_value: "New step" }] } });
  for (let i = 0; i < 5 && r.kind === "sdd-guided-addition-step" && r.state.progress.kind !== "new_assignment"; i++) {
    if (r.page.kind !== "ordinary" || !("choices" in r.page.page)) throw new Error("expected choice");
    const action = r.page.page.choices.find(c => c.action.kind === "set_node_detail_disclosure" && !c.action.disclose)?.action ?? r.page.page.choices.find(c => c.action.kind === "set_relationship_detail_disclosure" && !c.action.disclose)?.action ?? r.page.page.choices.find(c => c.action.kind === "choose_same_level_order")?.action;
    if (!action) throw new Error(`unhandled ${r.page.page.page_kind}`);
    r = runtime.advance(snapshot, r.state, { kind: "ordinary", action });
  }
  r = runtime.advance(snapshot, r.state, { kind: "choose_assignment", choice: "suggested" });
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("expected independent assignment");
  expect(r.page.lines.join(" ")).toContain("default is no explicit assignment");
  const additional = r.page.choices.find(c => c.display.includes("Payment recovery"))!;
  r = runtime.advance(snapshot, r.state, additional.action);
  r = runtime.advance(snapshot, r.state, { kind: "continue" });
  expect(r.kind).toBe("sdd-guided-addition-complete");
  if (r.kind === "sdd-guided-addition-complete") {
    expect(r.proposal.assignments).toEqual([{ element: "content", diagram_ids: ["DG-012"] }, { element: "new_node", diagram_ids: ["DG-013"] }]);
    expect(r.review.lines.join(" ")).toContain("New step (S-004)");
  }
});
