import { expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { compileSource, loadBundle } from "../src/index.js";
import { prepareCompiledGraphPreview } from "../src/renderer/previewWorkflow.js";
import { auditUiContractsScene } from "../src/renderer/staged/uiContractsAcceptance.js";
import { runUiContractsRendererPipeline } from "../src/renderer/staged/uiContractsPipeline.js";

it("renders the canonical departure desk with every prepared relationship", async () => {
  const source = "bundle/v0.2/examples/departure_desk.sdd";
  const bundle = await loadBundle("bundle/v0.2/manifest.yaml");
  const compiled = compileSource({ path: source, text: await readFile(source, "utf8") }, bundle);
  expect(compiled.diagnostics.filter(d => d.severity === "error")).toEqual([]);
  const preview = prepareCompiledGraphPreview(source, compiled.graph!, bundle, {
    viewId: "ui_contracts", format: "svg", profileId: "simple",
    detailId: "compact", nodeDecoratorModeId: "type,id"
  });
  expect(preview.diagnostics).toEqual([]);
  const model = preview.prepared!.presentationModel!;
  const outcome = await runUiContractsRendererPipeline(model, {
    detailId: "compact", nodeDecoratorMode: { id: "type,id", showNodeType: true, showNodeId: true }
  });
  expect(outcome.status, JSON.stringify(outcome.status === "failed" ? outcome.violations : [])).toBe("accepted");
  if (outcome.status !== "accepted") return;
  const scene = outcome.revision.positionedScene;
  const actual = scene.root.viewMetadata!.uiContracts!.inventory!.relationships;
  expect(actual.map(edge => edge.id).sort()).toEqual(model.relationships.map(edge => edge.id).sort());
  expect(auditUiContractsScene(scene)).toEqual([]);
});
