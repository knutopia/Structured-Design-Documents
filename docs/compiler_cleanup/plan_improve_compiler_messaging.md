# Plan to Improve Compiler Messaging

**Implementation plan for GPT-Sol** · CLI help and documentation · Pending implementation

## Goal

A reader of either `sdd --help` or the Command Line Tools guide can choose the right command on the first try. They can check a `.sdd` file with `sdd validate`, generate diagrams directly with `sdd show`, or use `sdd compile` for an optional JSON export. They understand why a successful export can still leave a broken reference in the design.

GPT-Sol, own the implementation and final review. Apply the user-facing text in this plan verbatim. Preserve punctuation, command names and paragraph breaks. Let Commander wrap terminal lines. Keep any unmentioned copy unchanged. If the source has drifted, locate the named section and compare its meaning before editing. Surface a conflict with the supplied wording instead of inventing replacement copy.

## Scope and evidence

The [homepage](../doc_site/index.md#L33) and [profiles page](../doc_site/profiles/index.md#L37) already reflect the intended distinction. Leave both edits intact. The user removed `docs/doc_site/sdd_cli_tools/index w edits.md`. Keep it deleted. Work only in [the CLI help definitions](../../src/cli/program.ts), [the active guide](../doc_site/sdd_cli_tools/index.md) and the focused tests below.

This task is independent of the [redundant compilation plan](plan_address_redundant_compilation.md). These plans touch different parts of `program.ts` and `cli.spec.ts`. Coordinate edits by function and test name. Do not implement the compilation refactor here or promise a specific number of compiler calls.

| Invariant | Evidence and boundary |
| --- | --- |
| 1. Export is optional. | [Compile](../../src/cli/program.ts#L489) serializes the graph. [Validate](../../src/cli/program.ts#L508) and [show](../../src/cli/program.ts#L958) accept source directly. Preserve the public command name, visibility and input type. |
| 2. Export success does not establish profile compliance. | [Compilation](../../src/compiler/compileSource.ts#L31) includes syntax and [schema](../../bundle/v0.2/core/schema.json) checks. [Graph validation](../../src/validator/validateGraph.ts#L143) enforces further rules, including [reference integrity](../../bundle/v0.2/core/contracts.yaml#L18). [The missing-component test](../../tests/validate.spec.ts#L87) provides the proof case. |
| 3. Graph data and diagnostics have separate purposes. | [Output handling](../../src/cli/program.ts#L322) sends graph JSON to stdout or the requested file. Diagnostics and file announcements go to stderr. The [graph export](../../src/compiler/types.ts#L33) omits source-order and location metadata. Preserve data, messages and exit codes. |
| 4. Examples must work with the selected bundle and preserve existing links. | [Bundle selection](../../src/cli/bundleResolution.ts#L7) honors saved preferences. Pin each new export example to the matching [v0.2 manifest](../../bundle/v0.2/manifest.yaml). The [site config](../doc_site/.vitepress/config.ts#L56) links to the active guide. Keep its route, tabs and heading links usable. |

The [repository instructions](../../AGENTS.md) govern test inputs and scope. This is a wording change. Keep CLI registration order, actions, flags, option defaults, diagnostic codes such as `compile.duplicate_node_id`, the `Validated …` summary, `Wrote …` announcements, JSON serialization, bundle files, snapshots and rendering behavior unchanged. Technical descriptions of the in-memory graph elsewhere can stay as written.

## Exact CLI copy

### Top-level help

Set only the following Commander `.summary()` values. These strings fit the normal 80-column layout.

| Command | Exact summary |
| --- | --- |
| `compile` | Export an SDD document's design graph as JSON |
| `validate` | Check an SDD file against a validation profile |
| `show` | Validate an SDD document and generate diagrams |

In [`globalHelpText()`](../../src/cli/program.ts#L1339), remove the initial `sdd compile` example under `Common flows`. Place the following line last in that group, after the PNG example and before the blank line preceding `Notes`. Preserve its two leading spaces. Retain the other examples in their existing order. This puts export after validation and diagram generation without changing command registration.

```text
  sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml --out ./outcome.json
```

### `sdd compile --help`

Replace the [compile description](../../src/cli/program.ts#L1398) with these three paragraphs. Use two newline characters between paragraphs and no hard wraps inside them.

```text
Compiles the nodes and relationships to JSON. Useful for inspection, comparison or use in another tool.

While `compile` checks syntax and graph structure, it does not apply a validation profile. A file can compile even if a relationship points to a missing node.

Note: both `sdd validate` and `sdd show` read the .sdd file directly and perform their own compilation.
```

Use these option descriptions only on `compile`. Leave the flag syntax, default value and `--bundle` text intact.

| Option | Exact description |
| --- | --- |
| `--out <file>` | write the graph JSON to a file instead of stdout |
| `--diagnostics <format>` | format diagnostics on stderr (pretty or json) |

Replace the two entries passed to `examplesBlock` with the following strings, in order. Let the existing formatter add the heading and indentation.

```text
sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd
sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml --out ./outcome.json
```

### `sdd validate --help`

Replace the [validate description](../../src/cli/program.ts#L1449). Keep its options and examples.

```text
Check an SDD document against the selected validation profile. The report can flag broken references and missing required properties.
```

### `sdd show --help`

Replace the first sentence of the [show description](../../src/cli/program.ts#L1549) so command-specific help also tells readers that validation is included. The complete resulting description is below. Keep all selector, backend, option and example details.

```text
Validate an SDD document and generate SVG or PNG diagrams. Use `--view all` to generate every operational view with visible content after applying render detail. SVG is the default output. `ia_place_map`, `journey_map`, `outcome_opportunity_map`, `service_blueprint`, `scenario_flow`, and `ui_contracts` select staged preview backends by default. Legacy Graphviz preview remains available with `--backend legacy_graphviz_preview`.
```

## Exact website copy

Use [`docs/doc_site/sdd_cli_tools/index.md`](../doc_site/sdd_cli_tools/index.md). Each Markdown block below is literal page content. Omit its outer fence. Keep the existing tabs container, separators and closing marker.

### Introduction and quick start

Replace [the opening paragraph](../doc_site/sdd_cli_tools/index.md#L3) only.

```md
The command-line (CLI) tool `sdd` is the entrypoint for working with `.sdd` files in this repository. Use it to add nodes and relationships, check your SDD against a validation profile, and generate diagrams. If you want to work with the design graph in another tool, you can export it as JSON.
```

Replace [the first paragraph under Fastest Path To A Result](../doc_site/sdd_cli_tools/index.md#L19). Keep the SVG and PNG examples.

```md
For most people, `sdd show` is the right first command. It validates your `.sdd` file and generates a diagram for the view you choose.
```

### Public Commands At A Glance

Keep [the existing heading](../doc_site/sdd_cli_tools/index.md#L46). Replace its body up to the next heading, including the five-command count and the two reminders. The six choices below distinguish the diagram inventory from the graph export.

```md
- `sdd add <document_path>`: create nodes, relationships, and named diagrams, or assign existing content
- `sdd show <input> --view <view>`: create a diagram
- `sdd validate <input>`: check an SDD against a validation profile
- `sdd diagrams <input>`: list the named diagrams in an SDD
- `sdd compile <input>`: export the design graph as JSON for use in another tool
- `sdd defaults show|set|unset`: inspect or manage persistent CLI preferences, including the default bundle version

To edit an SDD without getting an LLM involved, remember `sdd add`.
To make diagrams from SDD, remember `sdd show`.
```

### Show and validate tabs

In the two existing Purpose bullets, preserve the label and replace only the text after it. Leave the remaining bullets, options, examples and decorator guidance intact.

| Tab | Exact text following the label |
| --- | --- |
| [`sdd show`](../doc_site/sdd_cli_tools/index.md#L112) | validate an SDD document and generate one or more diagrams. |
| [`sdd validate`](../doc_site/sdd_cli_tools/index.md#L137) | check an SDD document against the selected validation profile. |

### Compile tab

Replace [the entire compile tab](../doc_site/sdd_cli_tools/index.md#L158) from its marker up to, but excluding, `== sdd defaults`. Keep the inner Bash fences.

````md
== sdd compile
Examples:

```bash
pnpm sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml --out ./outcome.json
```

Without `--out`, the CLI writes the graph to standard output. Use `pnpm --silent` to keep pnpm's own messages out of the JSON when piping it to another tool:

```bash
pnpm --silent sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml
```

- Purpose: export the nodes and relationships in an SDD as JSON.
- Use when: you want to inspect the design graph, compare two versions of a design, or use the graph in another tool.
- Invocation: `pnpm sdd compile <input>`
- Key inputs: an input `.sdd` file.
- Output: JSON to `stdout` by default, or to a file if you use `--out`.

The first example saves the graph in `outcome.json`. The second prints it in the terminal. If you're piping the output to another tool, `--silent` keeps pnpm's own messages out of the JSON. Use `--diagnostics json` if you want the diagnostics on `stderr` in JSON as well.

If you just want to check your SDD or make a diagram, you can skip `sdd compile`. Both `sdd validate` and `sdd show` read your `.sdd` file and compile it for you.

The compiler checks the syntax of your file and the structure of the graph. Say your dashboard refers to a component you haven't defined yet. `sdd compile` can still export that reference. `sdd validate` applies the selected profile and tells you which component is missing.

Keep your `.sdd` file for editing. The compiler sorts the nodes and relationships and leaves your comments out of the JSON.
````

### Suggested Starter Flows

Replace [the structured JSON subsection](../doc_site/sdd_cli_tools/index.md#L251) up to `## Practical Notes`. Keep the explicit ID so existing bookmarks continue to work.

````md
### I Want to Export the Design Graph as JSON {#i-want-structured-json-output}

Use `sdd compile` with `--out` to save the design graph in a file. Here we'll call it `outcome.json`.

```bash
pnpm sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml --out ./outcome.json
```
````

## Test impact and safeguards

The planning baseline at checkout `9422947`, including the user's site edits, passed **124 tests across seven suites**. An in-memory trial of the proposed Commander text exposed one direct conflict in the show help test. The guide trial with the installed VitePress tabs plugin produced all five existing tabs, preserved the JSON heading ID and retained the literal guide strings checked by the decorator and guided-addition suites. These are pre-implementation checks. Repeat them against the actual changes.

| Surface | Risk and required action |
| --- | --- |
| [Show help test](../../tests/cli.spec.ts#L2265) | The assertion for `Preferred preview command for renderable views.` will fail. Replace only that assertion with the one below. Preserve the staged, legacy, hidden-command and `--dot-out` checks. |
| [Root help and examples](../../tests/cli.spec.ts#L2166) | Preserve existing v0.1 show and validate examples, the named v0.2 batch example, fallback wording, section headings and hidden commands. Test ordering inside `Common flows` only. Commander lists registered commands separately. |
| [Usage errors](../../tests/cli.spec.ts#L501) and [settings](../../tests/cliDefaults.spec.ts#L128) | Preserve exact error hints such as `Run 'sdd compile --help' for usage.` and profile precedence. Keep `--profile` unavailable on `compile`. |
| [Decorator documentation](../../tests/cliDecoratorDocs.spec.ts#L7) and [guided addition documentation](../../tests/guidedAdditionPublishedDocs.spec.ts#L33) | Keep the filename template, decorator examples and addition instructions intact. Avoid wording that suggests `sdd add` takes a view selector. Check Markdown tab boundaries after replacing the compile block. |
| [Output and diagnostics](../../src/cli/program.ts#L322) | Never print the new explanatory prose during normal command execution. JSON consumers depend on clean stdout. With `--out`, a plain file announcement can still appear on stderr even with JSON diagnostics. |

Use this assertion for the new show opening. Normalize display whitespace so wrapping cannot break the test.

```ts
expect(help.replace(/\s+/g, " ")).toContain("Validate an SDD document and generate SVG or PNG diagrams.")
```

### Add focused coverage

Extend `tests/cli.spec.ts` for command behavior and use a new `tests/cliCompilerMessaging.spec.ts` for the guide. Keep each test focused on its own observable result.

1. Capture root and per-command help via `outputHelp()` or `runCli` with fresh output buffers. `helpInformation()` alone omits appended examples. Normalize wrapping for prose. Check all three summaries, the optional export explanation, the missing-node example, direct source input and the distinction between graph output and diagnostics. In the common-flow section require the examples to be present before comparing positions. Check that export follows both validation and show.
2. Verify help via `sdd help compile` and `sdd compile --help`. Confirm the two compile examples use matching v0.2 input and manifest paths. Check actual options for the absence of `--profile`. Avoid full help snapshots or assertions tied to terminal width.
3. Use real compilation and validation with the small constructed missing-component input from the [existing validator test](../../tests/validate.spec.ts#L87). Supply an explicit v0.2 bundle and capture both streams. Expect `compile` to exit 0 with parseable graph JSON containing the unresolved edge. Expect `validate --profile simple` to exit 1 with `validate.referential_integrity`. Also check `--out` with an in-memory writer and the existing successful validation summary on a valid canonical input. Reuse existing coverage where it already proves a result.
4. Read the active guide as UTF-8 text. Scope assertions to the compile tab and the starter subsection. Check the optional export, the limits of successful compilation, the direct commands, file and pipe examples, and the preserved heading ID. Read only static prose from the site. Use [approved test inputs](../../tests/testDocumentInputs.spec.ts) for execution, never an example path extracted from a documentation page.

## Execution and review

GPT-Sol owns integration. Work solo unless a bounded assignment is useful. Give GPT-Terra the exact copy above, the scope and the relevant checks. Keep one writer per file. Any delegated review should return file locations, evidence and unresolved discrepancies.

| Phase | GPT-Sol | Optional GPT-Terra assignment |
| --- | --- | --- |
| 1. Confirm baseline | Record working-tree changes. Check both user-edited pages and the deletion. Build, capture help and run the seven existing suites. Identify pre-existing failures separately. | Review help assertions, option handling and guide dependencies without editing. |
| 2. Update CLI | Add the focused CLI assertions and demonstrate the wording gap on the old help. Apply the exact copy, realign the one obsolete assertion and inspect rendered help. Verify the missing-reference case and unchanged streams. | Independently compare the before and after help, including line wrapping and examples. |
| 3. Update the guide | Apply the Markdown blocks and guide tests. Check that the JSON section still has its old anchor and that the adjacent tabs render correctly. | If delegated, own only the active guide and its new test. Copy the supplied wording exactly. |
| 4. Verify | Review the diff, compare copy and runtime behavior with invariants 1–4, run all checks and report remaining risk. | Read-only review of the final diff and test evidence. |

### Verification commands

Use Node 22 in WSL from the repository root. Run this baseline before editing. Repeat it after implementation with the new guide test included. Building first refreshes both the CLI and the declarations read by the published-docs tests.

```bash
git status --short
TMPDIR=/tmp pnpm run build
TMPDIR=/tmp pnpm exec vitest run \
  tests/cli.spec.ts tests/cliDefaults.spec.ts tests/cliDecoratorDocs.spec.ts \
  tests/guidedAdditionPublishedDocs.spec.ts tests/compile.spec.ts \
  tests/validate.spec.ts tests/testDocumentInputs.spec.ts
TMPDIR=/tmp pnpm --silent sdd --help
TMPDIR=/tmp pnpm --silent sdd compile --help
TMPDIR=/tmp pnpm --silent sdd help compile
TMPDIR=/tmp pnpm --silent sdd validate --help
TMPDIR=/tmp pnpm --silent sdd show --help
```

After editing, verify the pipe example, the new test, the site and the full suite. Use an isolated temporary directory for the file-output example so an existing `outcome.json` is never overwritten.

```bash
set -o pipefail
TMPDIR=/tmp pnpm --silent sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml | \
  node -e 'const g = JSON.parse(require("node:fs").readFileSync(0, "utf8")); if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) process.exit(1)'
TMPDIR=/tmp pnpm exec vitest run tests/cliCompilerMessaging.spec.ts
TMPDIR=/tmp pnpm run docs:build
TMPDIR=/tmp pnpm test
git diff --check
git status --short
```

Inspect the built Command Line Tools page. Confirm five usable reference tabs, six entries at a glance, intact code blocks and the `#i-want-structured-json-output` link. The [site build](../../package.json#L29) can regenerate font assets. Review any resulting changes separately and exclude unrelated generated files from the patch. Preserve all pre-existing user changes.

**Completion criteria.** Report the copy applied, the assertion replaced, new coverage, built-page checks, commands run and any failures. Require the agreed wording, working examples, preserved links and unchanged runtime behavior. If a check fails, identify the affected invariant and leave it open until resolved. Do not weaken unrelated assertions or regenerate goldens to make the wording change pass.
