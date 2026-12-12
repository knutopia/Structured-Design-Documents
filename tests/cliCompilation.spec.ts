import { readFile } from "node:fs/promises";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadBundle } from "../src/bundle/loadBundle.js";
import type { Bundle } from "../src/bundle/types.js";
import { runCli } from "../src/cli/program.js";
import { compileSource } from "../src/compiler/compileSource.js";
import type { DefaultsConfigV1 } from "../src/config/index.js";
import { parseSource } from "../src/parser/parseSource.js";
import { projectView } from "../src/projector/projectView.js";
import { PreviewArtifactRenderingError, renderPreviewArtifact } from "../src/renderer/previewBackends.js";
import { renderPreviewFromCompilation, renderSourcePreview } from "../src/renderer/previewWorkflow.js";
import { renderSource, renderTextFromCompilation } from "../src/renderer/renderView.js";
import type { Diagnostic } from "../src/types.js";
import { validateGraph } from "../src/validator/validateGraph.js";

vi.mock("../src/parser/parseSource.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/parser/parseSource.js")>();
  return { ...actual, parseSource: vi.fn(actual.parseSource) };
});

vi.mock("../src/compiler/compileSource.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/compiler/compileSource.js")>();
  return { ...actual, compileSource: vi.fn(actual.compileSource) };
});

vi.mock("../src/validator/validateGraph.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/validator/validateGraph.js")>();
  return { ...actual, validateGraph: vi.fn(actual.validateGraph) };
});

vi.mock("../src/projector/projectView.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/projector/projectView.js")>();
  return { ...actual, projectView: vi.fn(actual.projectView) };
});

vi.mock("../src/renderer/previewBackends.js", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/renderer/previewBackends.js")>();
  return { ...actual, renderPreviewArtifact: vi.fn(actual.renderPreviewArtifact) };
});

const compile = vi.mocked(compileSource);
const parse = vi.mocked(parseSource);
const validate = vi.mocked(validateGraph);
const project = vi.mocked(projectView);
const backend = vi.mocked(renderPreviewArtifact);
const actualCompile = compile.getMockImplementation()!;
const actualBackend = backend.getMockImplementation()!;
const inputPath = path.resolve("bundle/v0.2/examples/scenario_separation.sdd");
const manifestPath = path.resolve("bundle/v0.2/manifest.yaml");
const previewOptions = { viewId: "scenario_flow", diagramId: "DG-001", format: "svg" } as const;
const textOptions = { viewId: "scenario_flow", diagramId: "DG-001", format: "dot" } as const;
const outsideError = '\nPlace P-901 "Outside the diagram"\n  COMPOSED_OF C-999 "Missing"\nEND\n';
const draft = '\nDiagram DG-004 "Draft"\n  diagram_type=scenario_flow\nEND\n';
const savedRenderDefaults: DefaultsConfigV1 = {
  version: "1",
  defaults: { validation_profile_id: "permissive", render_detail_id: "detailed", node_decorator_mode_id: "id" }
};
let bundle: Bundle;
let source: string;

beforeAll(async () => {
  [bundle, source] = await Promise.all([loadBundle(manifestPath), readFile(inputPath, "utf8")]);
});

beforeEach(() => {
  vi.clearAllMocks();
  compile.mockReset().mockImplementation(actualCompile);
  backend.mockReset().mockImplementation(actualBackend);
});

function counts(): [number, number, number] {
  return [parse.mock.calls.length, compile.mock.calls.length, validate.mock.calls.length];
}

async function invoke(command: string, args: string[], text = source, defaults?: DefaultsConfigV1) {
  const stderr: string[] = [];
  let stdout = "";
  const files: Array<[string, string | Uint8Array]> = [];
  const result = await runCli(["node", "sdd", command, inputPath, "--bundle", manifestPath, ...args], {
    loadBundle: async () => bundle,
    readSourceInput: async () => ({ path: inputPath, text }),
    defaultsConfig: {
      getGlobalConfigPath: () => "/tmp/sdd-compilation-config.yaml",
      read: async () => defaults,
      set: async file => ({ changed: false, path: file }),
      unset: async file => ({ changed: false, path: file })
    },
    stdout: value => { stdout += value; },
    stderr: value => { stderr.push(value); },
    writeTextFile: async (file, content) => { files.push([file, content]); },
    writeBinaryFile: async (file, content) => { files.push([file, content]); }
  });
  return { ...result, stdout, stderr, files };
}

describe("CLI compilation counts", () => {
  it.each([
    { command: "show", flags: "", format: "svg" },
    { command: "show", flags: "--view scenario_flow", format: "svg" },
    { command: "show", flags: "--format png", format: "png" },
    { command: "render", flags: "--format dot", format: "dot" },
    { command: "render", flags: "--format mermaid", format: "mermaid" }
  ])("$command --diagram DG-001 $flags compiles and validates once", async ({ command, flags, format }) => {
    const args = flags ? flags.split(" ") : [];
    const result = await invoke(command, ["--diagram", "DG-001", "--profile", "simple", "--detail", "compact", ...args]);
    expect(result.exitCode).toBe(0);
    if (format === "svg" || format === "png") {
      expect(result.stdout).toBe("");
      expect(result.files).toHaveLength(1);
      const [file, content] = result.files[0]!;
      expect(file).toBe(inputPath.replace(/\.sdd$/, `.scenario_flow.diagram-DG-001.compact.${format}`));
      if (format === "svg") {
        expect(content).toContain("<title>Add relationship</title>");
        expect(content).not.toContain("pivot node");
      } else {
        expect(content).toBeInstanceOf(Uint8Array);
        expect(Array.from((content as Uint8Array).slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      }
    } else {
      expect(result.files).toEqual([]);
      expect(result.stdout).toMatch(format === "dot" ? /^digraph "Add relationship"/ : /^flowchart /);
      expect(result.stdout).toContain("Choose the relationship");
      expect(result.stdout).not.toContain("Inspect related content");
      expect(result.stdout).toMatch(/[^\n]\n$/);
    }
    expect(counts()).toEqual([1, 1, 1]);
    const graph = compile.mock.results[0]!.value.graph;
    expect(graph).toBeDefined();
    expect(validate.mock.calls[0]![0]).toBe(graph);
    expect(project.mock.calls[0]![0]).toBe(graph);
  });

  it.each([
    { command: "compile", flags: "", calls: [1, 1, 0], exitCode: 0, writes: 0 },
    { command: "validate", flags: "", calls: [1, 1, 1], exitCode: 0, writes: 0 },
    { command: "diagrams", flags: "--json", calls: [1, 1, 0], exitCode: 0, writes: 0 },
    { command: "show", flags: "--view scenario_flow", calls: [1, 1, 1], exitCode: 0, writes: 1 },
    { command: "show", flags: "--view all", calls: [1, 1, 1], exitCode: 0, writes: 1 },
    { command: "show", flags: "--diagram all", calls: [1, 1, 1], exitCode: 0, writes: 3 },
    { command: "show", flags: "--diagram all --view scenario_flow", calls: [1, 1, 1], exitCode: 0, writes: 3 },
    { command: "render", flags: "--view scenario_flow --format dot", calls: [1, 1, 1], exitCode: 0, writes: 0 },
    { command: "show", flags: "--diagram DG-999", calls: [1, 1, 0], exitCode: 1, writes: 0 },
    { command: "show", flags: "--diagram DG-001 --view journey_map", calls: [1, 1, 0], exitCode: 1, writes: 0 },
    { command: "show", flags: "--diagram DG-001 --format bogus", calls: [1, 1, 0], exitCode: 2, writes: 0 },
    { command: "show", flags: "--view all --diagram DG-001", calls: [0, 0, 0], exitCode: 2, writes: 0 }
  ])("preserves the call counts for $command $flags", async ({ command, flags, calls, exitCode, writes }) => {
    const result = await invoke(command, flags ? flags.split(" ") : []);
    expect(result.exitCode).toBe(exitCode);
    expect(result.files).toHaveLength(writes);
    expect(counts()).toEqual(calls);
  });

  it.each([
    { command: "show", options: [] },
    { command: "render", options: ["--format", "dot"] }
  ])("$command compiles fresh text on successive invocations at the same path", async ({ command, options }) => {
    const args = ["--diagram", "DG-001", ...options];
    const first = await invoke(command, args);
    const firstGraph = compile.mock.results[0]!.value.graph;
    expect(first.exitCode).toBe(0);
    expect(counts()).toEqual([1, 1, 1]);
    expect(firstGraph).toBeDefined();
    vi.clearAllMocks();

    const second = await invoke(command, args, source.replace('"Add relationship"', '"Updated diagram title"'));
    expect(second.exitCode).toBe(0);
    expect(counts()).toEqual([1, 1, 1]);
    const secondGraph = compile.mock.results[0]!.value.graph;
    expect(secondGraph).toBeDefined();
    expect(secondGraph).not.toBe(firstGraph);
    expect(project.mock.calls[0]![0]).toBe(secondGraph);
    const firstOutput = command === "show" ? first.files[0]?.[1] : first.stdout;
    const secondOutput = command === "show" ? second.files[0]?.[1] : second.stdout;
    expect(firstOutput).toContain("Add relationship");
    expect(firstOutput).not.toContain("Updated diagram title");
    expect(secondOutput).toContain("Updated diagram title");
    expect(secondOutput).not.toContain("Add relationship");
  });
});

describe("named CLI compatibility", () => {
  it.each([
    { args: [], profile: "permissive", detail: "detailed", decorators: true },
    { args: ["--profile", "simple", "--detail", "compact", "--decorators", "none"], profile: "simple", detail: "compact", decorators: false }
  ])("uses $profile and $detail for named previews", async ({ args, profile, detail, decorators }) => {
    const result = await invoke("show", ["--diagram", "DG-001", ...args], source, savedRenderDefaults);
    expect(result.exitCode).toBe(0);
    expect(validate.mock.calls.map(call => call[2])).toEqual([profile]);
    expect(result.files).toHaveLength(1);
    const [file, svg] = result.files[0]!;
    expect(file).toBe(inputPath.replace(/\.sdd$/, `.scenario_flow.diagram-DG-001.${detail}${decorators ? ".decorators-id" : ""}.svg`));
    expect(svg).toContain(`data-detail-id="${detail}"`);
    const decorator = /<text class="[^"]*text-role-shared_node_decorator[^"]*"[^>]*>\s*<tspan[^>]*>SS-001<\/tspan>/;
    expect(decorator.test(svg as string)).toBe(decorators);
  });

  it.each([
    { args: [], profile: "permissive", detail: "detailed" },
    { args: ["--profile", "simple", "--detail", "compact"], profile: "simple", detail: "compact" }
  ])("uses $profile and $detail for named DOT", async ({ args, profile, detail }) => {
    const result = await invoke("render", ["--diagram", "DG-001", "--format", "dot", ...args], source, savedRenderDefaults);
    expect(result.exitCode).toBe(0);
    expect(validate.mock.calls.map(call => call[2])).toEqual([profile]);
    expect(result.stdout).toContain('digraph "Add relationship"');
    expect(result.stdout.includes('label="add relationship"')).toBe(detail === "detailed");
  });

  it("reaches the legacy preview backend only after full-document validation", async () => {
    backend.mockResolvedValueOnce({ format: "svg", text: "<svg/>" });
    const args = ["--diagram", "DG-001", "--backend", "legacy_graphviz_preview", "--force", "--diagnostics", "json"];
    const valid = await invoke("show", args);
    expect(valid.exitCode).toBe(0);
    expect(backend).toHaveBeenCalledTimes(1);
    expect(backend).toHaveBeenCalledWith(expect.objectContaining({
      backendId: "legacy_graphviz_preview",
      source: expect.objectContaining({ kind: "text", format: "dot" })
    }));
    expect(validate.mock.invocationCallOrder[0]!).toBeLessThan(backend.mock.invocationCallOrder[0]!);
    expect(valid.files.map(([, content]) => content)).toEqual(["<svg/>"]);
    vi.clearAllMocks();

    const invalid = await invoke("show", args, source + outsideError);
    expect(invalid.exitCode).toBe(1);
    expect(counts()).toEqual([1, 1, 1]);
    expect(project).not.toHaveBeenCalled();
    expect(backend).not.toHaveBeenCalled();
    expect(invalid.files).toEqual([]);
    expect(invalid.stdout).toBe("");
    expect(JSON.parse(invalid.stderr.join(""))).toContainEqual(expect.objectContaining({
      code: "validate.referential_integrity",
      severity: "error",
      file: inputPath,
      span: expect.objectContaining({ line: source.split("\n").length + 2, column: 1 })
    }));
  });

  it("validates the full document before producing named text", async () => {
    const result = await invoke("render", ["--diagram", "DG-001", "--format", "dot", "--diagnostics", "json"], source + outsideError);
    expect(result.exitCode).toBe(1);
    expect(counts()).toEqual([1, 1, 1]);
    expect(project).not.toHaveBeenCalled();
    expect(result.files).toEqual([]);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr.join(""))).toContainEqual(expect.objectContaining({
      code: "validate.referential_integrity", file: inputPath,
      span: expect.objectContaining({ line: source.split("\n").length + 2, column: 1 })
    }));
  });

  it.each([
    { failure: "bad selector with a profile error", id: "DG-999", alter: (text: string) => text + outsideError, code: "project.unknown_diagram" },
    { failure: "invalid membership outside the target", id: "DG-001", alter: (text: string) => text.replace("diagrams=DG-003", "diagrams=DG-999"), code: "validate.diagram_unresolved_reference" },
    { failure: "malformed source", id: "DG-999", alter: (text: string) => text + "\n?\n", code: "parse.expected_top_level_block" },
    { failure: "duplicate IDs", id: "DG-999", alter: (text: string) => text + '\nScenarioStep SS-001 "Duplicate"\nEND\n', code: "compile.duplicate_node_id" }
  ])("reports $failure before full validation", async ({ id, alter, code }) => {
    const result = await invoke("show", ["--diagram", id, "--force", "--diagnostics", "json"], alter(source));
    expect(result.exitCode).toBe(1);
    expect(result.files).toEqual([]);
    expect(result.stdout).toBe("");
    expect(counts()).toEqual([1, 1, 0]);
    expect(project).not.toHaveBeenCalled();
    expect(backend).not.toHaveBeenCalled();
    const diagnostics = JSON.parse(result.stderr.join("")) as Diagnostic[];
    expect(diagnostics).toContainEqual(expect.objectContaining({ code, file: inputPath }));
    expect(diagnostics.map(diagnostic => diagnostic.code)).not.toContain("validate.referential_integrity");
    if (code !== "project.unknown_diagram") {
      expect(diagnostics.map(diagnostic => diagnostic.code)).not.toContain("project.unknown_diagram");
    }
  });

  it.each([
    { outcome: "success", id: "DG-001", exitCode: 0, writes: 1 },
    { outcome: "empty draft", id: "DG-004", exitCode: 1, writes: 0, errorCode: "renderer.diagram_no_visible_content" },
    { outcome: "renderer failure", id: "DG-001", exitCode: 1, writes: 0, errorCode: "renderer.test_failure" }
  ])("reports the compile warning once on $outcome in both diagnostic formats", async ({ id, exitCode, writes, errorCode }) => {
    const warning: Diagnostic = {
      stage: "compile", code: "compile.test_warning", severity: "warn", message: "Test compile warning",
      file: inputPath,
      span: { line: 2, column: 1, endLine: 2, endColumn: 1, startOffset: 13, endOffset: 13 }
    };
    compile.mockImplementation((...args) => {
      const result = actualCompile(...args);
      return { ...result, diagnostics: [...result.diagnostics, warning] };
    });
    for (const format of ["pretty", "json"]) {
      if (errorCode === "renderer.test_failure") {
        backend.mockRejectedValueOnce(new PreviewArtifactRenderingError([
          { phase: "backend", code: errorCode, severity: "error", message: "Test renderer failure" }
        ]));
      }
      const result = await invoke("show", ["--diagram", id, "--diagnostics", format], id === "DG-004" ? source + draft : source);
      expect(result.exitCode).toBe(exitCode);
      expect(result.files).toHaveLength(writes);
      expect(result.stderr.join("").match(/compile\.test_warning/g)).toHaveLength(1);
      if (errorCode) {
        expect(result.stderr[0]).toContain(errorCode);
        expect(result.stderr[0]!.indexOf(errorCode)).toBeLessThan(result.stderr[0]!.indexOf(warning.code));
      }
      if (format === "json") {
        expect(JSON.parse(result.stderr[0]!)).toContainEqual(warning);
      } else {
        expect(result.stderr[0]).toContain("Test compile warning");
        expect(result.stderr[0]).toContain(inputPath);
        expect(result.stderr[0]).toContain("Hint: rerun with --diagnostics json");
      }
    }
  });
});

describe("standalone source renderer compilation", () => {
  it("compiles and validates once for SVG preview", async () => {
    const result = await renderSourcePreview({ path: inputPath, text: source }, bundle, previewOptions);
    expect(result.artifact).toMatchObject({ format: "svg", text: expect.stringContaining("<title>Add relationship</title>") });
    expect(counts()).toEqual([1, 1, 1]);
  });

  it("compiles and validates once for DOT", () => {
    const result = renderSource({ path: inputPath, text: source }, bundle, textOptions);
    expect(result.text).toContain('digraph "Add relationship"');
    expect(counts()).toEqual([1, 1, 1]);
  });

  it("rejects unknown detail before compiling SVG preview or DOT", async () => {
    const input = { path: inputPath, text: source };
    const preview = await renderSourcePreview(input, bundle, { ...previewOptions, detailId: "unknown" });
    expect(counts()).toEqual([0, 0, 0]);
    const text = renderSource(input, bundle, { ...textOptions, detailId: "unknown" });
    expect(counts()).toEqual([0, 0, 0]);
    const diagnostic = { code: "render.unknown_detail", file: inputPath };
    expect(preview.diagnostics).toMatchObject([diagnostic]);
    expect(text.diagnostics).toMatchObject([diagnostic]);
  });
});

describe("renderer entry points that accept a compilation", () => {
  it("validates and projects the supplied graph for preview without parsing or compiling", async () => {
    const result = compileSource({ path: inputPath, text: source }, bundle);
    expect(result.graph).toBeDefined();
    vi.clearAllMocks();

    const preview = await renderPreviewFromCompilation({ path: inputPath, bundle, result }, previewOptions);
    expect(preview.artifact).toMatchObject({ format: "svg", text: expect.stringContaining("<title>Add relationship</title>") });
    expect(counts()).toEqual([0, 0, 1]);
    expect(validate.mock.calls[0]![0]).toBe(result.graph);
    expect(project.mock.calls[0]![0]).toBe(result.graph);
  });

  it("validates and projects the supplied graph for DOT without parsing or compiling", () => {
    const result = compileSource({ path: inputPath, text: source }, bundle);
    expect(result.graph).toBeDefined();
    vi.clearAllMocks();

    const rendered = renderTextFromCompilation({ path: inputPath, bundle, result }, textOptions);
    expect(rendered.text).toContain('digraph "Add relationship"');
    expect(counts()).toEqual([0, 0, 1]);
    expect(validate.mock.calls[0]![0]).toBe(result.graph);
    expect(project.mock.calls[0]![0]).toBe(result.graph);
  });
});
