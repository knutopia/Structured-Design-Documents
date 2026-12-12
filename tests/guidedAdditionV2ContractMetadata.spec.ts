import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import Ajv2020Import from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import {
  applyAdditionProposalV2,
  createContractIndex,
  createGuidedAdditionRuntimeV2,
  createGuidedDocumentSnapshotV2,
  getBundleResolvedContractSubjectDetail,
  loadBundle
} from "../src/index.js";
import { createAuthoringWorkspace } from "../src/authoring/workspace.js";
import { createGuidedOpaqueId } from "../src/authoring/guidedAddition/identifiers.js";

const Ajv2020=Ajv2020Import as unknown as new (options: object) => { compile(schema: object): ((value: unknown) => boolean)&{ errors?: unknown } };
const schema=(id: string) => createContractIndex().shapes.find((shape) => shape.shape_id===`shared.shape.${id}`)!.schema;
const validators = new Map<string, ((value: unknown) => boolean) & { errors?: unknown }>();
const validate = (id: string, value: unknown) => {
  let check = validators.get(id);
  if (!check) {
    check = new Ajv2020({ strict: false }).compile(schema(id));
    validators.set(id, check);
  }
  expect(check(value), JSON.stringify(check.errors)).toBe(true);
};
it("publishes strict v2 shapes against real snapshot, runtime and executor results", async () => {
  for(const shape of createContractIndex().shapes.filter((entry) => entry.shape_id.startsWith("shared.shape.guided_v2_"))) expect(() => new Ajv2020({ strict: false }).compile(shape.schema)).not.toThrow();
  const bundle=await loadBundle("bundle/v0.2/manifest.yaml");
  const text=await readFile("tests/fixtures/guided_named_diagrams.sdd", "utf8");
  const snapshot=createGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", path: "test.sdd", text });
  const runtime=createGuidedAdditionRuntimeV2(bundle);
  const request={ workflow_version: "2.0" as const };
  const first=runtime.begin(snapshot, request);
  validate("guided_v2_snapshot", snapshot); validate("guided_v2_request", request); validate("guided_v2_begin_args", { snapshot, request }); validate("guided_v2_result", first);
  if(first.kind!=="sdd-guided-addition-step"||first.page.kind!=="choice") throw new Error("Expected entry page");
  const action=first.page.choices.find((choice) => choice.action.kind==="choose_entry"&&choice.action.entry==="standalone")!.action;
  const second=runtime.advance(snapshot, first.state, action);
  const discard = runtime.discardFormDrafts(action);
  expect(discard).toBe(true);
  validate("guided_v2_discard_form_drafts_args", {action});
  validate("guided_v2_discard_form_drafts_result", discard);
  expect(runtime.discardFormDrafts({kind:"set_scope",browse_id:"x",scope:"document"})).toBe(false);
  validate("guided_v2_discard_form_drafts_result", false);
  validate("guided_v2_action", action); validate("guided_v2_state", first.state); validate("guided_v2_progress", first.state.progress); validate("guided_v2_page", first.page); validate("guided_v2_advance_args", { snapshot, state: first.state, action }); validate("guided_v2_result", second);
  const restored = runtime.restore(snapshot, first, second.state);
  validate("guided_v2_restore_args", {snapshot,previous_result:first,current_state:second.state});
  validate("guided_v2_result", restored);
  const part={ kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: { document_ref: "test.sdd", path: "test.sdd", base_revision: snapshot.base.revision, bundle_fingerprint: snapshot.base.bundle_fingerprint }, intent: { kind: "assign_existing" as const, element: { kind: "edge" as const, handle: snapshot.edges[0].handle } }, assignments: [{ element: "existing" as const, diagram_ids: ["DG-012"] }] };
  const proposal={ ...part, proposal_id: createGuidedOpaqueId("addp", part) };
  const root=await mkdtemp("/tmp/sdd-contract-v2-");
  try {
    await writeFile(path.join(root, "test.sdd"), text); const workspace=createAuthoringWorkspace(root);
    const noop=await applyAdditionProposalV2(workspace, bundle, { proposal });
    expect(noop.kind).toBe("sdd-addition-proposal-no-change"); validate("guided_v2_apply_args", { proposal }); validate("guided_v2_proposal", proposal); validate("guided_v2_apply_result", noop);
    const changed={ ...part, assignments: [{ element: "existing" as const, diagram_ids: ["DG-013"] }] };
    const applied=await applyAdditionProposalV2(workspace, bundle, { proposal: { ...changed, proposal_id: createGuidedOpaqueId("addp", changed) } });
    expect(applied.kind==="sdd-addition-proposal-result"&&applied.status).toBe("applied"); validate("guided_v2_apply_result", applied);
  } finally { await rm(root, { recursive: true, force: true }); }
  expect(new Ajv2020({ strict: false }).compile(schema("guided_addition_begin_args"))({ snapshot, request })).toBe(false);
  expect(new Ajv2020({ strict: false }).compile(schema("guided_v2_proposal"))({ ...proposal, surprise: true })).toBe(false);
  const resolved=getBundleResolvedContractSubjectDetail("domain.service.guided_addition_v2.begin", bundle)!;
  expect(resolved.bindings[0].resolved_values?.map((entry) => entry.value)).toEqual(snapshot.capability.enabled_view_ids);
});

it("resolves capability from real loaded bundle data, including absence and disabled views", async () => {
  const { cp }=await import("node:fs/promises"); const YAML=(await import("yaml")).default;
  const root=await mkdtemp("/tmp/sdd-contract-bundle-");
  try {
    await cp("bundle/v0.2", root, { recursive: true });
    for(const filename of ["core/vocab.yaml", "core/contracts.yaml", "core/authoring.yaml", "core/schema.json"]) {
      const file=path.join(root, filename);
      await writeFile(file, (await readFile(file, "utf8")).replace(/\bDiagram\b/g, "Canvas").replace(/\bdiagram_type\b/g, "canvas_kind").replace(/\bdiagrams\b/g, "canvases").replace(/\bDG\b/g, "CV"));
    }
    const file=path.join(root, "core/views.yaml"); const views=YAML.parse(await readFile(file, "utf8"));
    const disabled=views.views[0].id; views.views[0].projection.named_diagrams.enabled=false; await writeFile(file, YAML.stringify(views));
    const bundle=await loadBundle(path.join(root, "manifest.yaml"));
    const detail=getBundleResolvedContractSubjectDetail("domain.service.guided_addition_v2.begin", bundle)!;
    expect(detail.bindings[0].resolved_values?.map((value) => value.value)).not.toContain(disabled);
    expect(detail.constraints[0].parameters.capability).toMatchObject({ supported: true, declaration_type: "Canvas", type_property: "canvas_kind", membership_property: "canvases" });
    const old=await loadBundle("bundle/v0.1/manifest.yaml");
    const unsupported=getBundleResolvedContractSubjectDetail("domain.service.guided_addition_v2.begin", old)!;
    expect(unsupported.bindings[0].resolved_values).toEqual([]);
    expect(unsupported.constraints[0].parameters.capability).toEqual({ supported: false, enabled_view_ids: [] });
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("validates every real step and completion of diagram creation", async () => {
  const { createNewGuidedDocumentSnapshotV2 } = await import("../src/index.js");
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const snapshot = createNewGuidedDocumentSnapshotV2(bundle, { document_ref: "draft.sdd", path: "draft.sdd" });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  let result = runtime.begin(snapshot, { workflow_version: "2.0" });
  validate("guided_v2_result", result);
  result = runtime.advance(snapshot, result.state, { kind: "choose_entry", entry: "create_diagram" });
  validate("guided_v2_result", result);
  const forged = structuredClone(result);
  if (forged.state.progress.kind === "create_diagram" && forged.state.progress.state) {
    (forged.state.progress.state.progress as {kind: string}).kind = "forged_progress";
    expect(new Ajv2020({ strict: false }).compile(schema("guided_v2_result"))(forged)).toBe(false);
  }
  if (result.kind !== "sdd-guided-addition-step" || result.page.kind !== "ordinary" || !("fields" in result.page.page)) throw new Error("Expected form");
  const property = `node_property:${bundle.contracts.diagram_membership!.type_property}`;
  const view = result.page.page.fields.find((field) => field.field_id === property)!.allowed_values![0];
  result = runtime.advance(snapshot, result.state, { kind: "ordinary", action: { ...result.page.page.submit_action, values: [
    {field_id:"node_id",value_kind:"bare_value",raw_value:"DG-001"},
    {field_id:"name",value_kind:"quoted_string",raw_value:"Draft"},
    {field_id:property,value_kind:"bare_value",raw_value:view}
  ] } });
  validate("guided_v2_result", result);
  if (result.kind === "sdd-guided-addition-step" && result.page.kind === "ordinary" && "choices" in result.page.page) {
    expect(result.page.prefer_choice_prompt).toBe(true);
    const decline = result.page.page.choices.find((choice) => choice.action.kind === "set_node_detail_disclosure" && !choice.action.disclose);
    if (decline) { result = runtime.advance(snapshot, result.state, {kind:"ordinary",action:decline.action}); validate("guided_v2_result", result); }
  }
  expect(result.kind).toBe("sdd-guided-addition-complete");
  if (result.kind === "sdd-guided-addition-complete") { validate("guided_v2_proposal", result.proposal); validate("guided_v2_review", result.review); }
});

it("validates each real existing-edge assignment step, completion and no-change", async () => {
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const text = await readFile("tests/fixtures/guided_named_diagrams.sdd", "utf8");
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", text });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  let result = runtime.begin(snapshot, { workflow_version: "2.0" });
  const step = (action: import("../src/index.js").GuidedAdditionActionV2) => {
    validate("guided_v2_action", action);
    result = runtime.advance(snapshot, result.state, action);
    validate("guided_v2_result", result);
    validate("guided_v2_state", result.state);
    if (result.kind === "sdd-guided-addition-step") validate("guided_v2_page", result.page);
  };
  step({kind:"choose_entry",entry:"assign_existing"});
  step({kind:"choose_target",diagram_id:"DG-012"});
  step({kind:"choose_element_kind",element_kind:"edge"});
  step({kind:"choose_element",element:{kind:"edge",handle:snapshot.edges[1].handle}});
  step({kind:"continue"});
  expect(result.kind).toBe("sdd-guided-addition-complete");
  if (result.kind === "sdd-guided-addition-complete") { validate("guided_v2_proposal", result.proposal); validate("guided_v2_review",result.review); }
  result = runtime.begin(snapshot, {workflow_version:"2.0"});
  step({kind:"choose_entry",entry:"assign_existing"});
  step({kind:"choose_target",diagram_id:"DG-012"});
  step({kind:"choose_element_kind",element_kind:"edge"});
  step({kind:"choose_element",element:{kind:"edge",handle:snapshot.edges[0].handle}});
  step({kind:"continue"});
  expect(result.kind).toBe("sdd-guided-addition-no-change");
});

it("validates named selection and ordinary relationship state from real transitions", async () => {
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const text = await readFile("tests/fixtures/guided_named_diagrams.sdd", "utf8");
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "fixture.sdd", text });
  const runtime = createGuidedAdditionRuntimeV2(bundle);
  const node = snapshot.base.nodes.find((entry) => entry.node_id === "S-001")!;
  let result = runtime.begin(snapshot, {workflow_version:"2.0",anchor:{kind:"existing_node",handle:node.handle,node_id:node.node_id,node_type:node.node_type,name:node.name}});
  const step = (action: import("../src/index.js").GuidedAdditionActionV2) => {
    validate("guided_v2_action", action);
    result = runtime.advance(snapshot,result.state,action);
    validate("guided_v2_result", result);
  };
  step({kind:"ordinary",action:{kind:"choose_relationship_route",direction:"outgoing",selection_order:"relationship_first"}});
  step({kind:"ordinary",action:{kind:"open_diagram_filter",browse_id:"outgoing.relationship_first"}});
  step({kind:"set_selector",browse_id:"outgoing.relationship_first",selector:{kind:"named",diagram_id:"DG-012"}});
  step({kind:"ordinary",action:{kind:"choose_relationship_combination",triple:{from_type:"ScenarioStep",relationship_type:"PRECEDES",to_type:"ScenarioStep"}}});
  step({kind:"set_scope",browse_id:"outgoing.relationship_first",scope:"document"});
  step({kind:"open_selector",browse_id:"outgoing.relationship_first"});
  step({kind:"set_selector",browse_id:"outgoing.relationship_first",selector:{kind:"named",diagram_id:"DG-012"}});
  if (result.kind !== "sdd-guided-addition-step" || result.page.kind !== "choice") throw new Error("Expected endpoints");
  const endpoint = result.page.choices.find((choice) => choice.action.kind === "ordinary" && choice.action.action.kind === "choose_existing_endpoint" && choice.action.action.node.node_id === "S-002");
  if (!endpoint) throw new Error("Missing endpoint");
  step(endpoint.action);
  for (let i = 0; i < 8 && result.kind === "sdd-guided-addition-step" && result.state.progress.kind !== "new_assignment"; i++) {
    if (result.page.kind !== "ordinary" || !("choices" in result.page.page)) throw new Error("Expected ordinary choice");
    const choice = result.page.page.choices.find((entry) => entry.action.kind === "set_relationship_detail_disclosure" && !entry.action.disclose)
      ?? result.page.page.choices.find((entry) => entry.action.kind === "choose_existing_target_organization" && entry.action.organization === "leave_current");
    if (!choice) throw new Error("Missing relationship continuation");
    step({kind:"ordinary",action:choice.action});
  }
  expect(result.state.progress.kind).toBe("new_assignment");
  if (result.state.progress.kind === "new_assignment" && result.state.progress.phase === "reuse") step({kind:"continue"});
  step({kind:"choose_assignment",choice:"suggested"});
  expect(result.kind).toBe("sdd-guided-addition-complete");
});
