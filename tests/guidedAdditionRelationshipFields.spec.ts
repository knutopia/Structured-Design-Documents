import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import { verifyProposal } from "../src/authoring/additionProposalsV1.js";
import { createGuidedOpaqueId } from "../src/authoring/guidedAddition/identifiers.js";
import { createGuidanceCatalog } from "../src/authoring/guidedAddition/catalog.js";
import { normalizeAndValidateEdgeFields } from "../src/authoring/guidedAddition/forms.js";
import { createGuidedDocumentSnapshot } from "../src/authoring/guidedAddition/snapshot.js";
import { createGuidedAdditionEngineV1 } from "../src/authoring/guidedAddition/v1/planner.js";
import type { Bundle } from "../src/bundle/types.js";
import type { GuidedAdditionActionV1, GuidedAdditionResultV1 } from "../src/authoring/guidedAddition/v1/contracts.js";

const source = fs.readFileSync("examples/rendered/v0.2/ui_contracts_diagram_type/ui_state_fallback_example/ui_state_fallback.sdd", "utf8");

function setup(bundle: Bundle, excluded = bundle.contracts.diagram_membership?.membership_property) {
  const snapshot = createGuidedDocumentSnapshot(bundle, { document_ref: "scratch.sdd", text: source });
  const runtime = createGuidedAdditionEngineV1(bundle, excluded);
  const node = snapshot.nodes.find(n => n.node_id === "C-060")!;
  let result = runtime.begin(snapshot, {
    workflow_version: "1.0",
    anchor: { kind: "existing_node", handle: node.handle, node_id: node.node_id, node_type: node.node_type, name: node.name }
  });
  const advance = (action: GuidedAdditionActionV1) => {
    result = runtime.advance(snapshot, result.state, action);
    return result;
  };
  advance({ kind: "choose_relationship_route", direction: "outgoing", selection_order: "relationship_first" });
  advance({
    kind: "choose_relationship_combination",
    triple: { from_type: "Component", relationship_type: "BINDS_TO", to_type: "DataEntity" }
  });
  return { snapshot, runtime, get result() { return result; }, advance };
}
function form(result: GuidedAdditionResultV1) {
  if (result.kind !== "sdd-guided-addition-step" || !("fields" in result.page)) throw new Error("expected form");
  return result.page;
}

describe("relationship fields follow the loaded bundle", () => {
  it.each(["existing", "new"] as const)("collects required binding field before review for %s endpoints", async (endpoint) => {
    const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
    const flow = setup(bundle);
    if (endpoint === "existing") {
      const n = flow.snapshot.nodes.find(n => n.node_id === "D-060")!;
      flow.advance({
        kind: "choose_existing_endpoint",
        node: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name }
      });
    } else {
      flow.advance({ kind: "create_new_endpoint", node_type: "DataEntity" });
      flow.advance({
        kind: "submit_new_node_fields",
        local_node_id: "node_1",
        field_group: "primary",
        values: [
          { field_id: "node_id", value_kind: "bare_value", raw_value: "D-999" },
          { field_id: "name", value_kind: "quoted_string", raw_value: "New entity" }
        ]
      });
      if (flow.result.kind === "sdd-guided-addition-step" && flow.result.page.page_kind === "choose_node_detail_disclosure") {
        flow.advance({ kind: "set_node_detail_disclosure", disclose: false });
      }
    }
    const page = form(flow.result);
    expect(page.submit_action).toMatchObject({ field_group: "required" });
    expect(page.fields.map(f => f.field_id)).toEqual(["edge_property:field"]);
    const submit = {
      kind: "submit_relationship_fields" as const,
      local_edge_id: "edge_1",
      field_group: "required" as const,
      values: []
    };
    expect(() => flow.advance(submit)).toThrowError(expect.objectContaining({ code: "guided_addition.required_field_missing" }));
    flow.advance({ ...submit, values: [{ field_id: "edge_property:field", value_kind: "quoted_string", raw_value: "status" }] });
    if (flow.result.kind === "sdd-guided-addition-step") expect(flow.result.page.page_kind).not.toBe("choose_relationship_detail_disclosure");
  });

  it("changes the field prompt when the bundle relaxes requiredness", async () => {
    const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
    const rel = bundle.contracts.relationships.find(r => r.type === "BINDS_TO")!;
    rel.constraints = rel.constraints.filter(c => c.rule_logic?.kind !== "required_edge_property");
    const flow = setup(bundle);
    const n = flow.snapshot.nodes.find(n => n.node_id === "D-060")!;
    flow.advance({
      kind: "choose_existing_endpoint",
      node: { kind: "existing_node", handle: n.handle, node_id: n.node_id, node_type: n.node_type, name: n.name }
    });
    expect(flow.result.kind).toBe("sdd-guided-addition-step");
    if (flow.result.kind === "sdd-guided-addition-step") expect(flow.result.page.page_kind).toBe("choose_relationship_detail_disclosure");
  });

  it("uses the guard atom from the loaded grammar", async () => {
    const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
    const snapshot = createGuidedDocumentSnapshot(bundle, { document_ref: "scratch.sdd", text: source });
    const relationship = createGuidanceCatalog(bundle).getRelationship({ from: "Place", type: "NAVIGATES_TO", to: "Place" })!;
    const validate = (b: Bundle, guard: string) => normalizeAndValidateEdgeFields(snapshot, createGuidanceCatalog(b), relationship, { event: "E-001", guard, props: {} }).diagnostics;
    expect(validate(bundle, "ready && allowed")).toEqual([]);
    expect(validate(bundle, "ready}")).toEqual(expect.arrayContaining([expect.objectContaining({ code: "guided_addition.invalid_field_value", message: expect.stringContaining("}") })]));
    const modified = structuredClone(bundle);
    const atom = modified.syntax.atoms.guard_text!;
    if (!("accepts_any_character_except" in atom)) throw new Error("expected guard text atom");
    atom.accepts_any_character_except.push("!");
    expect(validate(bundle, "ready!")).toEqual([]);
    expect(validate(modified, "ready!")).toEqual(expect.arrayContaining([expect.objectContaining({ code: "guided_addition.invalid_field_value" })]));
  });
});

it("skips disclosure for diagram-only fields and retains navigation values through guard correction", async () => {
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const snapshot = createGuidedDocumentSnapshot(bundle, { document_ref: "scratch.sdd", text: source + '\nPlace P-999 "Next"\nEND\n' });
  const runtime = createGuidedAdditionEngineV1(bundle, bundle.contracts.diagram_membership?.membership_property);
  const ref = (id: string) => {
    const node = snapshot.nodes.find((candidate) => candidate.node_id === id)!;
    return {
      kind: "existing_node" as const,
      handle: node.handle,
      node_id: node.node_id,
      node_type: node.node_type,
      name: node.name
    };
  };
  const begin = () => runtime.begin(snapshot, { workflow_version: "1.0", anchor: ref("P-060") });
  const route = (result: GuidedAdditionResultV1, relationship_type: string, to_type: string, target: string) => {
    result = runtime.advance(snapshot, result.state, {
      kind: "choose_relationship_route",
      direction: "outgoing",
      selection_order: "relationship_first"
    });
    result = runtime.advance(snapshot, result.state, {
      kind: "choose_relationship_combination",
      triple: { from_type: "Place", relationship_type, to_type }
    });
    return runtime.advance(snapshot, result.state, { kind: "choose_existing_endpoint", node: ref(target) });
  };
  const structural = route(begin(), "COMPOSED_OF", "Component", "C-060");
  expect(structural.kind).toBe("sdd-guided-addition-step");
  if (structural.kind === "sdd-guided-addition-step") expect(structural.page.page_kind).toBe("choose_existing_target_organization");

  let navigation = route(begin(), "NAVIGATES_TO", "Place", "P-999");
  if (navigation.kind !== "sdd-guided-addition-step") throw new Error("expected optional disclosure");
  expect(navigation.page.page_kind).toBe("choose_relationship_detail_disclosure");
  navigation = runtime.advance(snapshot, navigation.state, { kind: "set_relationship_detail_disclosure", disclose: true });
  const page = form(navigation);
  expect(page.fields.map(f => f.field_id)).toEqual(expect.arrayContaining(["edge_annotation:event", "edge_annotation:guard"]));
  const action = {
    kind: "submit_relationship_fields" as const,
    local_edge_id: "edge_1",
    field_group: "additional" as const,
    values: [
      { field_id: "edge_annotation:event", value_kind: "quoted_string" as const, raw_value: "E-001" },
      { field_id: "edge_annotation:guard", value_kind: "quoted_string" as const, raw_value: "ready}" }
    ]
  };
  expect(() => runtime.advance(snapshot, navigation.state, action)).toThrowError(expect.objectContaining({ code: "guided_addition.invalid_field_value", message: expect.stringContaining("Condition") }));
  const corrected = runtime.advance(snapshot, navigation.state, { ...action, values: [action.values[0]!, { ...action.values[1]!, raw_value: "ready" }] });
  expect(corrected.kind).toBe("sdd-guided-addition-complete");
  if (corrected.kind === "sdd-guided-addition-complete" && corrected.proposal.addition.kind === "relationship") {
    expect(corrected.proposal.addition.relationship.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ field_id: "edge_annotation:event", raw_value: "E-001" }),
      expect.objectContaining({ field_id: "edge_annotation:guard", raw_value: "ready" })
    ]));
    const proposal = structuredClone(corrected.proposal);
    if (proposal.addition.kind !== "relationship") throw new Error("expected relationship");
    proposal.addition.relationship.fields.find((field) => field.field_id === "edge_annotation:guard")!.raw_value = "ready}";
    const { proposal_id: _oldId, ...body } = proposal;
    proposal.proposal_id = createGuidedOpaqueId("addp", body);
    const verified = verifyProposal(createGuidanceCatalog(bundle), snapshot, proposal, "scratch.sdd");
    expect(verified.operations).toEqual([]);
    expect(verified.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "guided_addition.invalid_field_value" })
    ]));
  }
});

it("merges required and optional fields in the unfiltered v1 workflow", async () => {
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const flow = setup(bundle, "");
  const node = flow.snapshot.nodes.find((candidate) => candidate.node_id === "D-060")!;
  flow.advance({
    kind: "choose_existing_endpoint",
    node: {
      kind: "existing_node",
      handle: node.handle,
      node_id: node.node_id,
      node_type: node.node_type,
      name: node.name
    }
  });
  flow.advance({
    kind: "submit_relationship_fields",
    local_edge_id: "edge_1",
    field_group: "required",
    values: [{ field_id: "edge_property:field", value_kind: "quoted_string", raw_value: "status" }]
  });
  if (flow.result.kind !== "sdd-guided-addition-step") throw new Error("expected disclosure");
  expect(flow.result.page.page_kind).toBe("choose_relationship_detail_disclosure");
  flow.advance({ kind: "set_relationship_detail_disclosure", disclose: true });
  expect(form(flow.result).fields.map((field) => field.field_id)).toEqual(["edge_property:diagrams"]);
  const result = flow.advance({
    kind: "submit_relationship_fields",
    local_edge_id: "edge_1",
    field_group: "additional",
    values: [{ field_id: "edge_property:diagrams", value_kind: "quoted_string", raw_value: "DG-001" }]
  });
  expect(result.kind).toBe("sdd-guided-addition-complete");
  if (result.kind === "sdd-guided-addition-complete" && result.proposal.addition.kind === "relationship") {
    expect(result.proposal.addition.relationship.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ field_id: "edge_property:field", raw_value: "status" }),
      expect.objectContaining({ field_id: "edge_property:diagrams", raw_value: "DG-001" })
    ]));
  }
});
