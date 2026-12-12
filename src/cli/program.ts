import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  Command,
  CommanderError,
  type ErrorOptions,
  type Option
} from "commander";
import { applyAdditionProposalV1 } from "../authoring/additionProposalsV1.js";
import { applyAdditionProposalV2 } from "../authoring/additionProposalsV2.js";
import { createGuidedAdditionRuntimeV2 } from "../authoring/guidedAddition/v2/planner.js";
import { createGuidedDocumentSnapshotV2, createNewGuidedDocumentSnapshotV2 } from "../authoring/guidedAddition/v2/snapshot.js";
import { createGuidedAdditionRuntimeV1 } from "../authoring/guidedAddition/v1/planner.js";
import {
  createGuidedDocumentSnapshot,
  createNewGuidedDocumentSnapshot
} from "../authoring/guidedAddition/snapshot.js";
import { createAuthoringWorkspace, findAuthoringRepoRoot } from "../authoring/workspace.js";
import { computeDocumentRevision } from "../authoring/revisions.js";
import { computeBundleFingerprint } from "../bundle/fingerprint.js";
import { loadBundle } from "../bundle/loadBundle.js";
import type { Bundle, ViewSpec } from "../bundle/types.js";
import { compileSource } from "../compiler/compileSource.js";
import { listDiagrams, resolveDiagramSelection, resolveDocumentDiagrams } from "../diagrams/resolveDiagrams.js";
import type { CompiledGraph, CompileResult } from "../compiler/types.js";
import { formatJsonDiagnostics } from "../diagnostics/formatJson.js";
import { formatPrettyDiagnostics } from "../diagnostics/formatPretty.js";
import { hasErrors } from "../diagnostics/types.js";
import {
  getPreviewBackend,
  renderPreviewArtifact,
  type PreviewArtifactResult,
  type RenderPreviewArtifactRequest
} from "../renderer/previewBackends.js";
import {
  prepareCompiledGraphPreview,
  renderPreparedCompiledGraphPreview,
  renderPreviewFromCompilation,
  renderSourcePreview,
  type CompiledPreviewRenderOptions,
  type PreparedCompiledGraphPreview,
  type SourcePreviewRenderResult
} from "../renderer/previewWorkflow.js";
import { renderSource, renderTextFromCompilation, type RenderCompilation } from "../renderer/renderView.js";
import {
  getKnownRenderableViewIds,
  getPreviewArtifactCapabilities,
  getPreviewArtifactCapability,
  getSupportedPreviewFormats,
  getSupportedPreviewBackendIds,
  getSupportedTextFormats,
  getTextArtifactCapability,
  getViewRenderCapability,
  type PreviewFormat,
  type PreviewRendererBackendId,
  type TextRenderFormat,
  type ViewRenderCapability
} from "../renderer/viewRenderers.js";
import {
  buildExplicitBatchPreviewOutputPath,
  buildShowPreviewOutputPath
} from "../previewArtifactPaths.js";
import { isBatchApplicable } from "../renderer/prepareProjectionForRender.js";
import type { Diagnostic, RenderOptions, RenderResult, SourceInput } from "../types.js";
import { validateGraph } from "../validator/validateGraph.js";
import type { ValidationReport } from "../validator/types.js";
import {
  createDefaultsConfigRuntime,
  validateResolvedDefault,
  type DefaultsConfigSource,
  type DefaultsConfigRuntime,
  type DefaultsConfigSetting,
  type LoadedDefaultsSources
} from "../config/index.js";
import {
  createReadlineGuidedPrompt,
  runGuidedAdditionCommand,
  type GuidedAdditionCliDeps
} from "./guidedAddition.js";
import { resolveLauncherCwd, resolveLauncherPath } from "./launcherCwd.js";
import {
  resolveCliRenderSettings,
  resolveCliShowSettings,
  resolveCliValidationProfile
} from "./profileResolution.js";
import {
  BUNDLE_OPTION_DESCRIPTION,
  DEFAULT_BUNDLE_VERSION,
  loadBundleVersion,
  loadSelectedBundle
} from "./bundleResolution.js";

const commanderUnknownOption = (Command.prototype as unknown as {
  unknownOption(flag: string): never;
}).unknownOption;

class SddCommand extends Command {
  private parsedUnknown: string[] = [];

  override createCommand(name?: string): Command {
    return new SddCommand(name);
  }

  override parseOptions(argv: string[]): { operands: string[]; unknown: string[] } {
    const parsed = super.parseOptions(argv);
    this.parsedUnknown = parsed.unknown;
    return parsed;
  }

  override error(message: string, errorOptions?: ErrorOptions): never {
    const commandPath: string[] = [];
    let command: Command | null = this;
    while (command !== null) {
      commandPath.unshift(command.name());
      command = command.parent;
    }

    this.showHelpAfterError(`Run '${commandPath.join(" ")} --help' for usage.`);
    return super.error(message, errorOptions);
  }

  private exactLongOptionSuggestion(flag: string): string | undefined {
    if (flag.length <= 2 || !flag.startsWith("-") || flag.startsWith("--")) {
      return undefined;
    }

    const candidate = `-${flag}`;
    const matches = new Set<string>();
    let command: Command | null = this;
    while (command !== null) {
      for (const option of command.createHelp().visibleOptions(command)) {
        if (option.long === candidate) {
          matches.add(option.long);
        }
      }
      command = command.parent;
    }

    return matches.size === 1 ? candidate : undefined;
  }

  private unambiguousUnknownOptionSuggestions(): Array<{ flag: string; suggestion: string }> | undefined {
    const optionTokens = this.parsedUnknown.filter((token) => token.length > 1 && token.startsWith("-"));
    if (optionTokens.length === 0 || new Set(optionTokens).size !== optionTokens.length) {
      return undefined;
    }

    const suggestions: Array<{ flag: string; suggestion: string }> = [];
    for (const flag of optionTokens) {
      const suggestion = this.exactLongOptionSuggestion(flag);
      if (suggestion === undefined) {
        return undefined;
      }
      suggestions.push({ flag, suggestion });
    }

    return suggestions;
  }

  missingMandatoryOptionValue(option: Option): never {
    const suggestions = this.unambiguousUnknownOptionSuggestions();
    if (
      option.long !== undefined
      && suggestions?.some(({ suggestion }) => suggestion === option.long)
    ) {
      return this.unknownOption(suggestions[0]!.flag);
    }

    return this.error(
      `error: required option '${option.flags}' not specified`,
      { code: "commander.missingMandatoryOptionValue" }
    );
  }

  unknownOption(flag: string): never {
    const suggestions = this.unambiguousUnknownOptionSuggestions();
    if (suggestions?.some(({ flag: unknownFlag }) => unknownFlag === flag)) {
      if (suggestions.length === 1) {
        const [{ suggestion }] = suggestions;
        return this.error(
          `error: unknown option '${flag}'. Did you mean '${suggestion}'?`,
          { code: "commander.unknownOption" }
        );
      }

      return this.error(
        [
          "errors:",
          ...suggestions.map(({ flag: unknownFlag, suggestion }) => (
            `  unknown option '${unknownFlag}'. Did you mean '${suggestion}'?`
          ))
        ].join("\n"),
        { code: "commander.unknownOption" }
      );
    }

    return commanderUnknownOption.call(this, flag);
  }
}

const jsonDiagnosticsHint = "Hint: rerun with --diagnostics json for machine-readable diagnostics.";

type DiagnosticsFormat = "pretty" | "json";

export interface CliDeps extends GuidedAdditionCliDeps {
  defaultsConfig: DefaultsConfigRuntime;
  compileSource: (input: SourceInput, bundle: Bundle) => CompileResult;
  validateGraph: (graph: NonNullable<CompileResult["graph"]>, bundle: Bundle, profileId: string) => ValidationReport;
  renderSource: (input: SourceInput, bundle: Bundle, options: RenderOptions) => RenderResult;
  renderTextFromCompilation: typeof renderTextFromCompilation;
  renderSourcePreview: (input: SourceInput, bundle: Bundle, options: {
    viewId: string;
    diagramId?: string;
    format: PreviewFormat;
    profileId: string;
    detailId: string;
    nodeDecoratorModeId?: string;
    backendId?: PreviewRendererBackendId;
    force?: boolean;
  }) => Promise<SourcePreviewRenderResult>;
  renderPreviewFromCompilation: typeof renderPreviewFromCompilation;
  prepareCompiledGraphPreview: (
    sourcePath: string,
    graph: CompiledGraph,
    bundle: Bundle,
    options: CompiledPreviewRenderOptions
  ) => PreparedCompiledGraphPreview;
  renderPreparedCompiledGraphPreview: (
    sourcePath: string,
    graph: CompiledGraph,
    bundle: Bundle,
    prepared: PreparedCompiledGraphPreview
  ) => Promise<SourcePreviewRenderResult>;
  writeTextFile: (outputPath: string, content: string) => Promise<void>;
  writeBinaryFile: (outputPath: string, content: Uint8Array) => Promise<void>;
  renderPreviewArtifact: (request: RenderPreviewArtifactRequest) => Promise<PreviewArtifactResult>;
  stdout: (content: string) => void;
  stderr: (content: string) => void;
}

export interface RunCliResult {
  exitCode: number;
}

interface OutputValidationResult {
  valid: boolean;
  message?: string;
}

function appendLine(content: string): string {
  return content.endsWith("\n") ? content : `${content}\n`;
}

async function defaultReadSourceInput(filePath: string): Promise<SourceInput> {
  const resolvedPath = resolveLauncherPath(filePath);
  return {
    path: resolvedPath,
    text: await readFile(resolvedPath, "utf8")
  };
}

async function defaultWriteTextFile(outputPath: string, content: string): Promise<void> {
  await writeFile(resolveLauncherPath(outputPath), content, "utf8");
}

async function defaultWriteBinaryFile(outputPath: string, content: Uint8Array): Promise<void> {
  await writeFile(resolveLauncherPath(outputPath), content);
}

function createDefaultDeps(): CliDeps {
  return {
    cwd: () => resolveLauncherCwd(),
    loadBundle,
    readSourceInput: defaultReadSourceInput,
    findAuthoringRepoRoot,
    createAuthoringWorkspace,
    createGuidedDocumentSnapshot,
    createNewGuidedDocumentSnapshot,
    createGuidedAdditionRuntimeV1,
    applyAdditionProposalV1,
    applyAdditionProposalV2,
    createGuidedAdditionRuntimeV2,
    createGuidedDocumentSnapshotV2,
    createNewGuidedDocumentSnapshotV2,
    createGuidedPrompt: createReadlineGuidedPrompt,
    defaultsConfig: createDefaultsConfigRuntime(),
    compileSource,
    validateGraph,
    renderSource,
    renderTextFromCompilation,
    renderSourcePreview,
    renderPreviewFromCompilation,
    prepareCompiledGraphPreview,
    renderPreparedCompiledGraphPreview,
    writeTextFile: defaultWriteTextFile,
    writeBinaryFile: defaultWriteBinaryFile,
    renderPreviewArtifact,
    stdout: (content) => {
      process.stdout.write(content);
    },
    stderr: (content) => {
      process.stderr.write(content);
    }
  };
}

function withDefaults(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    ...createDefaultDeps(),
    ...overrides,
    ...((overrides.createGuidedAdditionRuntimeV1 || overrides.applyAdditionProposalV1) && !overrides.createGuidedAdditionRuntimeV2 && !overrides.applyAdditionProposalV2 ? { createGuidedAdditionRuntimeV2: undefined } : {})
  };
}

function normalizeDiagnosticsFormat(value: string): DiagnosticsFormat {
  return value === "json" ? "json" : "pretty";
}

function formatValidationSummary(graph: NonNullable<CompileResult["graph"]>): string {
  const nodeCount = graph.nodes.length;
  const edgeCount = graph.edges.length;
  return `Validated ${nodeCount} node${nodeCount === 1 ? "" : "s"} and ${edgeCount} edge${
    edgeCount === 1 ? "" : "s"
  }.`;
}

function writeDiagnostics(io: Pick<CliDeps, "stderr">, diagnostics: Diagnostic[], format: DiagnosticsFormat): void {
  if (diagnostics.length === 0) {
    return;
  }

  const content = format === "json"
    ? formatJsonDiagnostics(diagnostics)
    : `${formatPrettyDiagnostics(diagnostics)}\n\n${jsonDiagnosticsHint}`;
  io.stderr(appendLine(content));
}

function writeNotes(io: Pick<CliDeps, "stderr">, notes: string[]): void {
  for (const note of notes) {
    io.stderr(appendLine(note));
  }
}

async function writeTextOutput(
  deps: Pick<CliDeps, "stdout" | "stderr" | "writeTextFile">,
  outputPath: string | undefined,
  content: string
): Promise<void> {
  if (!outputPath) {
    deps.stdout(appendLine(content));
    return;
  }

  const resolvedPath = resolveLauncherPath(outputPath);
  await deps.writeTextFile(resolvedPath, content);
  deps.stderr(appendLine(`Wrote ${resolvedPath}`));
}

function announceFileWrite(io: Pick<CliDeps, "stderr">, outputPath: string): void {
  io.stderr(appendLine(`Wrote ${resolveLauncherPath(outputPath)}`));
}

function appendInstallHint(message: string, backendId: PreviewRendererBackendId): string {
  const hint = getPreviewBackend(backendId).installHint();
  return hint ? `${message}\n${hint}` : message;
}

function replaceExtension(filePath: string, extension: string): string {
  const parsed = path.parse(path.resolve(filePath));
  return path.join(parsed.dir, `${parsed.name}.${extension}`);
}

function validateOutputExtension(outputPath: string | undefined, expectedExtension: string, optionName: string): OutputValidationResult {
  if (!outputPath) {
    return { valid: true };
  }

  const actualExtension = path.extname(outputPath).toLowerCase();
  if (!actualExtension) {
    return { valid: true };
  }

  if (actualExtension === `.${expectedExtension.toLowerCase()}`) {
    return { valid: true };
  }

  return {
    valid: false,
    message: `${optionName} expects a .${expectedExtension} file, but got '${outputPath}'.`
  };
}

function formatList(values: string[]): string {
  return values.join(", ");
}

function getViewSpec(bundle: Bundle, viewId: string): ViewSpec | undefined {
  return bundle.views.views.find((view) => view.id === viewId);
}

function getKnownRenderableViews(bundle: Bundle): string[] {
  return getKnownRenderableViewIds(bundle);
}

function getViewCapability(bundle: Bundle, viewId: string): { view?: ViewSpec; capability?: ViewRenderCapability; message?: string } {
  const view = getViewSpec(bundle, viewId);
  if (!view) {
    return {
      message: `Unknown view '${viewId}'. Available bundle views: ${formatList(bundle.views.views.map((candidate) => candidate.id))}.`
    };
  }

  const capability = getViewRenderCapability(viewId);
  if (!capability) {
    const supportedViews = getKnownRenderableViews(bundle);
    return {
      view,
      message: `View '${viewId}' is defined in the bundle but is not renderable yet. Renderable views in this CLI: ${formatList(supportedViews)}.`
    };
  }

  return {
    view,
    capability
  };
}

function ensureTextFormat(bundle: Bundle, viewId: string, format: string): { view?: ViewSpec; capability?: ViewRenderCapability; message?: string } {
  const resolved = getViewCapability(bundle, viewId);
  if (!resolved.capability) {
    return {
      message: resolved.message
    };
  }

  const textFormat = format as TextRenderFormat;
  if (!getTextArtifactCapability(resolved.capability, textFormat)) {
    return {
      message: `View '${viewId}' does not support text format '${format}'. Supported text formats: ${formatList(getSupportedTextFormats(resolved.capability))}.`
    };
  }

  return {
    view: resolved.view,
    capability: resolved.capability
  };
}

function ensurePreviewFormat(
  bundle: Bundle,
  viewId: string,
  format: string,
  backendId?: PreviewRendererBackendId
): { view?: ViewSpec; capability?: ViewRenderCapability; message?: string } {
  const resolved = getViewCapability(bundle, viewId);
  if (!resolved.capability) {
    return {
      message: resolved.message
    };
  }

  const previewFormat = format as PreviewFormat;
  if (!getPreviewArtifactCapability(resolved.capability, previewFormat, backendId)) {
    const supportedBackendIds = backendId
      ? ` Supported backends for '${previewFormat}': ${formatList(getSupportedPreviewBackendIds(resolved.capability, previewFormat))}.`
      : "";
    return {
      message: `View '${viewId}' does not support preview format '${format}'${backendId ? ` with backend '${backendId}'` : ""}. Supported preview formats: ${formatList(getSupportedPreviewFormats(resolved.capability))}.${supportedBackendIds}`
    };
  }

  return {
    view: resolved.view,
    capability: resolved.capability
  };
}

interface CompileContext {
  bundle: Bundle;
  input: SourceInput;
  defaultsSources?: LoadedDefaultsSources;
}

async function prepareContext(deps: CliDeps, bundlePath: string | undefined, inputPath: string): Promise<CompileContext> {
  const { bundle, sources } = await loadSelectedBundle(deps.defaultsConfig, deps.loadBundle, bundlePath);
  const input = await deps.readSourceInput(inputPath);
  return {
    bundle,
    input,
    defaultsSources: sources
  };
}

async function runCompile(
  deps: CliDeps,
  inputPath: string,
  options: { bundle?: string; out?: string; diagnostics: string }
): Promise<number> {
  try {
    const { bundle, input } = await prepareContext(deps, options.bundle, inputPath);
    const result = deps.compileSource(input, bundle);
    writeDiagnostics(deps, result.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
    if (result.graph && !hasErrors(result.diagnostics)) {
      await writeTextOutput(deps, options.out, JSON.stringify(result.graph, null, 2));
    }
    return hasErrors(result.diagnostics) ? 1 : 0;
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

async function runValidate(
  deps: CliDeps,
  inputPath: string,
  options: { bundle?: string; profile?: string; diagnostics: string }
): Promise<number> {
  try {
    const { bundle, input, defaultsSources } = await prepareContext(deps, options.bundle, inputPath);
    const profileId = (await resolveCliValidationProfile(deps.defaultsConfig, bundle, options.profile, defaultsSources)).value;
    const compileResult = deps.compileSource(input, bundle);
    const diagnostics = [...compileResult.diagnostics];
    if (compileResult.graph && !hasErrors(diagnostics)) {
      diagnostics.push(...deps.validateGraph(compileResult.graph, bundle, profileId).diagnostics);
    }
    const diagnosticsFormat = normalizeDiagnosticsFormat(options.diagnostics);
    const failed = hasErrors(diagnostics);
    writeDiagnostics(deps, diagnostics, diagnosticsFormat);
    if (compileResult.graph && !failed && diagnosticsFormat === "pretty") {
      deps.stdout(appendLine(formatValidationSummary(compileResult.graph)));
    }
    return failed ? 1 : 0;
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

async function runRenderText(
  deps: CliDeps,
  inputPath: string,
  options: { bundle?: string; profile?: string; detail?: string; view?: string; diagram?: string; format: string; out?: string; diagnostics: string }
): Promise<{ exitCode: number; text?: string; sourcePath?: string; bundle?: Bundle; view?: ViewSpec }> {
  try {
    if ((!options.view && !options.diagram) || options.view === "all" || options.diagram === "all") {
      deps.stderr(appendLine("Select one target with --view <view> or --diagram <id>."));
      return { exitCode: 2 };
    }
    const expectedExtension = options.format === "dot" ? "dot" : options.format === "mermaid" ? "mmd" : undefined;
    if (expectedExtension) {
      const outputValidation = validateOutputExtension(options.out, expectedExtension, "--out");
      if (!outputValidation.valid) {
        deps.stderr(appendLine(outputValidation.message ?? "Invalid output path."));
        return { exitCode: 2 };
      }
    }

    const { bundle, input, defaultsSources } = await prepareContext(deps, options.bundle, inputPath);
    const settings = await resolveCliRenderSettings(deps.defaultsConfig, bundle, {
      profileId: options.profile,
      detailId: options.detail
    }, defaultsSources);
    const profileId = settings.profile.value;
    const detailId = settings.detail.value;
    let viewId = options.view!;
    let compilation: RenderCompilation | undefined;
    if (options.diagram !== undefined) {
      const compiled = deps.compileSource(input, bundle);
      if (!compiled.graph || hasErrors(compiled.diagnostics)) {
        writeDiagnostics(deps, compiled.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
        return { exitCode: 1 };
      }
      const selected = resolveDiagramSelection(compiled.graph, bundle, { viewId: options.view, diagramId: options.diagram });
      if (hasErrors(selected.diagnostics)) {
        writeDiagnostics(deps, selected.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
        return { exitCode: 1 };
      }
      viewId = selected.viewId;
      compilation = { path: input.path, bundle, result: compiled };
    }
    const supported = ensureTextFormat(bundle, viewId, options.format);
    if (!supported.capability) {
      deps.stderr(appendLine(supported.message ?? `Unsupported render request for view '${options.view}'.`));
      return { exitCode: 2 };
    }

    const renderOptions: RenderOptions = {
      viewId,
      ...(options.diagram !== undefined ? { diagramId: options.diagram } : {}),
      format: options.format as TextRenderFormat,
      profileId,
      detailId
    };
    const result = compilation
      ? deps.renderTextFromCompilation(compilation, renderOptions)
      : deps.renderSource(input, bundle, renderOptions);
    writeDiagnostics(deps, result.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
    if (!result.text || hasErrors(result.diagnostics)) {
      return { exitCode: hasErrors(result.diagnostics) ? 1 : 0 };
    }

    writeNotes(deps, result.notes);
    await writeTextOutput(deps, options.out, result.text);
    return {
      exitCode: 0,
      bundle,
      view: supported.view,
      text: result.text,
      sourcePath: input.path
    };
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return { exitCode: 1 };
  }
}

async function writePreviewOutput(
  deps: Pick<CliDeps, "writeBinaryFile" | "writeTextFile">,
  outputPath: string,
  artifact: PreviewArtifactResult
): Promise<void> {
  if (artifact.format === "svg") {
    await deps.writeTextFile(resolveLauncherPath(outputPath), artifact.text);
    return;
  }

  await deps.writeBinaryFile(resolveLauncherPath(outputPath), artifact.bytes);
}

async function runDotCommand(
  deps: CliDeps,
  inputPath: string,
  options: { bundle?: string; profile?: string; detail?: string; out?: string; png?: boolean; pngOut?: string; diagnostics: string }
): Promise<number> {
  const pngOutputValidation = validateOutputExtension(options.pngOut, "png", "--png-out");
  if (!pngOutputValidation.valid) {
    deps.stderr(appendLine(pngOutputValidation.message ?? "Invalid PNG output path."));
    return 2;
  }

  const renderResult = await runRenderText(deps, inputPath, {
    bundle: options.bundle,
    profile: options.profile,
    detail: options.detail,
    view: "ia_place_map",
    format: "dot",
    out: options.out,
    diagnostics: options.diagnostics
  });
  if (renderResult.exitCode !== 0 || !renderResult.text || !renderResult.sourcePath) {
    return renderResult.exitCode;
  }

  const pngPath = options.pngOut ?? (options.png ? replaceExtension(renderResult.sourcePath, "png") : undefined);
  if (!pngPath) {
    return 0;
  }

  const capability = getViewRenderCapability("ia_place_map");
  const previewCapability = capability ? getPreviewArtifactCapability(capability, "png", "legacy_graphviz_preview") : undefined;
  if (!previewCapability || !renderResult.bundle || !renderResult.view) {
    deps.stderr(appendLine("The ia_place_map view does not support PNG preview output."));
    return 2;
  }

  try {
    const artifact = await deps.renderPreviewArtifact({
      backendId: previewCapability.backendId,
      bundle: renderResult.bundle,
      view: renderResult.view,
      format: "png",
      source: {
        kind: "text",
        format: "dot",
        text: renderResult.text
      }
    });
    await writePreviewOutput(deps, pngPath, artifact);
    announceFileWrite(deps, pngPath);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.stderr(appendLine(appendInstallHint(message, previewCapability.backendId)));
    return 1;
  }
}

function resolveShowPreviewCapability(
  capability: ViewRenderCapability,
  format: PreviewFormat,
  backendId: PreviewRendererBackendId | undefined,
  preferDotIntermediate: boolean
): ReturnType<typeof getPreviewArtifactCapability> {
  if (backendId) {
    return getPreviewArtifactCapability(capability, format, backendId);
  }

  if (!preferDotIntermediate) {
    return getPreviewArtifactCapability(capability, format);
  }

  return getPreviewArtifactCapabilities(capability, format).find((candidate) => {
    const backend = getPreviewBackend(candidate.backendId);
    return backend.inputRequirement.kind === "text" && backend.inputRequirement.sourceFormat === "dot";
  });
}

interface ShowAllCandidate {
  diagramId?: string;
  view: ViewSpec;
  capability: ViewRenderCapability;
  previewCapability: NonNullable<ReturnType<typeof resolveShowPreviewCapability>>;
}

async function runShowAllCommand(
  deps: CliDeps,
  bundle: Bundle,
  input: SourceInput,
  options: {
    named?: boolean;
    viewFilter?: string;
    profileId: string;
    detailId: string;
    nodeDecoratorModeId: string;
    format: PreviewFormat;
    backendId?: PreviewRendererBackendId;
    out?: string;
    force?: boolean;
    diagnostics: string;
  }
): Promise<number> {
  if (options.named && !bundle.contracts.diagram_membership) {
    deps.stderr(appendLine("The loaded bundle does not support named diagrams."));
    return 1;
  }
  if (options.viewFilter !== undefined && !getViewSpec(bundle, options.viewFilter)) {
    deps.stderr(appendLine(`Unknown view '${options.viewFilter}'. Available bundle views: ${formatList(bundle.views.views.map((view) => view.id))}.`));
    return 2;
  }
  const namedCompile = options.named ? deps.compileSource(input, bundle) : undefined;
  if (namedCompile && (!namedCompile.graph || hasErrors(namedCompile.diagnostics))) {
    writeDiagnostics(deps, namedCompile.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
    return 1;
  }
  const namedSourceDiagnostics = [...(namedCompile?.diagnostics ?? [])];
  if (namedCompile?.graph) {
    const validation = deps.validateGraph(namedCompile.graph, bundle, options.profileId);
    namedSourceDiagnostics.push(...validation.diagnostics);
    if (validation.errorCount > 0) {
      writeDiagnostics(deps, namedSourceDiagnostics, normalizeDiagnosticsFormat(options.diagnostics));
      return 1;
    }
  }
  const targets = options.named
    ? listDiagrams(namedCompile!.graph!, bundle)
      .filter((diagram) => options.viewFilter === undefined || diagram.viewId === options.viewFilter)
      .map((diagram) => ({
        view: bundle.views.views.find((view) => view.id === diagram.viewId),
        diagramId: diagram.diagramId
      }))
    : bundle.views.views.map((view) => ({ view, diagramId: undefined }));
  if (options.viewFilter !== undefined && targets.length === 0) {
    writeDiagnostics(deps, namedSourceDiagnostics, normalizeDiagnosticsFormat(options.diagnostics));
    deps.stderr(appendLine(`No named diagrams have type '${options.viewFilter}'.`));
    return 1;
  }
  const candidates: ShowAllCandidate[] = targets.flatMap(({ view, diagramId }) => {
    if (!view || view.status !== "operational") return [];
    const capability = getViewRenderCapability(view.id);
    if (!capability || !getSupportedPreviewFormats(capability).includes(options.format)) return [];
    const previewCapability = resolveShowPreviewCapability(capability, options.format, options.backendId, false);
    return previewCapability ? [{ view, capability, previewCapability, ...(diagramId ? { diagramId } : {}) }] : [];
  });

  const unsupportedTargets: Array<{ viewId: string; diagramId?: string }> = [];
  const backendDiagnostics: Diagnostic[] = [];
  if (options.backendId) {
    const backendIncompatible = targets.flatMap(({ view, diagramId }) => {
      if (!view || view.status !== "operational") return [];
      const capability = getViewRenderCapability(view.id);
      if (!capability || !getSupportedPreviewFormats(capability).includes(options.format)) return [];
      return getPreviewArtifactCapability(capability, options.format, options.backendId) ? [] : [{ viewId: view.id, diagramId }];
    });
    if (backendIncompatible.length > 0) {
      if (!options.named) {
        deps.stderr(appendLine(
          `Preview backend '${options.backendId}' is not supported for every available ${options.format} view. Incompatible views: ${formatList(backendIncompatible.map(({ viewId }) => viewId))}.`
        ));
        return 2;
      }
      unsupportedTargets.push(...backendIncompatible);
      backendDiagnostics.push(...backendIncompatible.map(({ viewId, diagramId }) => ({
        stage: "render" as const,
        code: "renderer.unsupported_preview_backend",
        severity: "error" as const,
        message: `Diagram '${diagramId}' (${viewId}) does not support preview backend '${options.backendId}' for '${options.format}'.`,
        file: input.path,
        relatedIds: diagramId ? [diagramId, viewId] : [viewId]
      })));
    }
  }

  const compileResult = namedCompile ?? deps.compileSource(input, bundle);
  const sourceDiagnostics = options.named ? namedSourceDiagnostics : [...compileResult.diagnostics];
  if (!compileResult.graph || hasErrors(sourceDiagnostics)) {
    writeDiagnostics(deps, sourceDiagnostics, normalizeDiagnosticsFormat(options.diagnostics));
    return 1;
  }
  if (!options.named) {
    const validation = deps.validateGraph(compileResult.graph, bundle, options.profileId);
    sourceDiagnostics.push(...validation.diagnostics);
    if (validation.errorCount > 0) {
      writeDiagnostics(deps, sourceDiagnostics, normalizeDiagnosticsFormat(options.diagnostics));
      return 1;
    }
  }

  if (candidates.length === 0) {
    writeDiagnostics(deps, [...sourceDiagnostics, ...backendDiagnostics], normalizeDiagnosticsFormat(options.diagnostics));
    deps.stderr(appendLine(options.named
      ? options.viewFilter !== undefined
        ? `No named diagrams of type '${options.viewFilter}' can produce the requested artifact.`
        : "No declared named diagrams can produce the requested artifact."
      : `No operational renderable views support preview format '${options.format}'.`));
    return options.named ? 1 : 2;
  }

  const preparedCandidates = candidates.map((candidate) => ({
    candidate,
    prepared: deps.prepareCompiledGraphPreview(input.path, compileResult.graph!, bundle, {
      viewId: candidate.view.id,
      ...(candidate.diagramId ? { diagramId: candidate.diagramId } : {}),
      format: options.format,
      profileId: options.profileId,
      detailId: options.detailId,
      nodeDecoratorModeId: options.nodeDecoratorModeId,
      backendId: candidate.previewCapability.backendId,
      force: options.force
    })
  }));
  if (options.named) {
    for (const { prepared } of preparedCandidates) {
      prepared.diagnostics = prepared.diagnostics.map((diagnostic) => diagnostic.code === "renderer.diagram_no_visible_content"
        ? { ...diagnostic, severity: "warn" as const }
        : diagnostic);
    }
  }
  const preparationDiagnostics = preparedCandidates.flatMap(({ prepared }) => prepared.diagnostics);
  if (hasErrors(preparationDiagnostics) && !options.named) {
    writeDiagnostics(
      deps,
      [...sourceDiagnostics, ...backendDiagnostics, ...preparationDiagnostics],
      normalizeDiagnosticsFormat(options.diagnostics)
    );
    return 1;
  }

  const applicable = preparedCandidates.filter(({ candidate, prepared }) =>
    prepared.prepared && !hasErrors(prepared.diagnostics) && isBatchApplicable(candidate.view, prepared.prepared)
  );
  const skipped = preparedCandidates.filter(({ candidate, prepared }) =>
    !prepared.prepared || hasErrors(prepared.diagnostics) || !isBatchApplicable(candidate.view, prepared.prepared)
  );

  if (applicable.length === 0) {
    writeDiagnostics(
      deps,
      [...sourceDiagnostics, ...backendDiagnostics, ...preparationDiagnostics],
      normalizeDiagnosticsFormat(options.diagnostics)
    );
    for (const { prepared } of skipped) writeNotes(deps, prepared.prepared?.notes ?? []);
    deps.stderr(appendLine(
      `No applicable diagrams found for detail '${options.detailId}'. Considered ${candidates.length} view(s).`
    ));
    return options.named ? 1 : 0;
  }

  const outputEntries = applicable.map(({ candidate, prepared }) => ({
    candidate,
    prepared,
    outputPath: options.out
      ? buildExplicitBatchPreviewOutputPath(resolveLauncherPath(options.out), candidate.view.id, candidate.diagramId)
      : buildShowPreviewOutputPath(input.path, {
        viewId: candidate.view.id,
        ...(candidate.diagramId ? { diagramId: candidate.diagramId } : {}),
        detailId: options.detailId,
        nodeDecoratorModeId: options.nodeDecoratorModeId,
        format: options.format,
        backendId: options.backendId ? candidate.previewCapability.backendId : undefined
      })
  }));
  const outputPaths = outputEntries.map(({ outputPath }) => resolveLauncherPath(outputPath));
  if (new Set(outputPaths).size !== outputPaths.length) {
    deps.stderr(appendLine("Batch preview output paths collide after view modifiers are applied."));
    return 2;
  }

  const renderedEntries: Array<{
    candidate: ShowAllCandidate;
    outputPath: string;
    result: SourcePreviewRenderResult;
  }> = [];
  const failedRenderers: ShowAllCandidate[] = skipped
    .filter(({ prepared }) => hasErrors(prepared.diagnostics))
    .map(({ candidate }) => candidate);
  for (const entry of outputEntries) {
    try {
      const result = await deps.renderPreparedCompiledGraphPreview(
        input.path,
        compileResult.graph,
        bundle,
        entry.prepared
      );
      renderedEntries.push({ candidate: entry.candidate, outputPath: entry.outputPath, result });
      deps.stderr(appendLine(`Rendered ${entry.candidate.diagramId ? `diagram '${entry.candidate.diagramId}'` : `view '${entry.candidate.view.id}'`}`));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.stderr(appendLine(appendInstallHint(message, entry.candidate.previewCapability.backendId)));
      failedRenderers.push(entry.candidate);
    }
  }

  const renderDiagnostics = renderedEntries.flatMap(({ result }) => result.diagnostics);
  const allDiagnostics = [
    ...sourceDiagnostics,
    ...backendDiagnostics,
    ...skipped.flatMap(({ prepared }) => prepared.diagnostics),
    ...renderDiagnostics
  ];
  writeDiagnostics(deps, allDiagnostics, normalizeDiagnosticsFormat(options.diagnostics));
  const generatedFiles: Array<{ outputPath: string; postfix: string }> = [];
  for (const { candidate, outputPath, result } of renderedEntries) {
    if (!result.artifact || (hasErrors(result.diagnostics) && !options.force)) {
      failedRenderers.push(candidate);
      continue;
    }
    writeNotes(deps, result.notes);
    await writePreviewOutput(deps, outputPath, result.artifact);
    const warnings = result.diagnostics.filter((diagnostic) => diagnostic.severity === "warn").length;
    const info = result.diagnostics.filter((diagnostic) => diagnostic.severity === "info").length;
    const notices = [
      ...(warnings > 0 ? [`${warnings} warning(s)`] : []),
      ...(info > 0 ? [`${info} info`] : [])
    ];
    generatedFiles.push({ outputPath, postfix: notices.length > 0 ? ` (${notices.join(", ")})` : "" });
  }
  const nonVisible = skipped.filter(({ prepared }) => !hasErrors(prepared.diagnostics));
  const skippedSuffix = nonVisible.length > 0
    ? ` Skipped ${nonVisible.length} without visible content: ${formatList(nonVisible.map(({ candidate }) => candidate.diagramId ?? candidate.view.id))}.`
    : "";
  deps.stderr(appendLine(``));
  deps.stderr(appendLine(`Generated ${generatedFiles.length} diagram(s). Failed ${failedRenderers.length + unsupportedTargets.length} renderer(s).${skippedSuffix}`));
  if (generatedFiles.length > 0) {
    deps.stderr(appendLine(`Path: ${path.dirname(resolveLauncherPath(generatedFiles[0].outputPath))}`));
  }
  for (const { outputPath, postfix } of generatedFiles) {
    deps.stderr(appendLine(`${path.basename(outputPath)}${postfix}`));
  }
  for (const candidate of candidates.filter((candidate) => failedRenderers.includes(candidate))) {
    deps.stderr(appendLine(`Failed renderer: ${candidate.diagramId ?? candidate.view.id} (${candidate.previewCapability.backendId})`));
  }
  for (const target of unsupportedTargets) {
    deps.stderr(appendLine(`Failed renderer: ${target.diagramId ?? target.viewId} (${options.backendId})`));
  }
  return failedRenderers.length > 0 || hasErrors(allDiagnostics) ? 1 : 0;
}

async function runShowCommand(
  deps: CliDeps,
  inputPath: string,
  options: {
    bundle?: string;
    profile?: string;
    detail?: string;
    decorators?: string;
    view?: string;
    diagram?: string;
    format: string;
    out?: string;
    dotOut?: string;
    backend?: string;
    force?: boolean;
    diagnostics: string;
  }
): Promise<number> {
  try {
    if (!options.view && !options.diagram) {
      deps.stderr(appendLine("Select a target with --view <view> or --diagram <id>."));
      return 2;
    }
    if (options.view === "all" && options.diagram !== undefined) {
      deps.stderr(appendLine("--view all cannot be combined with --diagram. Use --diagram all alone or with a specific --view."));
      return 2;
    }
    const requestedPreviewFormat = (options.format || getViewRenderCapability(options.view ?? "")?.defaultPreviewFormat || "svg") as PreviewFormat;
    const requestedBackendId = options.backend as PreviewRendererBackendId | undefined;
    if ((options.view === "all" || options.diagram === "all") && options.dotOut) {
      deps.stderr(appendLine("--dot-out cannot be used with '--view all' or '--diagram all'. Select one target to keep an intermediate DOT file."));
      return 2;
    }
    const previewOutputValidation = validateOutputExtension(options.out, requestedPreviewFormat, "--out");
    if (!previewOutputValidation.valid) {
      deps.stderr(appendLine(previewOutputValidation.message ?? "Invalid preview output path."));
      return 2;
    }
    const dotOutputValidation = validateOutputExtension(options.dotOut, "dot", "--dot-out");
    if (!dotOutputValidation.valid) {
      deps.stderr(appendLine(dotOutputValidation.message ?? "Invalid DOT output path."));
      return 2;
    }

    const { bundle, input, defaultsSources } = await prepareContext(deps, options.bundle, inputPath);
    const settings = await resolveCliShowSettings(deps.defaultsConfig, bundle, {
      profileId: options.profile,
      detailId: options.detail,
      nodeDecoratorModeId: options.decorators
    }, defaultsSources);
    const profileId = settings.profile.value;
    const detailId = settings.detail.value;
    const nodeDecoratorModeId = settings.decorators.value;
    if (options.view === "all" || options.diagram === "all") {
      return runShowAllCommand(deps, bundle, input, {
        ...(options.diagram === "all" ? { named: true } : {}),
        ...(options.diagram === "all" && options.view !== undefined ? { viewFilter: options.view } : {}),
        profileId,
        detailId,
        nodeDecoratorModeId,
        format: requestedPreviewFormat,
        backendId: requestedBackendId,
        out: options.out,
        force: options.force,
        diagnostics: options.diagnostics
      });
    }
    let viewId = options.view!;
    let compilation: RenderCompilation | undefined;
    if (options.diagram !== undefined) {
      const compiled = deps.compileSource(input, bundle);
      if (!compiled.graph || hasErrors(compiled.diagnostics)) {
        writeDiagnostics(deps, compiled.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
        return 1;
      }
      const selected = resolveDiagramSelection(compiled.graph, bundle, { viewId: options.view, diagramId: options.diagram });
      if (hasErrors(selected.diagnostics)) {
        writeDiagnostics(deps, selected.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
        return 1;
      }
      viewId = selected.viewId;
      compilation = { path: input.path, bundle, result: compiled };
    }
    const supported = ensurePreviewFormat(bundle, viewId, requestedPreviewFormat, requestedBackendId);
    if (!supported.capability || !supported.view) {
      deps.stderr(appendLine(supported.message ?? `Unsupported preview request for view '${options.view}'.`));
      return 2;
    }

    const previewCapability = resolveShowPreviewCapability(
      supported.capability,
      requestedPreviewFormat,
      requestedBackendId,
      Boolean(options.dotOut && !requestedBackendId)
    );
    if (!previewCapability) {
      const supportedBackends = formatList(getSupportedPreviewBackendIds(supported.capability, requestedPreviewFormat));
      deps.stderr(appendLine(`Unsupported preview request for view '${options.view}'.`));
      deps.stderr(appendLine(`Supported preview backends for ${requestedPreviewFormat}: ${supportedBackends}.`));
      return 2;
    }
    if (options.dotOut) {
      const previewBackend = getPreviewBackend(previewCapability.backendId);
      if (previewBackend.inputRequirement.kind !== "text" || previewBackend.inputRequirement.sourceFormat !== "dot") {
        deps.stderr(appendLine(`Preview backend '${previewCapability.backendId}' does not expose a DOT intermediate for '--dot-out'.`));
        return 2;
      }
    }

    const previewPath = options.out ?? buildShowPreviewOutputPath(input.path, {
      viewId,
      ...(options.diagram !== undefined ? { diagramId: options.diagram } : {}),
      detailId,
      nodeDecoratorModeId,
      format: requestedPreviewFormat,
      backendId: requestedBackendId ? previewCapability.backendId : undefined
    });
    try {
      const renderOptions: CompiledPreviewRenderOptions = {
        backendId: previewCapability.backendId,
        viewId,
        ...(options.diagram !== undefined ? { diagramId: options.diagram } : {}),
        format: requestedPreviewFormat,
        profileId,
        detailId,
        nodeDecoratorModeId,
        force: options.force
      };
      const renderResult = await (compilation
        ? deps.renderPreviewFromCompilation(compilation, renderOptions)
        : deps.renderSourcePreview(input, bundle, renderOptions));
      writeDiagnostics(deps, renderResult.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
      if (!renderResult.artifact || (hasErrors(renderResult.diagnostics) && !options.force)) {
        return hasErrors(renderResult.diagnostics) ? 1 : 0;
      }

      writeNotes(deps, renderResult.notes);
      if (options.dotOut) {
        const dotSource = renderResult.artifact.sourceArtifacts?.dot;
        if (!dotSource) {
          deps.stderr(appendLine(`Preview backend '${previewCapability.backendId}' does not expose a DOT intermediate for '--dot-out'.`));
          return 2;
        }
        const resolvedDotPath = resolveLauncherPath(options.dotOut);
        await deps.writeTextFile(resolvedDotPath, dotSource);
        announceFileWrite(deps, resolvedDotPath);
      }
      await writePreviewOutput(deps, previewPath, renderResult.artifact);
      announceFileWrite(deps, previewPath);
      return hasErrors(renderResult.diagnostics) ? 1 : 0;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.stderr(appendLine(appendInstallHint(message, previewCapability.backendId)));
      return 1;
    }
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

async function runDiagramsCommand(
  deps: CliDeps,
  inputPath: string,
  options: { bundle?: string; json?: boolean; details?: boolean; diagnostics: string }
): Promise<number> {
  try {
    const { bundle, input } = await prepareContext(deps, options.bundle, inputPath);
    if (!bundle.contracts.diagram_membership) {
      deps.stderr(appendLine("The loaded bundle does not support named diagrams."));
      return 1;
    }
    const compiled = deps.compileSource(input, bundle);
    if (!compiled.graph || hasErrors(compiled.diagnostics)) {
      writeDiagnostics(deps, compiled.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
      return 1;
    }
    const resolved = resolveDocumentDiagrams(compiled.graph, bundle);
    const diagrams = resolved.diagrams.map((diagram) => ({
      diagram_id: diagram.diagramId,
      diagram_name: diagram.diagramName,
      ...(diagram.viewId !== undefined ? { view_id: diagram.viewId } : {}),
      ...(diagram.nodeCount !== undefined ? { node_count: diagram.nodeCount } : {}),
      ...(diagram.edgeCount !== undefined ? { edge_count: diagram.edgeCount } : {}),
      diagnostics: diagram.diagnostics,
      ...(options.details ? {
        node_ids: diagram.nodeIds,
        source_edge_ids: diagram.edgeIds,
        inclusions: diagram.inclusions.map(({ nodeId, reasons }) => ({ node_id: nodeId, reasons }))
      } : {})
    }));
    if (options.json) {
      deps.stdout(appendLine(JSON.stringify({
        document_path: input.path,
        revision: computeDocumentRevision(input.text),
        version: compiled.graph.version,
        bundle_manifest: bundle.manifestPath,
        bundle_fingerprint: computeBundleFingerprint(bundle),
        diagrams,
        diagnostics: resolved.diagnostics
      }, null, 2)));
    } else {
      for (const diagram of diagrams) {
        deps.stdout(appendLine(`${diagram.diagram_id}\t${diagram.view_id ?? "invalid"}\t${diagram.diagram_name}\t${diagram.node_count ?? "?"} node(s), ${diagram.edge_count ?? "?"} edge(s)`));
        if (options.details) deps.stdout(appendLine(JSON.stringify({ node_ids: diagram.node_ids, source_edge_ids: diagram.source_edge_ids, inclusions: diagram.inclusions }, null, 2)));
      }
      if (diagrams.length === 0) deps.stdout("No named diagrams declared.\n");
      writeDiagnostics(deps, resolved.diagnostics, normalizeDiagnosticsFormat(options.diagnostics));
    }
    return hasErrors(resolved.diagnostics) ? 1 : 0;
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

type DefaultsCliSetting = "bundle" | "profile" | "detail" | "decorators";

function parseDefaultsSetting(deps: Pick<CliDeps, "stderr">, value: string): DefaultsCliSetting | null {
  if (value === "bundle" || value === "profile" || value === "detail" || value === "decorators") return value;
  deps.stderr(`Unknown defaults setting '${value}'. Choose bundle, profile, detail, or decorators.\n`);
  return null;
}

function storedSettingForCli(setting: DefaultsCliSetting): DefaultsConfigSetting {
  if (setting === "bundle") return "bundle_version";
  if (setting === "profile") return "validation_profile_id";
  if (setting === "detail") return "render_detail_id";
  return "node_decorator_mode_id";
}

function profileAvailability(bundle: Bundle): string[] {
  return bundle.manifest.profiles.map((profile) => profile.id);
}

function detailAvailability(bundle: Bundle): string[] {
  return bundle.manifest.render_details.map((detail) => detail.id);
}

function decoratorAvailability(bundle: Bundle): string[] {
  return bundle.manifest.node_decorator_modes.map((mode) => mode.id);
}

function defaultsAvailability(bundle: Bundle, setting: DefaultsCliSetting): string[] {
  if (setting === "bundle") return [bundle.manifest.bundle_version];
  if (setting === "profile") return profileAvailability(bundle);
  if (setting === "detail") return detailAvailability(bundle);
  return decoratorAvailability(bundle);
}

function defaultsSourceLabel(source: DefaultsConfigSource): string {
  if (source === "global") return "user default";
  if (source === "bundle") return "bundle fallback";
  return "CLI override";
}

function mergeDefaultsCommandOptions(
  options: { bundle?: string },
  command: Command
): { bundle?: string } {
  const parentOptions = command.parent?.opts?.() as { bundle?: string } | undefined;
  return {
    ...(parentOptions ?? {}),
    ...options,
    ...(options.bundle === undefined && parentOptions?.bundle !== undefined
      ? { bundle: parentOptions.bundle }
      : {})
  };
}

async function runDefaultsShow(
  deps: CliDeps,
  options: { bundle?: string }
): Promise<number> {
  try {
    const { bundle, selection, sources } = await loadSelectedBundle(deps.defaultsConfig, deps.loadBundle, options.bundle);
    const settings = await resolveCliShowSettings(deps.defaultsConfig, bundle, undefined, sources);
    const bundleVersion = selection.version ?? bundle.manifest.bundle_version;
    const bundleSource = selection.source === "global"
      ? "user default"
      : selection.source === "cli"
        ? "CLI override"
        : "built-in default";
    deps.stdout([
      `Bundle: ${bundleVersion} (${bundleSource})`,
      `Profile: ${settings.profile.value} (${defaultsSourceLabel(settings.profile.source)})`,
      `Detail: ${settings.detail.value} (${defaultsSourceLabel(settings.detail.source)})`,
      `Decorators: ${settings.decorators.value} (${defaultsSourceLabel(settings.decorators.source)})`
    ].join("\n") + "\n");
    return 0;
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

async function runDefaultsSet(
  deps: CliDeps,
  settingValue: string,
  value: string,
  options: { bundle?: string }
): Promise<number> {
  const setting = parseDefaultsSetting(deps, settingValue);
  if (!setting) return 2;

  try {
    if (setting === "bundle") {
      if (options.bundle !== undefined) {
        deps.stderr("The --bundle option cannot be used when setting the default bundle; provide a bundle version such as 0.1.\n");
        return 2;
      }
      if (value.trim().length === 0) {
        deps.stderr("The default bundle version must be a non-empty string.\n");
        return 2;
      }
      await loadBundleVersion(deps.loadBundle, value);
    } else {
      const { bundle } = await loadSelectedBundle(deps.defaultsConfig, deps.loadBundle, options.bundle);
      validateResolvedDefault({
        setting: storedSettingForCli(setting),
        selected: { value, source: "cli" },
        availableValues: defaultsAvailability(bundle, setting),
        bundlePath: bundle.manifestPath
      });
    }

    const configPath = deps.defaultsConfig.getGlobalConfigPath();
    const result = await deps.defaultsConfig.set(configPath, storedSettingForCli(setting), value, {
      createParent: true
    });
    deps.stdout(result.changed
      ? `Set ${setting} to '${value}' in user defaults at ${configPath}.\n`
      : `${setting[0]!.toUpperCase()}${setting.slice(1)} is already '${value}' in user defaults at ${configPath}; no changes made.\n`);
    return 0;
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

async function runDefaultsUnset(
  deps: CliDeps,
  settingValue: string
): Promise<number> {
  const setting = parseDefaultsSetting(deps, settingValue);
  if (!setting) return 2;

  try {
    const configPath = deps.defaultsConfig.getGlobalConfigPath();
    const result = await deps.defaultsConfig.unset(configPath, storedSettingForCli(setting));
    deps.stdout(result.changed
      ? `Unset ${setting} in user defaults at ${configPath}.\n`
      : `${setting[0]!.toUpperCase()}${setting.slice(1)} is already unset in user defaults at ${configPath}; no changes made.\n`);
    return 0;
  } catch (error) {
    deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
    return 1;
  }
}

function globalHelpText(): string {
  return [
    "",
    "Validation profiles (bundle-declared; shipped v0.1 profiles shown):",
    "  simple       low-noise drafting",
    "  permissive   warning-first completeness",
    "  strict       strict governance",
    "  Omit --profile to resolve your user default, then the selected-bundle fallback.",
    "",
    "Render detail (bundle-declared; shipped v0.1 values shown):",
    "  compact      low-noise primary structure",
    "  detailed     supporting annotations and labels",
    "  Omit --detail to resolve your user default, then the selected-bundle fallback.",
    "",
    "Node decorators (bundle-declared; shipped v0.1 values shown):",
    "  none         no node decorators",
    "  type         semantic node type",
    "  id           stable node ID",
    "  type,id      semantic node type and stable node ID",
    "  Omit --decorators to resolve your user default, then the selected-bundle fallback.",
    "",
    "Bundle selection:",
    "  --bundle <manifest> selects the bundle to target by the sdd command.",
    `  Omit it to use your saved bundle version, or v${DEFAULT_BUNDLE_VERSION} when no default is saved.`,
    "  Set the saved version with `sdd defaults set bundle 0.1`.",
    "",
    "Common flows:",
    "  sdd defaults show",
    "  sdd validate bundle/v0.1/examples/outcome_to_ia_trace.sdd --profile strict --bundle bundle/v0.1/manifest.yaml",
    "  sdd validate real_world_exploration/billSage_example/billSage_simple_structure.sdd --profile simple --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view all --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view journey_map --out ./journey.svg --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view outcome_opportunity_map --out ./outcome-opportunity.svg --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/service_blueprint_slice.sdd --view service_blueprint --out ./blueprint.svg --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/place_viewstate_transition.sdd --view ui_contracts --out ./ui-contracts.svg --bundle bundle/v0.1/manifest.yaml",
    "  sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --format png --out ./outcome.png --bundle bundle/v0.1/manifest.yaml",
    "  sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml --out ./outcome.json",
    "",
    "Notes:",
    "  `show` defaults to SVG preview output. Use `--view all` to save every applicable view after render-detail filtering. `ia_place_map`, `journey_map`, `outcome_opportunity_map`, `service_blueprint`, `scenario_flow`, and `ui_contracts` select staged preview backends by default. Legacy Graphviz preview remains available with `--backend legacy_graphviz_preview`.",
    "  Internal DOT and Mermaid text artifacts remain available for tests and debugging.",
    "  Use `sdd help <command>` or `<command> --help` for required and optional flags.",
  ].join("\n");
}

function examplesBlock(lines: string[]): string {
  return ["", "Examples:", ...lines.map((line) => `  ${line}`)].join("\n");
}

export function createProgram(overrides: Partial<CliDeps> = {}): Command {
  const deps = withDefaults(overrides);
  let commandExitCode = 0;
  const setExitCode = (value: number): void => {
    commandExitCode = value;
  };

  const program = new SddCommand();
  program
    .name("sdd")
    .description("Structured Design Document toolchain CLI")
    .showSuggestionAfterError()
    .configureOutput({
      writeOut: (content) => deps.stdout(content),
      writeErr: (content) => deps.stderr(content)
    })
    .addHelpText("after", globalHelpText());

  program
    .command("add")
    .summary("Add content and named diagram assignments interactively")
    .description("Create nodes, relationships or named diagrams, or add existing content to diagrams. Review changes before Save or Cancel.")
    .argument("<document_path>", "repo-owned .sdd path (created on Save if absent)")
    .option("--node <node_id>", "exact anchor node id")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .addHelpText("after", examplesBlock([
      "sdd add tmp_app.sdd",
      "sdd add bundle/v0.1/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.1/manifest.yaml",
      "sdd add bundle/v0.1/examples/outcome_to_ia_trace.sdd --node O-001 --bundle bundle/v0.1/manifest.yaml"
    ]))
    .action(async (documentPath, options) => {
      setExitCode(await runGuidedAdditionCommand(deps, documentPath, options));
    });

  program
    .command("compile")
    .summary("Export an SDD document's design graph as JSON")
    .description([
      "Compiles the nodes and relationships to JSON. Useful for inspection, comparison or use in another tool.",
      "While `compile` checks syntax and graph structure, it does not apply a validation profile. A file can compile even if a relationship points to a missing node.",
      "Note: both `sdd validate` and `sdd show` read the .sdd file directly and perform their own compilation."
    ].join("\n\n"))
    .argument("<input>", "source .sdd file")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--out <file>", "write the graph JSON to a file instead of stdout")
    .option("--diagnostics <format>", "format diagnostics on stderr (pretty or json)", "pretty")
    .addHelpText("after", examplesBlock([
      "sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd",
      "sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml --out ./outcome.json"
    ]))
    .action(async (inputPath, options) => {
      setExitCode(await runCompile(deps, inputPath, options));
    });

  const defaultsCommand = program
    .command("defaults")
    .summary("Show or manage persistent CLI defaults")
    .description("Show or manage your user defaults for bundle version, validation profile, render detail, and node decorators.")
    .option("--bundle <manifest>", "bundle manifest used for this invocation")
    .action(async (options, command) => {
      setExitCode(await runDefaultsShow(deps, mergeDefaultsCommandOptions(options, command)));
    });

  defaultsCommand
    .command("show")
    .description("Show the effective bundle, profile, detail, and node decorators.")
    .option("--bundle <manifest>", "bundle manifest used for this invocation")
    .action(async (options, command) => {
      setExitCode(await runDefaultsShow(deps, mergeDefaultsCommandOptions(options, command)));
    });

  defaultsCommand
    .command("set")
    .description("Set one user default.")
    .argument("<setting>", "bundle, profile, detail, or decorators")
    .argument("<value>", "bundle version or bundle-declared setting value")
    .option("--bundle <manifest>", "bundle manifest used for this invocation")
    .action(async (setting, value, options, command) => {
      setExitCode(await runDefaultsSet(deps, setting, value, mergeDefaultsCommandOptions(options, command)));
    });

  defaultsCommand
    .command("unset")
    .description("Remove one user default.")
    .argument("<setting>", "profile, detail, or decorators")
    .action(async (setting) => {
      setExitCode(await runDefaultsUnset(deps, setting));
    });

  program
    .command("validate")
    .summary("Check an SDD file against a validation profile")
    .description("Check an SDD document against the selected validation profile. The report can flag broken references and missing required properties.")
    .argument("<input>", "source .sdd file")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--profile <profile>", "profile id override; omission uses the resolved user/bundle default")
    .option("--diagnostics <format>", "diagnostics format (pretty or json)", "pretty")
    .addHelpText("after", examplesBlock([
      "sdd validate bundle/v0.1/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.1/manifest.yaml",
      "sdd validate bundle/v0.1/examples/outcome_to_ia_trace.sdd --profile permissive --bundle bundle/v0.1/manifest.yaml",
      "sdd validate real_world_exploration/billSage_example/billSage_simple_structure.sdd --profile simple --bundle bundle/v0.1/manifest.yaml"
    ]))
    .action(async (inputPath, options) => {
      setExitCode(await runValidate(deps, inputPath, options));
    });

  program
    .command("diagrams")
    .summary("List declared named diagrams and their semantic inventories")
    .argument("<input>", "source .sdd file")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--json", "emit structured diagram discovery")
    .option("--details", "include member IDs, exact edge references, and inclusion reasons")
    .option("--diagnostics <format>", "diagnostics format (pretty or json)", "pretty")
    .action(async (inputPath, options) => {
      setExitCode(await runDiagramsCommand(deps, inputPath, options));
    });

  program
    .command("render", { hidden: true })
    .summary("Emit internal DOT or Mermaid text artifacts for a specific view")
    .description("Internal/debug renderer command. These text artifacts are retained for tests, corpus generation, and debugging. Use `sdd show` for supported SVG/PNG preview output.")
    .argument("<input>", "source .sdd file")
    .option("--view <view>", "combined view id")
    .option("--diagram <id>", "named Diagram ID; infer its view type")
    .requiredOption("--format <format>", "internal text render format (dot or mermaid)")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--profile <profile>", "profile id override; omission uses the resolved user/bundle default")
    .option("--detail <detail>", "render detail id override; omission uses the resolved user/bundle default")
    .option("--out <file>", "write rendered output to a file instead of stdout")
    .option("--diagnostics <format>", "diagnostics format (pretty or json)", "pretty")
    .addHelpText("after", examplesBlock([
      "sdd render bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --format dot --bundle bundle/v0.1/manifest.yaml",
      "sdd render bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --format mermaid --out ./outcome.mmd --bundle bundle/v0.1/manifest.yaml",
      "sdd render bundle/v0.1/examples/outcome_to_ia_trace.sdd --view journey_map --format mermaid --out ./journey.mmd --bundle bundle/v0.1/manifest.yaml",
      "sdd render bundle/v0.1/examples/service_blueprint_slice.sdd --view service_blueprint --format dot --out ./blueprint.dot --bundle bundle/v0.1/manifest.yaml",
      "sdd render bundle/v0.1/examples/scenario_branching.sdd --view scenario_flow --format dot --out ./scenario.dot --bundle bundle/v0.1/manifest.yaml",
      "sdd render bundle/v0.1/examples/place_viewstate_transition.sdd --view ui_contracts --format dot --out ./ui-contracts.dot --bundle bundle/v0.1/manifest.yaml"
    ]))
    .action(async (inputPath, options, command: Command) => {
      if (!options.view && !options.diagram) command.error("error: select --view <view> or --diagram <id>");
      const result = await runRenderText(deps, inputPath, options);
      setExitCode(result.exitCode);
    });

  program
    .command("dot", { hidden: true })
    .summary("Internal/debug: render the ia_place_map view as DOT")
    .description("Internal convenience wrapper for `sdd render --view ia_place_map --format dot`. Use `sdd show` for supported preview output.")
    .argument("<input>", "source .sdd file")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--profile <profile>", "profile id override; omission uses the resolved user/bundle default")
    .option("--detail <detail>", "render detail id override; omission uses the resolved user/bundle default")
    .option("--out <file>", "write internal DOT output to a file instead of stdout")
    .option("--png", "also write a sibling PNG preview rendered through the SVG pipeline")
    .option("--png-out <file>", "write PNG output to an explicit file path")
    .option("--diagnostics <format>", "diagnostics format (pretty or json)", "pretty")
    .addHelpText("after", examplesBlock([
      "sdd dot bundle/v0.1/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.1/manifest.yaml",
      "sdd dot bundle/v0.1/examples/outcome_to_ia_trace.sdd --png --bundle bundle/v0.1/manifest.yaml",
      "sdd dot bundle/v0.1/examples/outcome_to_ia_trace.sdd --out ./outcome.dot --png-out ./outcome.png --bundle bundle/v0.1/manifest.yaml"
    ]))
    .action(async (inputPath, options) => {
      setExitCode(await runDotCommand(deps, inputPath, options));
    });

  program
    .command("mmd", { hidden: true })
    .summary("Internal/debug: render the ia_place_map view as Mermaid")
    .description("Internal convenience wrapper for `sdd render --view ia_place_map --format mermaid`. Use `sdd show` for supported preview output.")
    .argument("<input>", "source .sdd file")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--profile <profile>", "profile id override; omission uses the resolved user/bundle default")
    .option("--detail <detail>", "render detail id override; omission uses the resolved user/bundle default")
    .option("--out <file>", "write internal Mermaid output to a file instead of stdout")
    .option("--diagnostics <format>", "diagnostics format (pretty or json)", "pretty")
    .addHelpText("after", examplesBlock([
      "sdd mmd bundle/v0.1/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.1/manifest.yaml",
      "sdd mmd bundle/v0.1/examples/outcome_to_ia_trace.sdd --out ./outcome.mmd --bundle bundle/v0.1/manifest.yaml"
    ]))
    .action(async (inputPath, options) => {
      const result = await runRenderText(deps, inputPath, {
        ...options,
        view: "ia_place_map",
        format: "mermaid"
      });
      setExitCode(result.exitCode);
    });

  program
    .command("show")
    .summary("Validate an SDD document and generate diagrams")
    .description("Validate an SDD document and generate SVG or PNG diagrams. Use `--view all` to generate every operational view with visible content after applying render detail. SVG is the default output. `ia_place_map`, `journey_map`, `outcome_opportunity_map`, `service_blueprint`, `scenario_flow`, and `ui_contracts` select staged preview backends by default. Legacy Graphviz preview remains available with `--backend legacy_graphviz_preview`.")
    .argument("<input>", "source .sdd file")
    .option("--view <view>", "combined view id, all for every applicable combined view, or a type filter with --diagram all")
    .option("--diagram <id>", "named Diagram ID, or all for declared named diagrams; add --view <view> to render only that type")
    .option("--bundle <manifest>", BUNDLE_OPTION_DESCRIPTION)
    .option("--profile <profile>", "profile id override; omission uses the resolved user/bundle default")
    .option("--detail <detail>", "render detail id override; omission uses the resolved user/bundle default")
    .option("--decorators <mode>", "node decorator mode override; omission uses the resolved user/bundle default")
    .option("--format <format>", "preview format (svg or png)", "svg")
    .option("--backend <backend>", "preview backend id override")
    .option("--out <file>", "write preview output; with --view all, insert each view id before the extension; omission defaults to <input>.<view>.<detail>[.decorators-<mode>][.<backend>].<format> beside the input")
    .option("--dot-out <file>", "internal/debug: also keep the intermediate DOT source for one selected view; incompatible with --view all")
    .option("--force", "write preview output even when error-severity diagnostics are present")
    .option("--diagnostics <format>", "diagnostics format (pretty or json)", "pretty")
    .addHelpText("after", examplesBlock([
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --decorators type,id --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view all --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view all --out ./outcome.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.2/examples/scenario_separation.sdd --diagram all --view scenario_flow --bundle bundle/v0.2/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --backend legacy_graphviz_preview --out ./outcome-legacy.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view outcome_opportunity_map --out ./outcome-opportunity.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view outcome_opportunity_map --backend legacy_graphviz_preview --out ./outcome-opportunity-legacy.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/service_blueprint_slice.sdd --view service_blueprint --out ./blueprint.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/service_blueprint_slice.sdd --view service_blueprint --backend legacy_graphviz_preview --out ./blueprint-legacy.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/place_viewstate_transition.sdd --view ui_contracts --out ./ui-contracts.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/place_viewstate_transition.sdd --view ui_contracts --backend legacy_graphviz_preview --out ./ui-contracts-legacy.svg --bundle bundle/v0.1/manifest.yaml",
      "sdd show bundle/v0.1/examples/outcome_to_ia_trace.sdd --view ia_place_map --format png --out ./outcome.png --bundle bundle/v0.1/manifest.yaml",
      "Some bundle-defined views may appear before they become renderable in the CLI."
    ]))
    .action(async (inputPath, options, command: Command) => {
      if (!options.view && !options.diagram) command.error("error: select --view <view> or --diagram <id>");
      setExitCode(await runShowCommand(deps, inputPath, options));
    });

  program.hook("postAction", () => {
    process.exitCode = commandExitCode;
  });

  return program;
}

function applyExitOverride(command: Command): void {
  command.exitOverride();
  for (const subcommand of command.commands) {
    applyExitOverride(subcommand);
  }
}

export async function runCli(argv: string[] = process.argv, overrides: Partial<CliDeps> = {}): Promise<RunCliResult> {
  const program = createProgram(overrides);
  let exitCode = 0;

  applyExitOverride(program);

  try {
    await program.parseAsync(argv);
    exitCode = typeof process.exitCode === "number" ? process.exitCode : 0;
  } catch (error) {
    if (error instanceof CommanderError) {
      exitCode = typeof error.exitCode === "number" ? error.exitCode : 1;
    } else {
      const deps = withDefaults(overrides);
      deps.stderr(appendLine(error instanceof Error ? error.message : String(error)));
      exitCode = 1;
    }
  } finally {
    process.exitCode = 0;
  }

  return { exitCode };
}
