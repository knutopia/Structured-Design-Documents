# Plan: Address Redundant Compilation

"Compile each named diagram request once"

**Implementation plan for GPT-Sol · CLI toolchain · Investigation complete, correction pending**

GPT-Sol, you own the correction and final review. Audit existing coverage and reproduce the extra compilation before editing production code. Begin the correction with `sdd show --diagram DG-001` and reuse the compilation that identifies the diagram's view. Once that case passes, apply the same correction to the internal `sdd render --diagram` command. Keep each change small enough to test independently. Optional GPT-Terra assignments are in [the execution plan](#execution-plan).

**Acceptance target.** For each successful single named request, reduce two parses and two compilations to one of each. Keep one full-document profile validation. Preserve the exact CLI output, diagnostics, exit status and artifacts. A request rejected earlier must still stop at the same point. No change to the SDD language, CLI interface or diagram appearance is intended.

## Authority and invariants

| Invariant | Source and role |
| --- | --- |
| **1.** Let the loaded bundle determine whether named diagrams are supported, their types, membership, validation rules and defaults. Retain combined views for both shipped versions. | Machine authority lies in the [v0.2 manifest](../../bundle/v0.2/manifest.yaml), [membership contract](../../bundle/v0.2/core/contracts.yaml#L3), [view definitions](../../bundle/v0.2/core/views.yaml#L2806) and [v0.1 manifest](../../bundle/v0.1/manifest.yaml). No bundle edit is required. |
| **2.** Validate the entire document before rendering. Keep selection of exact edge occurrences, assigned nodes and endpoints. Invalid membership anywhere blocks rendering even with `--force`. | [Named diagram semantics](../../definitions/v0.2/diagram_separation.md#L47) explain the bundle. [Selection](../../src/diagrams/resolveDiagrams.ts#L152) and [projection](../../src/projector/projectView.ts#L47) implement it. |
| **3.** Preserve source identity, ordering, diagnostic locations, the projection boundary, staged SVG and derived PNG, and existing legacy outputs. | [Repository guardrails](../../AGENTS.md), [compiler metadata](../../src/compiler/types.ts#L55) and [source ordering](../../src/compiler/authorOrder.ts). |
| **4.** Preserve which error wins, which operations run, and which files are written. Named singles, combined views and batches have different behavior. | [CLI control flow](../../src/cli/program.ts#L958) and [existing named CLI tests](../../tests/diagramSeparationCli.spec.ts) define the compatibility baseline. |
| **5.** Demonstrate the reduction with real calls and unchanged results. Keep snapshots, goldens and the rendered corpus untouched. | The [scenario example](../../bundle/v0.2/examples/scenario_separation.sdd) and its existing output are the proof case. [Compiler snapshots](../../tests/compile.spec.ts) check stability. There is no new visual exemplar. |

## What the compiler contributes

The CLI reads `.sdd` text once through [`prepareContext`](../../src/cli/program.ts#L479). [`compileSource`](../../src/compiler/compileSource.ts#L31) parses it, checks diagram properties, builds a graph, sorts nodes, edges and properties, and checks the graph against the [bundle schema](../../bundle/v0.2/core/schema.json) with Ajv. It returns a `CompileResult` containing diagnostics and, on success, a `CompiledGraph`. Each extra call repeats this work, including creation of the schema validator.

[`validateGraph`](../../src/validator/validateGraph.ts#L143) applies the selected profile and relationship rules to that graph. Schema conformance alone cannot establish, for example, that a referenced component exists. [The missing-component test](../../tests/validate.spec.ts#L87) compiles successfully and then identifies the offending source line during validation.

| Command | Use of the compilation |
| --- | --- |
| [`sdd compile`](../../src/cli/program.ts#L489) | Serializes the graph to canonical JSON for stdout or `--out`. Useful for inspection, integration and regression comparisons. |
| [`sdd validate`](../../src/cli/program.ts#L508) | Passes the graph directly to `validateGraph`. |
| [`sdd diagrams`](../../src/cli/program.ts#L1114) | Resolves memberships and inventories. Its JSON output describes discovery. It does not run the full profile validator. |
| `sdd show` and internal `sdd render` | Use in-memory graph objects to validate, project and render. Neither shells out to `sdd compile` or `sdd validate`. |

The duplicate work occurs **inside one invocation**. A separate `sdd validate` followed by `sdd show` starts two independent operations. Preserve that independence. Keep the JSON export intact. A JSON round trip would lose source paths, spans and author ordering held in weak maps, and could break graph-specific edge references.

## Measured baseline

The baseline was measured against the existing CLI build in WSL with Node 22.17.0 at checkout `9422947`, using the v0.2 scenario example, `simple` profile, `compact` detail and no decorators where applicable. The [probe](#reproduce-the-counts-and-compare-outputs) calls `runCli` with real processing and captures output in memory. Rebuild and repeat on the implementation checkout before editing. These are function counts, with no elapsed-time claim.

Each triple is **parseSource / compileSource / validateGraph**. The last column records the original exit code and output. Only the five bold entries should change counts.

| Arguments after `sdd`, input path omitted | Measured | Target | Exit and output |
| --- | --- | --- | --- |
| `compile` | 1/1/0 | 1/1/0 | 0, graph JSON |
| `validate` | 1/1/1 | 1/1/1 | 0, summary |
| `diagrams --json` | 1/1/0 | 1/1/0 | 0, inventory |
| `show --view scenario_flow` | 1/1/1 | 1/1/1 | 0, one SVG |
| `show --diagram DG-001` | **2/2/1** | 1/1/1 | 0, one SVG |
| `show --diagram DG-001 --view scenario_flow` | **2/2/1** | 1/1/1 | 0, same SVG |
| `show --diagram DG-001 --format png` | **2/2/1** | 1/1/1 | 0, one PNG |
| `show --view all` | 1/1/1 | 1/1/1 | 0, one applicable combined SVG |
| `show --diagram all` | 1/1/1 | 1/1/1 | 0, three named SVGs |
| `show --diagram all --view scenario_flow` | 1/1/1 | 1/1/1 | 0, three named SVGs |
| `render --view scenario_flow --format dot` | 1/1/1 | 1/1/1 | 0, DOT on stdout |
| `render --diagram DG-001 --format dot` | **2/2/1** | 1/1/1 | 0, DOT on stdout |
| `render --diagram DG-001 --format mermaid` | **2/2/1** | 1/1/1 | 0, Mermaid on stdout |
| `show --diagram DG-999` | 1/1/0 | 1/1/0 | 1, unknown diagram |
| `show --diagram DG-001 --view journey_map` | 1/1/0 | 1/1/0 | 1, mismatched type |
| `show --diagram DG-001 --format bogus` | 1/1/0 | 1/1/0 | 2, unsupported format |
| `show --view all --diagram DG-001` | 0/0/0 | 0/0/0 | 2, conflicting selectors |

## Why the second compile happens

For a single named diagram the CLI needs the declared view to check renderer support and build the output path. An explicit `--view` is an assertion about that declaration. Both forms need diagram resolution.

```text
show --diagram DG-001
  runShowCommand
    compileSource(input, bundle)                 first result
    resolveDiagramSelection(graph, bundle, …)    infer or check view
    check format, backend and output choices
    renderSourcePreview(input, bundle, …)        receives source again
      compileSource(input, bundle)               second result
      validateGraph(graph, bundle, profile)
      renderCompiledGraphPreview(…)              project, prepare, render
```

- **Preview.** [First compile](../../src/cli/program.ts#L1027) → [source call](../../src/cli/program.ts#L1074) → [second compile and validation](../../src/renderer/previewWorkflow.ts#L350).
- **Legacy text.** [First compile](../../src/cli/program.ts#L562) → [source call](../../src/cli/program.ts#L580) → [second compile and validation](../../src/renderer/renderView.ts#L141). This covers DOT and Mermaid.
- **Combined single view.** There is no named selection branch. The renderer receives source and compiles once.
- **Batches.** [`runShowAllCommand`](../../src/cli/program.ts#L730) uses `namedCompile ?? deps.compileSource(…)` and complementary validation branches. It passes the resulting graph to each preparation and render. The two call sites are mutually exclusive. Leave this path alone.

[Membership resolution](../../src/diagrams/resolveDiagrams.ts#L39) can also run during selection, [profile validation](../../src/validator/ruleExecutors.ts#L709) and projection. It can issue diagnostics with a `validate` stage even when the profile validator never runs. Count actual function calls. Keep these checks and their existing diagnostic multiplicity.

## Recommended correction

**Keep the first compilation and resume the existing renderer workflow at the point where it needs a compile result.** Preserve the current order of operations. Moving profile validation ahead of selector and format checks would run validation for an unknown diagram, mismatched view or unsupported format and could change which diagnostic appears first. Removing the first compilation would force the CLI to infer the view another way.

### Carry the result through the named branch

1. In `runShowCommand` and later `runRenderText`, retain the successful `CompileResult` together with its source path and loaded bundle. Use a local variable scoped to that invocation. Keep the existing returns for a missing graph, compile errors, selection errors and unsupported capabilities. Preserve the original diagnostic payload on each return.
2. Keep `resolveDiagramSelection` on the **full original graph**. Carry the resolved view ID and requested diagram ID alongside the existing options. The selected nodes and edges only become the drawing subset inside projection.
3. At the current render call, use an internal entry point accepting the retained compilation for the named case. Keep the current source entry point for the combined case. Both must use the same validation, rendering and result assembly within their respective renderer.
4. Let each existing CLI writer handle notes, diagnostics, filenames and output just as it does now. On success the renderer incorporates the first compilation's diagnostics once. Avoid separately printing successful preflight warnings or merging the selector's warnings a second time.

### Share the renderer logic without widening the public API

Use this as a design sketch. Names are suggestions. Keep the existing three-argument `renderSourcePreview` and `renderSource` signatures and retain async preview versus synchronous text behavior.

```text
renderSourcePreview(input, bundle, options)
  → preview workflow(input.path, bundle, options, () => compileSource(input, bundle))

renderPreviewFromCompilation(context, options)
  → preview workflow(context.path, context.bundle, options, () => context.result)

private preview workflow(path, bundle, options, obtainResult)
  → existing profile, detail, view and capability checks
  → result = obtainResult()                      exactly once at old compile site
  → existing graph and diagnostic checks
  → validateGraph(result.graph, bundle, profile)  full document
  → renderCompiledGraphPreview(…)
  → existing diagnostics and artifact policy
```

Extract the existing body locally in [previewWorkflow.ts](../../src/renderer/previewWorkflow.ts#L322). The callback keeps compilation lazy for source callers, including early rejection of an invalid render detail. In [renderView.ts](../../src/renderer/renderView.ts#L122), apply the same pattern with a synchronous `renderTextFromCompilation` and the existing `renderCompiledGraphText` call. Keep each workflow's specific option checks and return shape. Do not build a universal renderer abstraction.

Use a narrow internal context such as `{ path: string, bundle: Bundle, result: CompileResult }`. Construct it only from the current call. Preserve object identity for the graph, its nodes and its edges. Supply either the retained result or a source compilation, with no retry or fallback to recompilation. Add the two internal functions to [`CliDeps`](../../src/cli/program.ts#L204) and [`createDefaultDeps`](../../src/cli/program.ts#L267) in their respective phases. Check typed dependency fixtures. Keep the [package exports](../../src/index.ts) unchanged.

**Critical boundary.** [`renderCompiledGraphPreview`](../../src/renderer/previewWorkflow.ts#L308) and [`renderCompiledGraphText`](../../src/renderer/renderView.ts#L78) assume their caller has handled validation. Jumping straight to them from selection would skip the profile check. Copying validation and error assembly into the CLI would give the two callers separate policies to maintain. Keep that responsibility in the existing renderer workflows.

## Blast radius and safeguards

| Surface | Risk to check | Safeguard |
| --- | --- | --- |
| Argument handling and [settings](../../src/cli/profileResolution.ts) | Different failure order, ignored profile, changed file identity | Keep manual overrides, saved preferences and bundle fallbacks. Forward profile, detail, decorators, format, backend and force exactly where currently supported. Preserve inferred and asserted views. |
| Full-document validation | Drawing a valid subset of an invalid design | Pass the same full graph to selection, validation and `projectView`. Reject a profile error outside the selected diagram before rendering. Preserve the earlier membership error path. |
| Source fidelity and warnings | Losing the original file, span, order, rule ID or edge occurrence, or printing warnings twice | Retain the complete result. Compare pretty and JSON diagnostics including order and counts. Avoid cloning, serializing or globally deduplicating diagnostics. |
| Preview output | Changed title, branch labels, filenames, artifact bytes or force behavior | Compare SVG and PNG on the same system. Check explicit `--out`, automatic names and legacy `--dot-out`. Preserve the named empty-target failure, renderer exceptions and backend installation hints. |
| Legacy text and wrappers | Changed stdout, trailing LF, DOT naming or Mermaid content | Compare both formats and file output. Keep [`dot` and `mmd`](../../src/cli/program.ts#L1505) on their existing view-only path. |
| Batch behavior | Compiling per target, losing successful outputs or treating empty drafts differently | Retain combined, named and filtered batch tests, sorting, no-match behavior, empty skips and partial backend failures. |
| Other source callers | A public call might stop compiling, validate twice or require CLI state | Exercise standalone source APIs, [example generation](../../src/examples/generateRenderedExamples.ts#L376) and both bundles. Keep the generator and all callers outside the two CLI branches unchanged. |
| Process lifetime | A later invocation could receive a stale graph or use a different bundle | Keep all reuse local. Test two calls in the same process with changed text at the same path. Avoid persistent or module-level caches. |

Limit production edits to `src/cli/program.ts`, `src/renderer/previewWorkflow.ts` and `src/renderer/renderView.ts` under this design. Leave parsing, compilation, validation rules, selection, projection, rendering backends, defaults, and artifact naming implementations unchanged. The remaining edits should be tests. If a broader change appears necessary, identify the specific failing invariant before expanding scope.

## Execution plan

GPT-Sol owns the shared files, test coverage decisions and final verdict. Work solo by default. If useful, give GPT-Terra a bounded assignment below with the checkout, invariant numbers and proof case. Keep one writer per file. Ask for evidence by test name, command and result.

| Phase | GPT-Sol action and condition for proceeding | Optional GPT-Terra assignment |
| --- | --- | --- |
| 1. Establish the baseline | Record the revision and working tree. Build, run the probe and retain its output. Confirm the named SVG case is 2/2/1. Run the existing focused suites before any edits and record pre-existing failures. | Trace selectors, renderer imports and diagnostic branches independently. |
| 2. Audit and realign existing coverage | Complete the [coverage audit](#coverage-audit-before-production-edits). Identify affected assertions, fixture changes and gaps. Make behavior-preserving test edits first. Defer removal of any assertion until its replacement is proven. Require the existing controls to pass on unchanged production code. | Inventory mocks and potential duplicates, read-only. Supply the test name, current observation, risk and proposed disposition. |
| 3. Prove the regression | Add the focused call-count tests. On unchanged production code, observe 2/2/1 against the 1/1/1 target for all five affected cases. Verify the controls and the expected artifact or text for each. Keep this failing evidence. | Own only the new `tests/cliCompilation.spec.ts` if delegated. Report the actual failures and passing controls. |
| 4. Correct preview | Start with `DG-001`. Apply preview-specific fixture changes with the new entry point. Require 1/1/1 and unchanged output for named SVG and PNG. Check errors, force and batch controls. Only the two named text count failures should remain. | Review preview coverage against invariants 1–5 without editing. |
| 5. Correct legacy text | Apply the proven pattern to named DOT and Mermaid, updating only affected text assertions. Require 1/1/1 and unchanged text. Run wrapper and standalone API checks. | Check stdout, file parity and legacy format coverage independently. |
| 6. Review coverage and results | Rebuild, repeat all 17 probe cases, run the focused and full suites, then complete the [coverage review](#coverage-review-after-implementation). Require five count changes, twelve unchanged controls and zero output changes. | Compare both probe transcripts and audit the test diff for lost assertions or coverage gaps. |

After each phase report satisfied and violated invariants, test evidence and whether to proceed. The phase 3 failures demonstrate the original defect. Any other unexpected failure requires investigation before moving on. Keep the preview and text edits separable so the affected change can be backed out without discarding baseline tests or unrelated work. Keep snapshots and goldens unchanged.

### Coverage audit before production edits

Use the map below as a starting inventory. Recheck it against the implementation checkout. Inspect test bodies, imported fixtures, dependency factories and the production calls they intercept. Search for `runCli`, `CliDeps`, `compileSource`, `validateGraph`, the source and compiled renderer functions, and `--diagram` across `tests/`. Follow shared test utilities as well.

Record each affected case in the implementation report with **file and test name, invariant, current assertion, real or mocked boundary, keep/change/add/consolidate decision, reason and replacement evidence**. Mark changes that depend on new entry points for phases 4 or 5. Avoid adding mock-only APIs to production to make a test pass.

| Invariants and behavior | Existing evidence | Required coverage decision |
| --- | --- | --- |
| 1, 4 · bundle support, settings and option forwarding | [CLI defaults](../../tests/cliDefaults.spec.ts#L67) use a synthetic empty graph. [Profile consumers](../../tests/cli.spec.ts#L554) inspect the source renderers' third argument for view-only calls. | **Keep** the combined-view and wrapper assertions. **Add** named cases using real v0.2 input for saved and explicit profile/detail settings, plus preview decorators. Verify the effective profile at validation and the detail and decorators in output. Retain [bundle capability tests](../../tests/diagramMembership.spec.ts#L201) and v0.1 rejection. |
| 2, 4 · full-document validation and failure order | [Named rejection and force tests](../../tests/diagramSeparationCli.spec.ts#L236) cover selector and membership failures. [The missing component](../../tests/validate.spec.ts#L87) exercises the validator directly. | **Extend** the CLI proof with a profile-only error outside the selected diagram. Distinguish one full validation from an earlier selector failure with zero validations. Assert exit status, location, no projection and no writes. |
| 3, 4 · diagnostic formatting and backend suppression | [The Graphviz failure test](../../tests/cli.spec.ts#L1626) stubs the entire preview call, then checks `deps.renderPreviewArtifact`. The real [preview workflow](../../src/renderer/previewWorkflow.ts#L259) imports the backend function directly. | **Realign** the test name and assertions around diagnostic grouping, the single hint, exit status and write suppression. Replace the ineffective backend assertion once a separate test exercises real validation with the backend boundary observed. See the positive control below. |
| 2, 3 · drawing identity and output | [Named SVG and text](../../tests/diagramSeparationCli.spec.ts#L76), [occurrence selection](../../tests/diagramSeparationProjection.spec.ts#L79), [view artifacts](../../tests/diagramSeparationViews.spec.ts#L31) and [source order](../../tests/render_source_order.spec.ts#L13) exercise different properties. | **Keep** titles, labels, inclusion and exclusion, edge identity, ordering, filenames and text checks. **Add** same-object assertions at validation and projection. Existing [serialized API comparisons](../../tests/iaPlaceMapHardeningPublic.spec.ts#L50) cover a different contract and should remain. |
| 4, 5 · batch reuse and early exits | [Combined batch](../../tests/cli.spec.ts#L749) uses mocked preparation and rendering. [Filtered named batch](../../tests/diagramSeparationCli.spec.ts#L138) wraps real functions and verifies target order. | **Keep both** for distinct guarantees. Supplement with module-level counts for real combined, named and filtered batches. Preserve partial success, empty-target treatment and the [pre-compile backend rejection](../../tests/cli.spec.ts#L838). |
| 3, 5 · standalone renderer callers | [Preview tests](../../tests/previewWorkflow.spec.ts#L29), [DOT](../../tests/render_dot.spec.ts), [Mermaid](../../tests/render_mermaid.spec.ts) and [generator tests](../../tests/generateRenderedExamples.spec.ts#L102) call the existing workflows. | **Keep** their source entry points and observable results. **Add** direct valid source cases for both workflows with 1/1/1, and invalid detail cases with 0/0/0. Confirm the new internal entry points add zero compilations when given a result and still validate once. |
| 5 · duplicate compilation and invocation isolation | [Named output tests](../../tests/diagramSeparationCli.spec.ts#L105) can pass with two compilations. CLI dependency spies cannot see direct renderer imports. | **Add** `tests/cliCompilation.spec.ts` for real counts, graph reuse and fresh input on successive invocations. Use the five affected cases and twelve controls in the baseline as the independent built-CLI check. |

**Decide which assertions should move.** Preserve assertions on user-visible behavior. Where a named test inspects `renderSourcePreview` or `renderSource` solely to check option forwarding, move that observation to the named entry point or the resulting artifact. Keep the original observation for view-only commands. Update typed fixtures only where needed. Avoid assertions accepting either renderer indiscriminately. A named test must catch an accidental return to the source path.

**Decide which tests can be consolidated.** Compare the input, command path, failure being detected and observed result. Parameterize repeated setups when every distinct assertion survives. Keep cases that distinguish stages, formats or selectors. Remove an obsolete assertion only after identifying its replacement and demonstrating that the replacement catches the fault. Record the old and new test names. No entire suite or test case is scheduled for deletion by default.

### Regression tests that can detect the defect

Reuse the invocation approach in [diagramSeparationCli.spec.ts](../../tests/diagramSeparationCli.spec.ts#L39) with real renderers and in-memory writes. That harness selects `detailed` by default. Use `compact` for the baseline cases and retain existing detailed coverage. Use the canonical scenario document or [test-owned fixture](../../tests/fixtures/diagram-separation/scenario_named.sdd). Keep constructed error inputs small.

**Count at the module boundary.** In an isolated Vitest file, wrap the actual exports of `parser/parseSource`, `compiler/compileSource`, `validator/validateGraph` and `projector/projectView` with call-through spies before importing the CLI. A hoisted `vi.mock` factory can use `importOriginal` and `vi.fn(actual.compileSource)`. Keep other exports intact. Clear counts after setup and between invocations. Restore overrides between cases. Leave the source and compiled rendering workflows real.

1. Assert the three counts as a single tuple so failures show both extra calls. On a successful request, check the intended artifact or text was produced. Once reuse lands, compare the graph returned by the first compilation with the first argument to both `validateGraph` and `projectView` by reference. Deep equality would miss reconstruction. For direct compiled-entry tests, create the result before clearing counters and measure only the subsequent call.
2. **Prove the backend spy works.** In a separate validation test, select a supported legacy preview backend explicitly and intercept `renderPreviewArtifact` in its owning module. Only this final backend may return a test artifact. Demonstrate that a valid request reaches it once. Repeat with a profile-only error and require zero calls. Keep this stub out of the call-count and artifact parity tests.
3. For that error, append an unassigned node with an unresolved, unassigned edge to a valid named document. Require selection to succeed and validation to block rendering even under `--force`. Separately test invalid membership outside the target, malformed source, duplicate IDs and a bad selector combined with a profile violation. Preserve precedence and the counts for early exits.
4. Check warning propagation on success, an empty draft and a renderer failure in pretty and JSON modes. A test wrapper can append one sentinel warning to a real successful compile result. Expect one copy on stderr. Check that the single empty target still fails and the named batch still skips it.
5. Invoke the CLI twice in one process using the same path and different valid text. Each invocation must compile once and use a fresh graph. Assert the changed title or label appears only in the second result. Keep the existing `DG-002` “Node pivot” branch exclusions intact.

### Coverage review after implementation

- Revisit every phase 2 inventory entry. Record actual test names, final assertions and results. Map each of invariants 1–5 to passing tests. Identify any remaining untested branch or pre-existing failure explicitly.
- Compare the before and after test diff. Check for removed assertions, weaker matchers, skipped cases, mocked-out work, updated snapshots and duplicate cases. Require a documented replacement for each retired check. Confirm that cases intended for production execution still use the real compiler, validator and renderer.
- Compare the original failing tests with the final runs. Verify that all five affected cases now pass and both the valid and invalid backend controls are meaningful. Cross-check Vitest counts against the independent built-CLI probe. Investigate any disagreement, even if every suite passes.
- Review exit codes, output digests and write counts for all 17 rows, plus diagnostics and graph identity in the focused tests. Leave the correction open if any invariant lacks evidence, a failure is masked or the coverage map is incomplete.

### Verification commands

Run from the repository root in WSL with Node 22 and the repository's pnpm version. Rebuild before both probe captures because the probe imports `dist/`. Run these existing suites before changing tests, after phase 2 and again after both corrections.

```bash
TMPDIR=/tmp pnpm run build
TMPDIR=/tmp pnpm exec vitest run \
  tests/cli.spec.ts tests/cliDefaults.spec.ts tests/diagramSeparationCli.spec.ts \
  tests/diagramMembership.spec.ts tests/diagramSeparationProjection.spec.ts \
  tests/diagramSeparationViews.spec.ts tests/iaPlaceMapHardeningPublic.spec.ts \
  tests/previewWorkflow.spec.ts tests/previewArtifactPaths.spec.ts \
  tests/render_dot.spec.ts tests/render_mermaid.spec.ts tests/render_source_order.spec.ts \
  tests/compile.spec.ts tests/validate.spec.ts tests/generateRenderedExamples.spec.ts \
  tests/testDocumentInputs.spec.ts
```

In phase 3, run the new file on its own to capture the expected failures. Repeat after each correction to track which paths still compile twice.

```bash
TMPDIR=/tmp pnpm exec vitest run tests/cliCompilation.spec.ts
```

In phase 6, also run the complete suite and inspect the test diff, including any new files listed by `git status`.

```bash
TMPDIR=/tmp pnpm test
git diff -- tests/
git diff --check
git status --short
```

Use `TMPDIR=/tmp pnpm run check:graphviz` to diagnose legacy Graphviz preview dependencies if needed. Record any unavailable checks explicitly. A blocked legacy check leaves that part of compatibility unverified.

### Reproduce the counts and compare outputs

Run this block once before implementation and once after rebuilding the corrected checkout. Keep both transcripts in the same environment and working directory. Each line reports arguments, the three call counts, exit status, file write count and a SHA-256 digest of the exit status, stdout, stderr, ordered output paths and file contents. The counters are excluded from the digest. Zero writes can still mean text was emitted on stdout.

```bash
TMPDIR=/tmp node --input-type=module <<'NODE'
import { createHash } from 'node:crypto'
import { Session } from 'node:inspector/promises'
import { runCli } from './dist/cli/program.js'

const session = new Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
const count = ['parseSource', 'compileSource', 'validateGraph']
const cases = [
  'compile', 'validate', 'diagrams --json',
  'show --view scenario_flow', 'show --diagram DG-001',
  'show --diagram DG-001 --view scenario_flow',
  'show --diagram DG-001 --format png',
  'show --view all', 'show --diagram all', 'show --diagram all --view scenario_flow',
  'render --view scenario_flow --format dot',
  'render --diagram DG-001 --format dot', 'render --diagram DG-001 --format mermaid',
  'show --diagram DG-999', 'show --diagram DG-001 --view journey_map',
  'show --diagram DG-001 --format bogus', 'show --view all --diagram DG-001'
]
for (const args of cases) {
  const [cmd, ...flags] = args.split(' ')
  const input = 'bundle/v0.2/examples/scenario_separation.sdd'
  const opts = ['--bundle', 'bundle/v0.2/manifest.yaml']
  if (cmd !== 'compile' && cmd !== 'diagrams') opts.push('--profile', 'simple')
  if (cmd === 'render' || cmd === 'show') opts.push('--detail', 'compact')
  if (cmd === 'show') opts.push('--decorators', 'none')
  const files = []
  let stdout = '', stderr = ''
  const hash = value => createHash('sha256').update(value).digest('hex')
  const write = async (path, content) => { files.push([path, hash(content)]) }
  const { exitCode } = await runCli(['node', 'sdd', cmd, input, ...opts, ...flags], {
    writeTextFile: write, writeBinaryFile: write, stdout: s => { stdout += s }, stderr: s => { stderr += s }
  })
  const { result } = await session.post('Profiler.takePreciseCoverage')
  const functions = result.filter(s => s.url.includes('/dist/')).flatMap(s => s.functions)
  const calls = count.map(name => functions.filter(f => f.functionName === name)
    .reduce((n, f) => n + f.ranges[0].count, 0))
  const digest = hash(JSON.stringify({ exitCode, stdout, stderr, files }))
  console.log(args, calls.join('/'), 'exit', exitCode, 'writes', files.length, digest)
}
await session.post('Profiler.stopPreciseCoverage')
session.disconnect()
NODE
```

Each coverage sample resets V8's counters for the next invocation. The probe prints results for inspection and does not assert success. Compare rows by arguments. Paths and diagnostics can contain absolute locations, so hashes are local comparisons. If a digest differs, inspect the captured streams, paths and bytes for that case. Do not normalize away an unexplained difference.

### Final handoff

GPT-Sol, include the completed coverage map, retained and changed assertions, any consolidations and their replacements, before and after triples, output comparison, test results, changed files and remaining risks. Mark the correction complete only when the five affected rows read 1/1/1, all controls and outputs match, the compatibility checks pass and every invariant has evidence. A lower compile count achieved by skipping validation or changing the selected drawing fails acceptance.
