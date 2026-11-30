import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { compileSource, loadBundle } from "../src/index.js";
import { prepareCompiledGraphPreview } from "../src/renderer/previewWorkflow.js";

export const COMPACT_LOOP_PROOF = {
  source: "tests/fixtures/render/ui_contracts_compact_loop.sdd",
  manifest: "bundle/v0.2/manifest.yaml",
  scopeId: "scope:P-100",
  diagramId: "DG-002",
  detailId: "compact",
  decorators: { id: "type,id", showNodeType: true, showNodeId: true }
} as const;

export const proofFile = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

async function loadProof() {
  const [bundle, text] = await Promise.all([
    loadBundle(proofFile(COMPACT_LOOP_PROOF.manifest)), readFile(proofFile(COMPACT_LOOP_PROOF.source), "utf8")
  ]);
  const compiled = compileSource({ path: proofFile(COMPACT_LOOP_PROOF.source), text }, bundle);
  if (!compiled.graph || compiled.diagnostics.some(d => d.severity === "error")) throw new Error(JSON.stringify(compiled.diagnostics));
  const graph = compiled.graph;
  const prepare = (diagramId?: string) => {
    const preview = prepareCompiledGraphPreview(COMPACT_LOOP_PROOF.source, graph, bundle, {
      viewId: "ui_contracts", diagramId, format: "svg", profileId: "simple", detailId: COMPACT_LOOP_PROOF.detailId,
      nodeDecoratorModeId: COMPACT_LOOP_PROOF.decorators.id
    });
    const model = preview.prepared?.presentationModel;
    if (!model || preview.diagnostics.some(d => d.severity === "error")) throw new Error(JSON.stringify(preview.diagnostics));
    const scope = model.scopes.find(scope => scope.id === COMPACT_LOOP_PROOF.scopeId);
    if (!scope || scope.sequences.length !== 1) throw new Error("Expected one prepared sequence in the actual proof scope.");
    return { preview, model, scope, sequence: scope.sequences[0] };
  };
  return { bundle, graph, text, full: prepare(), diagram: prepare(COMPACT_LOOP_PROOF.diagramId) };
}
let cachedProof: ReturnType<typeof loadProof> | undefined;
/** Compile once per worker. Prepared data is isolated; retain the read-only graph identity
 * because source-edge indexes and author order live in production WeakMaps. */
export async function prepareCompactLoopProof() {
  const proof = await (cachedProof ??= loadProof());
  return { ...proof, bundle: structuredClone(proof.bundle), full: structuredClone(proof.full), diagram: structuredClone(proof.diagram) };
}
