import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import { createGuidedDocumentSnapshotV2, createNewGuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/snapshot.js";
import { normalizeMembershipReferences } from "../src/diagrams/membership.js";

describe("named guided snapshot", () => {
  it("maps exact duplicate occurrences by source identity and exposes semantic membership", async () => {
    const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
    const text = await readFile("tests/fixtures/guided_named_diagrams.sdd", "utf8");
    const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture", text });
    const [normal, recovery, empty] = snapshot.diagrams;
    expect(normal.node_ids).toEqual(["S-001", "S-002"]);
    expect(normal.declaration_handle).toBe(snapshot.base.nodes.find((node) => node.node_id === "DG-012")!.handle);
    expect(snapshot.edges.map((edge) => [edge.from_type, edge.to_type])).toEqual([
      ["ScenarioStep", "ScenarioStep"], ["ScenarioStep", "ScenarioStep"], ["ScenarioStep", "ScenarioStep"]
    ]);
    expect(recovery.node_ids).toEqual(["S-001", "S-002"]);
    expect(empty.node_ids).toEqual([]);
    expect(snapshot.node_assignments.find((entry) => entry.node_id === "S-001")?.diagram_ids).toEqual(["DG-013"]);
    expect(snapshot.edges.map((edge) => [edge.guard, edge.explicit_diagram_ids])).toEqual([["approved", ["DG-012"]], ["retry", ["DG-013"]], ["approved", []]]);
    expect(normal.edge_handles).toEqual([snapshot.edges[0].handle]);
    expect(recovery.edge_handles).toEqual([snapshot.edges[1].handle]);
    expect(new Set(snapshot.edges.map((edge) => edge.handle)).size).toBe(3);
    expect(normal.inclusions).toEqual([{ node_id: "S-001", reasons: ["assigned_edge_endpoint"] }, { node_id: "S-002", reasons: ["assigned_edge_endpoint"] }]);
    expect(normal.node_ids).not.toContain("S-003");
    expect(empty.diagnostics.some((diagnostic) => diagnostic.code === "validate.diagram_empty")).toBe(true);
    expect(normalizeMembershipReferences(["DG-013", "DG-012", "DG-013"], bundle)).toBe("DG-012,DG-013");
  });
  it("keeps unsupported bundles and new documents available", async () => {
    const bundle = await loadBundle("bundle/v0.1/manifest.yaml");
    const snapshot = createNewGuidedDocumentSnapshotV2(bundle, { document_ref: "new" });
    expect(snapshot.capability).toEqual({ supported: false, enabled_view_ids: [] });
    expect(snapshot.diagrams).toEqual([]);
  });
});

it("offers the required diagram type in the initial ordinary node form", async () => {
  const { createGuidedAdditionRuntimeV1 } = await import("../src/authoring/guidedAddition/v1/planner.js");
  const { createNewGuidedDocumentSnapshot } = await import("../src/authoring/guidedAddition/snapshot.js");
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const snapshot = createNewGuidedDocumentSnapshot(bundle, { document_ref: "new" });
  const runtime = createGuidedAdditionRuntimeV1(bundle);
  const start = runtime.begin(snapshot, { workflow_version: "1.0" });
  expect(start.kind).toBe("sdd-guided-addition-step");
  if (start.kind !== "sdd-guided-addition-step" || !("choices" in start.page)) throw new Error("Expected node picker");
  const choice = start.page.choices.find((entry) => entry.action.kind === "choose_standalone_node_type" && entry.action.node_type === "Diagram");
  expect(choice).toBeDefined();
  const form = runtime.advance(snapshot, start.state, choice!.action);
  if (form.kind !== "sdd-guided-addition-step" || !("fields" in form.page)) throw new Error("Expected form");
  expect(form.page.fields.find((field) => field.field_id === "node_property:diagram_type")?.required).toBe(true);
});

 it("stages required advanced properties loaded from a bundle", async () => {
  const dir = await mkdtemp("/tmp/sdd-required-form-");
  try {
    await cp("bundle/v0.2", dir, { recursive: true });
    const authoringPath = path.join(dir, "core/authoring.yaml");
    const authoring = YAML.parse(await readFile(authoringPath, "utf8"));
    authoring.node_forms.by_type.Diagram.properties[0].prominence = "advanced";
    await writeFile(authoringPath, YAML.stringify(authoring));
    const bundle = await loadBundle(path.join(dir, "manifest.yaml"));
    const { createGuidedAdditionRuntimeV1 } = await import("../src/authoring/guidedAddition/v1/planner.js");
    const { createNewGuidedDocumentSnapshot } = await import("../src/authoring/guidedAddition/snapshot.js");
    const snapshot = createNewGuidedDocumentSnapshot(bundle, { document_ref: "new" });
    const runtime = createGuidedAdditionRuntimeV1(bundle);
    const start = runtime.begin(snapshot, { workflow_version: "1.0" });
    if (start.kind !== "sdd-guided-addition-step" || !("choices" in start.page)) throw new Error("Expected picker");
    const choice = start.page.choices.find((entry) => entry.action.kind === "choose_standalone_node_type" && entry.action.node_type === "Diagram")!;
    const form = runtime.advance(snapshot, start.state, choice.action);
    if (form.kind !== "sdd-guided-addition-step" || !("fields" in form.page)) throw new Error("Expected form");
    expect(form.page.fields.find((field) => field.field_id === "node_property:diagram_type")).toMatchObject({ required: true, prominence: "advanced" });
  } finally { await rm(dir, { recursive: true, force: true }); }
 });

it("maps source handles when compiled edge order differs, including identical duplicates and CRLF", async () => {
  const { compileSource } = await import("../src/compiler/compileSource.js");
  const { inspectDocumentText } = await import("../src/authoring/inspect.js");
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const source = `SDD-TEXT 0.2
Diagram DG-001 "Flow"
diagram_type=scenario_flow
END
ScenarioStep S-009 "First source"
PRECEDES S-002 {same} diagrams=DG-001
PRECEDES S-002 {same}
END
ScenarioStep S-001 "Second source"
PRECEDES S-002 {other} diagrams=DG-001
END
ScenarioStep S-002 "Target"
END
`;
  const graph = compileSource({path: "reordered", text: source}, bundle).graph!;
  expect(graph.edges.map((edge) => edge.from)).toEqual(["S-001", "S-009", "S-009"]);
  const inspected = inspectDocumentText(bundle, "reordered", source);
  if (inspected.kind !== "sdd-inspected-document") throw new Error("inspection failed");
  const sourceHandles = inspected.resource.body_items.filter((item) => item.kind === "edge_line").map((item) => item.handle);
  const snapshot = createGuidedDocumentSnapshotV2(bundle, {document_ref: "reordered", text: source.replaceAll("\n", "\r\n")});
  expect(snapshot.edges.map((edge) => edge.from)).toEqual(["S-009", "S-009", "S-001"]);
  expect(snapshot.edges.map((edge) => edge.handle)).toEqual(sourceHandles);
  expect(snapshot.edges.map((edge) => edge.line)).toEqual([6, 7, 10]);
  expect(new Set(snapshot.edges.map((edge) => edge.handle)).size).toBe(3);
  expect(new Set(snapshot.diagrams[0].edge_handles)).toEqual(new Set([sourceHandles[0], sourceHandles[2]]));
});

it("uses renamed declaration, properties, delimiter and prefix from a real loaded bundle", async () => {
  const dir = await mkdtemp("/tmp/sdd-v2-renamed-");
  try {
    await cp("bundle/v0.2", dir, {recursive: true});
    for (const filename of ["core/vocab.yaml", "core/contracts.yaml", "core/authoring.yaml", "core/schema.json"]) {
      const target = path.join(dir, filename);
      const text = (await readFile(target, "utf8")).replace(/\bDiagram\b/g, "Canvas").replace(/\bdiagram_type\b/g, "canvas_kind").replace(/\bdiagrams\b/g, "canvases").replace(/\bDG\b/g, "CV");
      await writeFile(target, text);
    }
    const contractsPath = path.join(dir, "core/contracts.yaml");
    const contracts = YAML.parse(await readFile(contractsPath, "utf8"));
    contracts.diagram_membership.references.delimiter = ";";
    await writeFile(contractsPath, YAML.stringify(contracts));
    const bundle = await loadBundle(path.join(dir, "manifest.yaml"));
    const text = `SDD-TEXT 0.2
Canvas CV-001 "Same"
canvas_kind=scenario_flow
END
Canvas CV-002 "Same"
canvas_kind=scenario_flow
END
ScenarioStep S-001 "Member"
canvases="CV-002; CV-001"
END
`;
    const result = createGuidedDocumentSnapshotV2(bundle, {document_ref: "renamed", text});
    expect(result.capability).toMatchObject({supported:true, declaration_type:"Canvas", membership_property:"canvases"});
    expect(result.diagrams.map((d) => [d.diagram_id, d.name, d.node_ids])).toEqual([["CV-001", "Same", ["S-001"]], ["CV-002", "Same", ["S-001"]]]);
    expect(result.node_assignments).toEqual([{node_id:"S-001", diagram_ids:["CV-001", "CV-002"]}]);
    const { createGuidanceCatalog } = await import("../src/authoring/guidedAddition/catalog.js");
    const { suggestNodeId } = await import("../src/authoring/guidedAddition/forms.js");
    expect(suggestNodeId(result.base, createGuidanceCatalog(bundle).getNodeType("Canvas")!)).toBe("CV-003");
  } finally { await rm(dir, {recursive:true, force:true}); }
});

it("reads disabled views, ineligible assignments, malformed references and absent capability from loaded bundles", async () => {
  const dir = await mkdtemp("/tmp/sdd-v2-capability-");
  try {
    await cp("bundle/v0.2", dir, {recursive:true});
    const viewsPath = path.join(dir, "core/views.yaml");
    const views = YAML.parse(await readFile(viewsPath, "utf8"));
    const scenario = views.views.find((view: {id:string}) => view.id === "scenario_flow");
    scenario.projection.named_diagrams.enabled = false;
    await writeFile(viewsPath, YAML.stringify(views));
    const disabled = await loadBundle(path.join(dir, "manifest.yaml"));
    const text = `SDD-TEXT 0.2\nDiagram DG-001 "Flow"\ndiagram_type=scenario_flow\nEND\nScenarioStep S-001 "Node"\ndiagrams="DG-001,"\nEND\n`;
    const invalid = createGuidedDocumentSnapshotV2(disabled, {document_ref:"invalid", text});
    expect(invalid.capability.enabled_view_ids).not.toContain("scenario_flow");
    expect(invalid.diagrams[0].view_id).toBeUndefined();
    expect(invalid.diagnostics.map((d) => d.code)).toEqual(expect.arrayContaining(["validate.diagram_invalid_type", "validate.diagram_invalid_reference"]));
    scenario.projection.named_diagrams.enabled = true;
    scenario.projection.include_node_types = [];
    scenario.conventions.renderer_defaults.relationship_references = [];
    await writeFile(viewsPath, YAML.stringify(views));
    const restricted = await loadBundle(path.join(dir, "manifest.yaml"));
    const ineligible = createGuidedDocumentSnapshotV2(restricted, {document_ref:"ineligible", text:text.replace('"DG-001,"', 'DG-001')});
    expect(ineligible.diagrams[0].node_ids).toEqual([]);
    expect(ineligible.diagnostics.some((d) => d.code === "validate.diagram_incompatible_node")).toBe(true);
    const originalViews = YAML.parse(await readFile("bundle/v0.2/core/views.yaml", "utf8"));
    for (const view of originalViews.views) delete view.projection.named_diagrams;
    await writeFile(viewsPath, YAML.stringify(originalViews));
    const contractsPath = path.join(dir, "core/contracts.yaml");
    const contracts = YAML.parse(await readFile(contractsPath, "utf8"));
    const descriptor = contracts.diagram_membership;
    delete contracts.diagram_membership;
    delete contracts.common_rules.find((r:{rule_logic?:{kind:string}}) => r.rule_logic?.kind === "duplicate_edge_identity").rule_logic.property_exclusion_refs;
    contracts.common_rules = contracts.common_rules.filter((r:{rule_logic?:{kind:string}}) => r.rule_logic?.kind !== "diagram_membership");
    await writeFile(contractsPath, YAML.stringify(contracts));
    const authoringPath = path.join(dir, "core/authoring.yaml");
    const authoring = YAML.parse(await readFile(authoringPath, "utf8"));
    for (const form of Object.values(authoring.node_forms.by_type) as Array<{properties:Array<{property:string}>}>) form.properties = form.properties.filter((f) => f.property !== descriptor.membership_property && f.property !== descriptor.type_property);
    await writeFile(authoringPath, YAML.stringify(authoring));
    const unsupported = await loadBundle(path.join(dir, "manifest.yaml"));
    const ordinary = createGuidedDocumentSnapshotV2(unsupported, {document_ref:"ordinary", text:'SDD-TEXT 0.2\nScenarioStep S-001 "Node"\nEND\n'});
    expect(ordinary.capability).toEqual({supported:false, enabled_view_ids:[]});
    expect(ordinary.diagrams).toEqual([]);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

it("stages another required advanced property using a real loaded bundle", async () => {
  const dir = await mkdtemp("/tmp/sdd-v2-required-");
  try {
    await cp("bundle/v0.2", dir, {recursive:true});
    const authoringPath = path.join(dir, "core/authoring.yaml");
    const authoring = YAML.parse(await readFile(authoringPath, "utf8"));
    authoring.node_forms.by_type.Outcome.properties.find((p:{property:string}) => p.property === "owner").required = true;
    await writeFile(authoringPath, YAML.stringify(authoring));
    const bundle = await loadBundle(path.join(dir, "manifest.yaml"));
    const { createGuidedAdditionRuntimeV1 } = await import("../src/authoring/guidedAddition/v1/planner.js");
    const { createNewGuidedDocumentSnapshot } = await import("../src/authoring/guidedAddition/snapshot.js");
    const snapshot = createNewGuidedDocumentSnapshot(bundle, {document_ref:"new"});
    const runtime = createGuidedAdditionRuntimeV1(bundle);
    const initial = runtime.begin(snapshot, {workflow_version:"1.0"});
    if (initial.kind !== "sdd-guided-addition-step" || !("choices" in initial.page)) throw new Error("Expected picker");
    const action = initial.page.choices.find((choice) => choice.action.kind === "choose_standalone_node_type" && choice.action.node_type === "Outcome")!.action;
    const form = runtime.advance(snapshot, initial.state, action);
    if (form.kind !== "sdd-guided-addition-step" || !("fields" in form.page)) throw new Error("Expected form");
    expect(form.page.fields.find((field) => field.field_id === "node_property:owner")).toMatchObject({required:true, prominence:"advanced"});
  } finally { await rm(dir, {recursive:true, force:true}); }
});

it("reports a dangling relationship endpoint with an authoring diagnostic and source location", async () => {
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const text = 'SDD-TEXT 0.2\nScenarioStep S-001 "Start"\nPRECEDES S-999\nEND\n';
  try {
    createGuidedDocumentSnapshotV2(bundle, {document_ref: "dangling.sdd", text});
    throw new Error("Expected unresolved endpoint to be rejected");
  } catch (error) {
    expect(error).toMatchObject({code:"guided_addition.unresolved_endpoint", diagnostics:[{code:"guided_addition.unresolved_endpoint", stage:"authoring", severity:"error", span:{line:3}}]});
  }
});
