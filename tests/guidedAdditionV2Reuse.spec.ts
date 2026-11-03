import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAuthoringWorkspace } from "../src/authoring/workspace.js";
import { applyAdditionProposalV2 } from "../src/authoring/additionProposalsV2.js";
import { beforeAll, describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import type { Bundle } from "../src/bundle/types.js";
import { createGuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/snapshot.js";
import { createGuidedAdditionRuntimeV2 } from "../src/authoring/guidedAddition/v2/planner.js";
import type { GuidedAdditionActionV2, GuidedAdditionResultV2, GuidedAdditionRuntimeV2, GuidedDocumentSnapshotV2 } from "../src/authoring/guidedAddition/v2/contracts.js";

let bundle: Bundle;
let snapshot: GuidedDocumentSnapshotV2;
let runtime: GuidedAdditionRuntimeV2;
beforeAll(async () => {
  bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const text = await readFile("tests/fixtures/guided_named_diagrams.sdd", "utf8");
  snapshot = createGuidedDocumentSnapshotV2(bundle, { document_ref: "proof.sdd", path: "proof.sdd", text });
  runtime = createGuidedAdditionRuntimeV2(bundle);
});
function choices(result: GuidedAdditionResultV2) {
  if (result.kind !== "sdd-guided-addition-step") throw new Error(`Expected choices, got ${result.kind}`);
  if (result.page.kind === "choice") return result.page.choices;
  if (!("choices" in result.page.page)) throw new Error("Expected a choice page");
  return result.page.page.choices.map(c => ({ display: c.display, action: { kind: "ordinary" as const, action: c.action } }));
}
function choose(snap: GuidedDocumentSnapshotV2, result: GuidedAdditionResultV2, predicate: (a: GuidedAdditionActionV2) => boolean) {
  const offered = choices(result);
  const choice = offered.find(c => predicate(c.action));
  expect(choice, offered.map(c => c.display).join("\n")).toBeDefined();
  return runtime.advance(snap, result.state, choice!.action);
}
function nodeRef(snap: GuidedDocumentSnapshotV2, id: string) {
  const node = snap.base.nodes.find(n => n.node_id === id)!;
  return { kind: "existing_node" as const, handle: node.handle, node_id: node.node_id, node_type: node.node_type, name: node.name };
}
function buildRelationship(snap: GuidedDocumentSnapshotV2, guard: string) {
  let r = runtime.begin(snap, { workflow_version: "2.0", anchor: nodeRef(snap, "S-001") });
  r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_route" && a.action.direction === "outgoing" && a.action.selection_order === "relationship_first");
  r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_combination" && a.action.triple.relationship_type === "PRECEDES" && a.action.triple.to_type === "ScenarioStep");
  r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "choose_existing_endpoint" && a.action.node.node_id === "S-002");
  r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "set_relationship_detail_disclosure" && a.action.disclose);
  if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "ordinary" || !("fields" in r.page.page)) throw new Error("Expected relationship fields");
  r = runtime.advance(snap, r.state, { kind: "ordinary", action: { ...r.page.page.submit_action, values: [{ field_id: "edge_annotation:guard", value_kind: "quoted_string", raw_value: guard }] } });
  return r;
}
describe("v2 exact relationship reuse", () => {
  it("offers each matching approved occurrence separately and reuses the selected one", () => {
    let r = buildRelationship(snapshot, "approved");
    const offered = choices(r);
    const reuse = offered.filter(c => c.action.kind === "choose_element");
    expect(reuse).toHaveLength(2);
    expect(reuse.map(c => c.display)).toEqual(expect.arrayContaining([expect.stringContaining(`line ${snapshot.edges[0].line}`), expect.stringContaining(`line ${snapshot.edges[2].line}`)]));
    expect(reuse.map(c => c.display).join(" ")).not.toContain(`line ${snapshot.edges[1].line}`);
    const third = reuse.find(c => c.action.kind === "choose_element" && c.action.element.handle === snapshot.edges[2].handle)!;
    r = runtime.advance(snapshot, r.state, third.action);
    r = choose(snapshot, r, a => a.kind === "set_assignments" && a.assignments.some(item => item.element === "existing" && item.diagram_ids.includes("DG-013")));
    r = choose(snapshot, r, a => a.kind === "continue");
    expect(r.kind).toBe("sdd-guided-addition-complete");
    if (r.kind !== "sdd-guided-addition-complete") return;
    expect(r.proposal.intent).toEqual({ kind: "assign_existing", element: { kind: "edge", handle: snapshot.edges[2].handle } });
    expect(r.proposal.assignments).toEqual([{ element: "existing", diagram_ids: ["DG-013"] }]);
    expect(r.review.lines.join(" ")).toContain("Payment recovery (DG-013)");
    expect(r.review.effects[0].added_diagram_ids).toEqual(["DG-013"]);
  });
  it("allows a deliberate duplicate and does not offer reuse for a different guard", () => {
    let r = buildRelationship(snapshot, "approved");
    r = choose(snapshot, r, a => a.kind === "continue");
    r = choose(snapshot, r, a => a.kind === "choose_assignment" && a.choice === "unassigned");
    expect(r.kind).toBe("sdd-guided-addition-complete");
    if (r.kind === "sdd-guided-addition-complete") {
      expect(r.proposal.intent.kind).toBe("ordinary_addition");
      expect(r.proposal.assignments).toEqual([]);
      expect(r.review.lines.join(" ")).toContain("unassigned");
    }
    const different = buildRelationship(snapshot, "not approved");
    expect(choices(different).some(c => c.action.kind === "choose_element")).toBe(false);
    expect(choices(different).some(c => c.action.kind === "choose_assignment")).toBe(true);
  });
});

describe("v2 supporting relationship eligibility", () => {
  it("explains why a valid cross-view relationship cannot be assigned and permits leaving it unassigned", async () => {
    const text = `SDD-TEXT 0.2
Diagram DG-001 "Outcomes"
  diagram_type=outcome_opportunity_map
END
Metric M-001 "Task time"
  diagrams=DG-001
END
ScenarioStep S-001 "Checkout"
END
`;
    const snap = createGuidedDocumentSnapshotV2(bundle, { document_ref: "supporting.sdd", path: "supporting.sdd", text });
    let r = runtime.begin(snap, { workflow_version: "2.0", anchor: nodeRef(snap, "M-001") });
    r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "choose_relationship_route" && a.action.direction === "outgoing" && a.action.selection_order === "relationship_first");
    r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "open_diagram_filter");
    r = choose(snap, r, a => a.kind === "set_selector" && a.selector.kind === "named" && a.selector.diagram_id === "DG-001");
    const relationship = choices(r).find(c => c.action.kind === "ordinary" && c.action.action.kind === "choose_relationship_combination" && c.action.action.triple.relationship_type === "INSTRUMENTED_AT" && c.action.action.triple.to_type === "ScenarioStep");
    expect(relationship).toBeDefined();
    expect(relationship!.display).toContain("cannot be assigned:");
    r = runtime.advance(snap, r.state, relationship!.action);
    r = choose(snap, r, a => a.kind === "set_scope" && a.scope === "document");
    r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "choose_existing_endpoint" && a.action.node.node_id === "S-001");
    r = choose(snap, r, a => a.kind === "ordinary" && a.action.kind === "set_relationship_detail_disclosure" && !a.action.disclose);
    expect(r.kind).toBe("sdd-guided-addition-step");
    if (r.kind !== "sdd-guided-addition-step" || r.page.kind !== "choice") throw new Error("Expected assignment choice");
    expect(r.page.lines.join(" ")).toContain("cannot include this addition");
    expect(r.page.choices.some(c => c.action.kind === "choose_assignment" && c.action.choice === "suggested")).toBe(false);
    r = choose(snap, r, a => a.kind === "choose_assignment" && a.choice === "unassigned");
    expect(r.kind).toBe("sdd-guided-addition-complete");
    if (r.kind !== "sdd-guided-addition-complete" || r.proposal.intent.kind !== "ordinary_addition") throw new Error("Expected ordinary addition");
    expect(r.proposal.assignments).toEqual([]);
    expect(r.review.lines.join(" ")).toContain("Leave relationship unassigned");
    const addition = r.proposal.intent.proposal.addition;
    expect(addition.kind === "relationship" && addition.relationship.triple.relationship_type).toBe("INSTRUMENTED_AT");
    const root = await mkdtemp(path.join(os.tmpdir(), "sdd-supporting-reuse-"));
    try {
      await writeFile(path.join(root, "supporting.sdd"), text);
      const dry = await applyAdditionProposalV2(createAuthoringWorkspace(root), bundle, { proposal: r.proposal });
      expect(dry.kind === "sdd-addition-proposal-result" && dry.status, JSON.stringify(dry.diagnostics)).toBe("applied");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
