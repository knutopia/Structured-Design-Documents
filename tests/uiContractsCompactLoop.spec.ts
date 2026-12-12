import { beforeAll, describe, expect, it } from "vitest";
import { runUiContractsRendererPipeline } from "../src/renderer/staged/uiContractsPipeline.js";
import { auditUiContractsScene, uiRoutingContext, uiSceneItems } from "../src/renderer/staged/uiContractsAcceptance.js";
import { COMPACT_LOOP_PROOF, prepareCompactLoopProof } from "./uiContractsCompactLoopFixture.js";

import { focusedModel } from "./uiContractsRoutingTestSupport.js";
import { getRendererTheme, registerRendererTheme } from "../src/renderer/staged/theme.js";
import { readablePortPitch, readableRoutingClearance } from "../src/renderer/staged/routingCore/bounds.js";
import { validateFinalRouteSet } from "../src/renderer/staged/routingCore/lifecycle.js";

describe("production UI compact-loop contract", () => {
  let proof: Awaited<ReturnType<typeof prepareCompactLoopProof>>;
  beforeAll(async () => { proof = await prepareCompactLoopProof(); });
  it("reproduces compact geometry through actual owned reflow and retains the working pair", async () => {
    const model = focusedModel(proof.full.model, proof.bundle);
    const outcome = await runUiContractsRendererPipeline(model, { detailId: "compact", nodeDecoratorMode: COMPACT_LOOP_PROOF.decorators });
    expect(outcome.status, JSON.stringify(outcome.status === "failed" ? outcome.violations : outcome.evidence)).toBe("accepted");
    if (outcome.status !== "accepted") return;
    const scene = outcome.revision.positionedScene, loop = scene.edges.find(edge => edge.from.itemId === edge.to.itemId)!;
    expect(loop.route.points).toHaveLength(4);
    expect(loop.from.x - loop.to.x).toBe(23);
    expect(loop.route.points[1]!.y - loop.from.y).toBe(17);
    expect(loop.label!.lines).toEqual(["[ChangeProductLabels]", "{selectedLabels remains", "nonempty}"]);
    expect(scene.edges).toHaveLength(3);
    expect(scene.edges.filter(edge => edge.markers?.end === "arrow")).toHaveLength(3);
    expect(auditUiContractsScene(scene)).toEqual([]);
    const nodes = uiSceneItems(scene.root).filter(node => proof.full.sequence.nodes.some(expected => expected.id === node.id));
    expect(nodes.map(node => [node.width, node.height])).toEqual([[224, 53], [224, 53]]);
    const inventory = scene.root.viewMetadata!.uiContracts!.inventory!;
    const ordinary = inventory.relationships.filter(edge => edge.from !== edge.to);
    expect(ordinary).toHaveLength(2);
    const pair = await runUiContractsRendererPipeline(focusedModel(proof.diagram.model, proof.bundle),
      { detailId: "compact", nodeDecoratorMode: COMPACT_LOOP_PROOF.decorators });
    expect(pair.status).toBe("accepted");
    if (pair.status !== "accepted") return;
    const pairScene = pair.revision.positionedScene;
    expect(pairScene.edges).toHaveLength(2);
    const pairInventory = pairScene.root.viewMetadata!.uiContracts!.inventory!;
    for (const relationship of ordinary) {
      const edge = scene.edges.find(edge => edge.id === relationship.segmentIds[0])!;
      const originalRelation = pairInventory.relationships.find(candidate =>
        candidate.from === relationship.from && candidate.to === relationship.to)!;
      expect(originalRelation).toBeDefined();
      const original = pairScene.edges.find(candidate => candidate.id === originalRelation.segmentIds[0])!;
      expect(edge.route).toEqual(original.route);
      expect(edge.label).toEqual(original.label);
      expect(edge.markers).toEqual(original.markers);
    }
    expect(outcome.evidence.expansions).toBeGreaterThan(0);
  });
  it("rejects a collision-free label-sized loop independently of route validity", async () => {
    const outcome = await runUiContractsRendererPipeline(focusedModel(proof.full.model, proof.bundle), { detailId: "compact", nodeDecoratorMode: COMPACT_LOOP_PROOF.decorators });
    if (outcome.status !== "accepted") throw new Error(JSON.stringify(outcome));
    const scene = structuredClone(outcome.revision.positionedScene), loop = scene.edges.find(edge => edge.from.itemId === edge.to.itemId)!;
    const node = uiSceneItems(scene.root).find(item => item.id === loop.from.itemId)!;
    const binding = scene.uiRoutingBindings!.find(binding => binding.id === loop.id)!;
    for (const [role, offset] of [["source", 180], ["target", 24]] as const) {
      const endpoint = role === "source" ? loop.from : loop.to, port = node.ports.find(port => port.id === endpoint.portId)!;
      endpoint.x = node.x + offset; port.x = offset; port.offset = offset; binding[role].point.x = endpoint.x;
    }
    loop.route.points = [{ x: loop.from.x, y: loop.from.y }, { x: loop.from.x, y: loop.from.y + 17 },
      { x: loop.to.x, y: loop.to.y + 17 }, { x: loop.to.x, y: loop.to.y }];
    binding.fixedRoute = structuredClone(loop.route);
    expect(validateFinalRouteSet(uiRoutingContext(scene))).toEqual([]);
    expect(auditUiContractsScene(scene)).toContainEqual(expect.objectContaining({ code: "renderer.routing.ui_contracts_compact_shape" }));
  });
  it("derives compact pitch/depth from changed shared theme geometry", async () => {
    const theme = structuredClone(getRendererTheme("default"));
    theme.id = "ui-compact-loop-geometry-variation"; theme.paint.arrowSize = 14; theme.paint.edgeStrokeWidth = 4;
    registerRendererTheme(theme);
    const outcome = await runUiContractsRendererPipeline(focusedModel(proof.full.model, proof.bundle), { detailId: "compact", themeId: theme.id, nodeDecoratorMode: COMPACT_LOOP_PROOF.decorators });
    expect(outcome.status, JSON.stringify(outcome.status === "failed" ? outcome.violations : [])).toBe("accepted");
    if (outcome.status !== "accepted") return;
    const loop = outcome.revision.positionedScene.edges.find(edge => edge.from.itemId === edge.to.itemId)!;
    expect(loop.from.x - loop.to.x).toBe(readablePortPitch(14, 4));
    expect(loop.route.points[1]!.y - loop.from.y).toBe(readableRoutingClearance(4));
    expect(loop.from.x - loop.to.x).not.toBe(23);
    expect(auditUiContractsScene(outcome.revision.positionedScene)).toEqual([]);
  });
});
