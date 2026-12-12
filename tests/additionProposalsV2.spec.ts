import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import type { Bundle } from "../src/bundle/types.js";
import { createAuthoringWorkspace } from "../src/authoring/workspace.js";
import { createGuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/snapshot.js";
import { createGuidedOpaqueId } from "../src/authoring/guidedAddition/identifiers.js";
import { applyAdditionProposalV2 } from "../src/authoring/additionProposalsV2.js";
import { undoChangeSet } from "../src/authoring/undo.js";
import { createGuidanceCatalog } from "../src/authoring/guidedAddition/catalog.js";
import { createNewGuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/snapshot.js";
import type { CompletedAdditionProposalV1 } from "../src/authoring/guidedAddition/v1/contracts.js";
import type { CompletedAdditionProposalV2 } from "../src/authoring/guidedAddition/v2/contracts.js";

let bundle: Bundle;
let fixture: string;
beforeAll(async () => { bundle = await loadBundle(path.resolve("bundle/v0.2/manifest.yaml")); fixture = await readFile("tests/fixtures/guided_named_diagrams.sdd", "utf8"); });
async function run(callback: (root: string, text: string) => Promise<void>, text = fixture) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sdd-v2-"));
  try { await writeFile(path.join(root, "test.sdd"), text); await callback(root, text); } finally { await rm(root, { recursive: true, force: true }); }
}
function make(text: string, occurrence = 2, ids = ["DG-012", "DG-014"]): CompletedAdditionProposalV2 {
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", path: "test.sdd", text });
  const partial = { kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: { document_ref: "test.sdd", path: "test.sdd", base_revision: snapshot.base.revision, bundle_fingerprint: snapshot.base.bundle_fingerprint }, intent: { kind: "assign_existing" as const, element: { kind: "edge" as const, handle: snapshot.edges[occurrence].handle } }, assignments: [{ element: "existing" as const, diagram_ids: ids }] };
  return { ...partial, proposal_id: createGuidedOpaqueId("addp", partial) };
}
function wrap(inner: CompletedAdditionProposalV1, kind: "ordinary_addition" | "create_diagram", assignments: CompletedAdditionProposalV2["assignments"] = []): CompletedAdditionProposalV2 {
  const content = { kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: inner.document_context, intent: { kind, proposal: inner }, assignments };
  return { ...content, proposal_id: createGuidedOpaqueId("addp", content) };
}
function standalone(text: string | undefined, id: string, name: string, type = "Diagram"): CompletedAdditionProposalV1 {
  const snapshot = text === undefined
    ? createNewGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", path: "test.sdd" })
    : createGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", path: "test.sdd", text });
  const newRef = { kind: "new_node" as const, local_node_id: "node_1" as const };
  const content: Omit<CompletedAdditionProposalV1, "proposal_id"> = {
    kind: "sdd-addition-proposal", proposal_version: "1.0",
    document_context: { document_ref: "test.sdd", path: "test.sdd", ...(text === undefined ? { document_precondition: "must_not_exist" as const } : {}), base_revision: snapshot.base.revision, bundle_fingerprint: snapshot.base.bundle_fingerprint },
    intent: { addition_kind: "standalone_node" },
    guidance_context: { diagram_filters: [], display_profile_id: createGuidanceCatalog(bundle).default_display_profile_id },
    addition: { kind: "standalone_node", node: { ref: newRef, node_type: type, node_id: id, name, fields: [
      { field_id: "node_id", value_kind: "bare_value", raw_value: id },
      { field_id: "name", value_kind: "quoted_string", raw_value: name },
      ...(type === "Diagram" ? [{ field_id: "node_property:diagram_type", value_kind: "quoted_string" as const, raw_value: "scenario_flow" }] : [])
    ] } },
    node_organization: [{ kind: "add_new_node_top_level", node: newRef, order: { kind: "top_level_last" } }], accepted_material_effects: []
  };
  return { ...content, proposal_id: createGuidedOpaqueId("addp", content) };
}
function relationship(text: string, newEndpoint: boolean): CompletedAdditionProposalV1 {
  const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", path: "test.sdd", text });
  const ref = (id: string) => {
    const node = snapshot.base.nodes.find(n => n.node_id === id)!;
    return { kind: "existing_node" as const, handle: node.handle, node_id: node.node_id, node_type: node.node_type, name: node.name };
  };
  const from = ref(newEndpoint ? "S-003" : "S-001");
  const to = newEndpoint ? { kind: "new_node" as const, local_node_id: "node_1" as const } : ref("S-002");
  const standaloneProposal = standalone(text, "S-004", "New step", "ScenarioStep");
  if (standaloneProposal.addition.kind !== "standalone_node") throw new Error("Expected node");
  const { proposal_id: _id, ...content } = standaloneProposal;
  const revised: Omit<CompletedAdditionProposalV1, "proposal_id"> = {
    ...content,
    intent: { addition_kind: "relationship", direction: "outgoing", selection_order: "relationship_first" },
    addition: { kind: "relationship", relationship: { from, to, triple: { from_type: "ScenarioStep", relationship_type: "PRECEDES", to_type: "ScenarioStep" }, fields: newEndpoint ? [] : [{ field_id: "edge_annotation:guard", value_kind: "quoted_string", raw_value: "approved" }] }, ...(newEndpoint ? { new_node: standaloneProposal.addition.node } : {}) },
    node_organization: newEndpoint ? [{ kind: "add_new_node_top_level", node: to as { kind: "new_node"; local_node_id: "node_1" }, order: { kind: "top_level_last" } }] : [{ kind: "keep_existing_node", node: to as ReturnType<typeof ref> }]
  };
  return { ...revised, proposal_id: createGuidedOpaqueId("addp", revised) };
}
describe("v2 proposal assignments", () => {
  it("creates declarations in absent and existing files, permitting duplicate names but rejecting duplicate IDs", async () => {
    await run(async (root) => {
      await rm(path.join(root, "test.sdd"));
      const workspace = createAuthoringWorkspace(root);
      const proposal = wrap(standalone(undefined, "DG-001", "Same"), "create_diagram");
      const dry = await applyAdditionProposalV2(workspace, bundle, { proposal });
      expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
      if (dry.kind !== "sdd-addition-proposal-result") return;
      const commit = await applyAdditionProposalV2(workspace, bundle, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
      expect(commit.kind === "sdd-addition-proposal-result" && commit.status).toBe("applied");
      const text = await readFile(path.join(root, "test.sdd"), "utf8");
      const second = wrap(standalone(text, "DG-002", "Same"), "create_diagram");
      const dry2 = await applyAdditionProposalV2(workspace, bundle, { proposal: second });
      expect(dry2.kind === "sdd-addition-proposal-result" && dry2.status, JSON.stringify(dry2.diagnostics)).toBe("applied");
      if (dry2.kind !== "sdd-addition-proposal-result") return;
      const commit2 = await applyAdditionProposalV2(workspace, bundle, { proposal: second, mode: "commit", accepted_warning_token: dry2.warning_review?.acceptance_token });
      expect(commit2.kind === "sdd-addition-proposal-result" && commit2.status).toBe("applied");
      const both = await readFile(path.join(root, "test.sdd"), "utf8");
      expect(both).toContain('Diagram DG-001 "Same"'); expect(both).toContain('Diagram DG-002 "Same"');
      const duplicate = wrap(standalone(both, "DG-001", "Other"), "create_diagram");
      const rejected = await applyAdditionProposalV2(workspace, bundle, { proposal: duplicate, mode: "commit" });
      expect(rejected.kind === "sdd-addition-proposal-result" && rejected.status).toBe("rejected");
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(both);
    });
  });
  it("assigns a new node and rejects an incompatible target without leaking a created handle", async () => {
    const text = fixture + '\nDiagram DG-015 "Places"\n  diagram_type=ia_place_map\nEND\n';
    await run(async (root) => {
      const workspace = createAuthoringWorkspace(root);
      const inner = standalone(text, "S-004", "New step", "ScenarioStep");
      const valid = wrap(inner, "ordinary_addition", [{ element: "content", diagram_ids: ["DG-012"] }]);
      const bad = wrap(inner, "ordinary_addition", [{ element: "content", diagram_ids: ["DG-012", "DG-015"] }]);
      const rejected = await applyAdditionProposalV2(workspace, bundle, { proposal: bad, mode: "commit" });
      expect(rejected.kind === "sdd-addition-proposal-result" && rejected.status, JSON.stringify(rejected.diagnostics)).toBe("rejected");
      if (rejected.kind === "sdd-addition-proposal-result") expect(rejected.created_targets).toEqual([]);
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
      const dry = await applyAdditionProposalV2(workspace, bundle, { proposal: valid });
      expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
      if (dry.kind !== "sdd-addition-proposal-result") return;
      const commit = await applyAdditionProposalV2(workspace, bundle, { proposal: valid, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
      expect(commit.kind === "sdd-addition-proposal-result" && commit.status).toBe("applied");
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toContain('ScenarioStep S-004 "New step"\n  diagrams="DG-012"');
    }, text);
  });
  it("assigns a new edge and independently assigns its new endpoint", async () => run(async (root, text) => {
    const proposal = wrap(relationship(text, true), "ordinary_addition", [
      { element: "content", diagram_ids: ["DG-012"] },
      { element: "new_node", diagram_ids: ["DG-013"] }
    ]);
    const workspace = createAuthoringWorkspace(root);
    const dry = await applyAdditionProposalV2(workspace, bundle, { proposal });
    expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
    if (dry.kind !== "sdd-addition-proposal-result") return;
    const result = await applyAdditionProposalV2(workspace, bundle, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
    expect(result.kind === "sdd-addition-proposal-result" && result.status, JSON.stringify(result.diagnostics)).toBe("applied");
    const written = await readFile(path.join(root, "test.sdd"), "utf8");
    expect(written).toContain('PRECEDES S-004 "New step" diagrams="DG-012"');
    expect(written).toContain('ScenarioStep S-004 "New step"\n  diagrams="DG-013"');
    expect(written).not.toContain('ScenarioStep S-003 "Standalone help"\n  diagrams=');
  }));
  it("binds warning acceptance to the outer targets and rejects tampered tokens atomically", async () => run(async (root, text) => {
    const workspace = createAuthoringWorkspace(root);
    const inner = relationship(text, false);
    const first = wrap(inner, "ordinary_addition", [{ element: "content", diagram_ids: ["DG-012"] }]);
    const second = wrap(inner, "ordinary_addition", [{ element: "content", diagram_ids: ["DG-013"] }]);
    const dry = await applyAdditionProposalV2(workspace, bundle, { proposal: first });
    expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
    if (dry.kind !== "sdd-addition-proposal-result") return;
    expect(dry.warning_review).toBeDefined();
    const rejected = await applyAdditionProposalV2(workspace, bundle, { proposal: second, mode: "commit", accepted_warning_token: dry.warning_review!.acceptance_token });
    expect(rejected.kind === "sdd-addition-proposal-result" && rejected.status).toBe("rejected");
    if (rejected.kind === "sdd-addition-proposal-result") expect(rejected.created_targets).toEqual([]);
    expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
  }, fixture.replace("  PRECEDES S-002 {approved}\n", "")));
  it("writes the renamed membership property and delimiter from a real loaded bundle", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sdd-custom-bundle-"));
    try {
      await cp("bundle/v0.2", dir, { recursive: true });
      for (const filename of ["core/vocab.yaml", "core/contracts.yaml", "core/authoring.yaml", "core/schema.json"]) {
        const target = path.join(dir, filename);
        const content = (await readFile(target, "utf8")).replace(/\bDiagram\b/g, "Canvas").replace(/\bdiagram_type\b/g, "canvas_kind").replace(/\bdiagrams\b/g, "canvases").replace(/\bDG\b/g, "CV");
        await writeFile(target, content);
      }
      const contractsPath = path.join(dir, "core/contracts.yaml");
      const contracts = YAML.parse(await readFile(contractsPath, "utf8"));
      contracts.diagram_membership.references.delimiter = ";";
      await writeFile(contractsPath, YAML.stringify(contracts));
      const custom = await loadBundle(path.join(dir, "manifest.yaml"));
      const text = `SDD-TEXT 0.2\nCanvas CV-001 "Same"\n  canvas_kind=scenario_flow\nEND\nCanvas CV-002 "Same"\n  canvas_kind=scenario_flow\nEND\nScenarioStep S-001 "Step"\n  canvases=CV-001\nEND\n`;
      await run(async (root) => {
        const snap = createGuidedDocumentSnapshotV2(custom, { document_ref: "test.sdd", path: "test.sdd", text });
        const node = snap.base.nodes.find(n => n.node_id === "S-001")!;
        const content = { kind: "sdd-addition-proposal" as const, proposal_version: "2.0" as const, document_context: { document_ref: "test.sdd", path: "test.sdd", base_revision: snap.base.revision, bundle_fingerprint: snap.base.bundle_fingerprint }, intent: { kind: "assign_existing" as const, element: { kind: "node" as const, handle: node.handle, node_id: node.node_id } }, assignments: [{ element: "existing" as const, diagram_ids: ["CV-002"] }] };
        const proposal = { ...content, proposal_id: createGuidedOpaqueId("addp", content) };
        const workspace = createAuthoringWorkspace(root);
        const dry = await applyAdditionProposalV2(workspace, custom, { proposal });
        expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
        if (dry.kind !== "sdd-addition-proposal-result") return;
        const result = await applyAdditionProposalV2(workspace, custom, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
        expect(result.kind === "sdd-addition-proposal-result" && result.status).toBe("applied");
        expect(await readFile(path.join(root, "test.sdd"), "utf8")).toContain('canvases="CV-001;CV-002"');
      }, text);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it("adds membership to an existing structural edge without moving either node", async () => {
    const text = `SDD-TEXT 0.2\nDiagram DG-001 "Places"\n  diagram_type=ia_place_map\nEND\nArea A-001 "Area"\n  CONTAINS P-001\nEND\nPlace P-001 "Place"\nEND\n`;
    await run(async (root) => {
      const proposal = make(text, 0, ["DG-001"]);
      const workspace = createAuthoringWorkspace(root);
      const dry = await applyAdditionProposalV2(workspace, bundle, { proposal });
      expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
      if (dry.kind !== "sdd-addition-proposal-result") return;
      const result = await applyAdditionProposalV2(workspace, bundle, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
      expect(result.kind === "sdd-addition-proposal-result" && result.status, JSON.stringify(result.diagnostics)).toBe("applied");
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text.replace("CONTAINS P-001", 'CONTAINS P-001 diagrams="DG-001"'));
    }, text);
  });
  it("assigns only the selected identical occurrence, retains memberships, and undoes atomically", async () => run(async (root, text) => {
    const workspace = createAuthoringWorkspace(root); const proposal = make(text, 0, ["DG-013", "DG-014"]);
    const dry = await applyAdditionProposalV2(workspace, bundle, { proposal });
    expect(dry.kind).toBe("sdd-addition-proposal-result");
    if (dry.kind !== "sdd-addition-proposal-result") return;
    expect(dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
    const committed = await applyAdditionProposalV2(workspace, bundle, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
    expect(committed.kind).toBe("sdd-addition-proposal-result");
    if (committed.kind !== "sdd-addition-proposal-result") return;
    expect(committed.status).toBe("applied");
    const result = await readFile(path.join(root, "test.sdd"), "utf8");
    expect(result).toContain('PRECEDES S-002 {approved} diagrams="DG-012,DG-013,DG-014"');
    expect(result).toContain("PRECEDES S-002 {retry} diagrams=DG-013");
    expect(result).toContain("PRECEDES S-002 {approved}\n");
    const undone = await undoChangeSet(workspace, bundle, { change_set_id: committed.change_set.change_set_id, mode: "commit" });
    expect(undone.status).toBe("applied"); expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
  }));
  it("writes the selected identical occurrence when compiled and source edge order differ", async () => {
    const text = `SDD-TEXT 0.2\nDiagram DG-001 "Flow"\n  diagram_type=scenario_flow\nEND\nDiagram DG-002 "Other"\n  diagram_type=scenario_flow\nEND\nScenarioStep S-009 "First source"\n  PRECEDES S-002 {same} diagrams=DG-001\n  PRECEDES S-002 {same}\nEND\nScenarioStep S-001 "Second source"\n  PRECEDES S-002 {other} diagrams=DG-001\nEND\nScenarioStep S-002 "Target"\nEND\n`;
    await run(async root => {
      const workspace = createAuthoringWorkspace(root);
      const proposal = make(text, 1, ["DG-002"]);
      const dry = await applyAdditionProposalV2(workspace, bundle, { proposal });
      expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
      if (dry.kind !== "sdd-addition-proposal-result") return;
      const saved = await applyAdditionProposalV2(workspace, bundle, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
      expect(saved.kind === "sdd-addition-proposal-result" && saved.status, JSON.stringify(saved.diagnostics)).toBe("applied");
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text.replace('  PRECEDES S-002 {same}\n', '  PRECEDES S-002 {same} diagrams="DG-002"\n'));
    }, text);
  });
  it("returns no change without rewriting source", async () => run(async (root, text) => {
    const result = await applyAdditionProposalV2(createAuthoringWorkspace(root), bundle, { proposal: make(text, 0, ["DG-012"]), mode: "commit" });
    expect(result.kind).toBe("sdd-addition-proposal-no-change"); expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
  }));
  it("preserves noncanonical satisfied membership without touching the journal", async () => {
    const text = fixture.replace("diagrams=DG-012\n  PRECEDES", 'diagrams="DG-013, DG-012"\n  PRECEDES');
    await run(async (root) => {
      let ids = 0, records = 0;
      const journal = { createChangeSetId: () => { ids++; return "chg_test"; }, recordChangeSet: async () => { records++; throw new Error("unexpected record"); }, getChangeSetRecord: async () => undefined };
      const result = await applyAdditionProposalV2(createAuthoringWorkspace(root), bundle, { proposal: make(text, 0, ["DG-012"]), mode: "commit" }, journal);
      expect(result.kind).toBe("sdd-addition-proposal-no-change");
      expect(ids).toBe(0); expect(records).toBe(0);
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
    }, text);
  });
  it("rejects a no-op when unrelated named metadata is invalid", async () => {
    const text = fixture.replace("diagram_type=scenario_flow", "diagram_type=invalid_view");
    await run(async (root) => {
      const result = await applyAdditionProposalV2(createAuthoringWorkspace(root), bundle, { proposal: make(text, 1, ["DG-013"]), mode: "commit" });
      expect(result.kind === "sdd-addition-proposal-result" && result.status).toBe("rejected");
      expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
    }, text);
  });
  it("assigns an existing node additively and rejects an unknown target", async () => run(async (root, text) => {
    const snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", path: "test.sdd", text });
    const node = snapshot.base.nodes.find(n => n.node_id === "S-001")!;
    const base = make(text);
    const partial = { ...base, intent: { kind: "assign_existing" as const, element: { kind: "node" as const, handle: node.handle, node_id: node.node_id } }, assignments: [{ element: "existing" as const, diagram_ids: ["DG-012"] }] };
    const { proposal_id: _old, ...content } = partial;
    const proposal = { ...content, proposal_id: createGuidedOpaqueId("addp", content) };
    const workspace = createAuthoringWorkspace(root);
    const dry = await applyAdditionProposalV2(workspace, bundle, { proposal });
    expect(dry.kind === "sdd-addition-proposal-result" && dry.status).toBe("applied");
    if (dry.kind !== "sdd-addition-proposal-result") return;
    const commit = await applyAdditionProposalV2(workspace, bundle, { proposal, mode: "commit", accepted_warning_token: dry.warning_review?.acceptance_token });
    expect(commit.kind === "sdd-addition-proposal-result" && commit.status).toBe("applied");
    expect(await readFile(path.join(root, "test.sdd"), "utf8")).toContain('diagrams="DG-012,DG-013"');
    const invalid = make(text, 0, ["DG-012", "DG-999"]);
    await writeFile(path.join(root, "test.sdd"), text);
    const rejected = await applyAdditionProposalV2(workspace, bundle, { proposal: invalid, mode: "commit" });
    expect(rejected.kind === "sdd-addition-proposal-result" && rejected.status).toBe("rejected");
    expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
  }));
  it("rejects forged shapes and raw membership fields even when their identities are recomputed", async () => run(async (root, text) => {
    const workspace = createAuthoringWorkspace(root);
    const resign = (proposal: CompletedAdditionProposalV2) => {
      const { proposal_id: _id, ...content } = proposal;
      return { ...content, proposal_id: createGuidedOpaqueId("addp", content) };
    };
    const extraRef = make(text);
    if (extraRef.intent.kind !== "assign_existing") throw new Error("Expected existing assignment");
    Object.assign(extraRef.intent.element, { node_id: "S-001" });
    const badElement = await applyAdditionProposalV2(workspace, bundle, { proposal: resign(extraRef), mode: "commit" });
    expect(badElement.kind === "sdd-addition-proposal-result" && badElement.status).toBe("rejected");
    const wrongAssignment = make(text);
    wrongAssignment.assignments = [{ element: "new_node", diagram_ids: ["DG-012"] }];
    const badAssignment = await applyAdditionProposalV2(workspace, bundle, { proposal: resign(wrongAssignment), mode: "commit" });
    expect(badAssignment.kind === "sdd-addition-proposal-result" && badAssignment.status).toBe("rejected");
    const inner = standalone(text, "S-004", "New step", "ScenarioStep");
    if (inner.addition.kind !== "standalone_node") throw new Error("Expected node");
    inner.addition.node.fields.push({ field_id: "node_property:diagrams", value_kind: "quoted_string", raw_value: "DG-012" });
    const { proposal_id: _old, ...innerContent } = inner;
    inner.proposal_id = createGuidedOpaqueId("addp", innerContent);
    const raw = wrap(inner, "ordinary_addition", [{ element: "content", diagram_ids: ["DG-013"] }]);
    const badRaw = await applyAdditionProposalV2(workspace, bundle, { proposal: raw, mode: "commit" });
    expect(badRaw.kind === "sdd-addition-proposal-result" && badRaw.status).toBe("rejected");
    const edgeInner = relationship(text, true);
    if (edgeInner.addition.kind !== "relationship") throw new Error("Expected relationship");
    edgeInner.addition.relationship.fields.push({ field_id: "edge_property:diagrams", value_kind: "quoted_string", raw_value: "DG-012" });
    const { proposal_id: _edgeId, ...edgeContent } = edgeInner;
    edgeInner.proposal_id = createGuidedOpaqueId("addp", edgeContent);
    const badEdge = await applyAdditionProposalV2(workspace, bundle, { proposal: wrap(edgeInner, "ordinary_addition"), mode: "commit" });
    expect(badEdge.kind === "sdd-addition-proposal-result" && badEdge.status).toBe("rejected");
    const staleInner = standalone(text, "S-004", "New step", "ScenarioStep");
    staleInner.document_context.path = "other.sdd";
    const differentContext = await applyAdditionProposalV2(workspace, bundle, { proposal: resign({ ...wrap(staleInner, "ordinary_addition"), document_context: raw.document_context }), mode: "commit" });
    expect(differentContext.kind === "sdd-addition-proposal-result" && differentContext.status).toBe("rejected");
    expect(await readFile(path.join(root, "test.sdd"), "utf8")).toBe(text);
  }));
  it("rejects altered identity, forged handle, and stale source", async () => run(async (root, text) => {
    const workspace = createAuthoringWorkspace(root); const proposal = make(text);
    const bad = await applyAdditionProposalV2(workspace, bundle, { proposal: { ...proposal, assignments: [{ element: "existing", diagram_ids: ["DG-013"] }] } });
    expect(bad.kind === "sdd-addition-proposal-result" && bad.status).toBe("rejected");
    const forged = make(text); if (forged.intent.kind !== "assign_existing") throw new Error(); forged.intent.element.handle = "forged"; const { proposal_id: _, ...content } = forged; forged.proposal_id = createGuidedOpaqueId("addp", content);
    const badRef = await applyAdditionProposalV2(workspace, bundle, { proposal: forged }); expect(badRef.kind === "sdd-addition-proposal-result" && badRef.status).toBe("rejected");
    const changedBundle = structuredClone(bundle);
    changedBundle.manifest.tool_defaults.validation_profile_id = "strict";
    const staleBundle = await applyAdditionProposalV2(workspace, changedBundle, { proposal });
    expect(staleBundle.kind === "sdd-addition-proposal-result" && staleBundle.status).toBe("rejected");
    await writeFile(path.join(root, "test.sdd"), text + "\n"); const stale = await applyAdditionProposalV2(workspace, bundle, { proposal }); expect(stale.kind === "sdd-addition-proposal-result" && stale.status).toBe("rejected");
  }));
});


it("does not attribute an unrelated existing duplicate warning to the new relationship", async () => run(async (root, text) => {
  const original = relationship(text, false);
  if (original.addition.kind !== "relationship") throw new Error("Expected relationship");
  const target = createGuidedDocumentSnapshotV2(bundle, { document_ref: "test.sdd", text }).base.nodes.find(node => node.node_id === "S-003")!;
  const ref = { kind: "existing_node" as const, handle: target.handle, node_id: target.node_id, node_type: target.node_type, name: target.name };
  const { proposal_id: _id, ...body } = original;
  const changed = { ...body, addition: { kind: "relationship" as const, relationship: { ...original.addition.relationship, to: ref, fields: [] } }, node_organization: [{ kind: "keep_existing_node" as const, node: ref }] };
  const proposal = wrap({ ...changed, proposal_id: createGuidedOpaqueId("addp", changed) }, "ordinary_addition");
  const result = await applyAdditionProposalV2(createAuthoringWorkspace(root), bundle, { proposal });
  if (result.kind !== "sdd-addition-proposal-result") throw new Error("Expected candidate");
  expect(result.status).toBe("applied");
  expect(result.warning_review?.lines).toContain("Duplicate edge detected for 'S-001 PRECEDES S-002'");
  expect(result.warning_review?.lines.join(" ")).not.toContain("already has this exact PRECEDES relationship to S-003");
}));
