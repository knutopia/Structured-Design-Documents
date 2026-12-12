# SDD Command Line Tools

The command-line (CLI) tool `sdd` is the entrypoint for working with `.sdd` files in this repository. It guides additions, validates documents against profiles, compiles documents into canonical JSON, and generates diagrams.

(This is different from `sdd-helper`. `sdd` is the normal tool for people running straightforward CLI workflows. `sdd-helper` is the JSON-first tool for automation and structured mutation flows.)

## If You Are New To The Command Line

You do not need to learn the whole terminal to use the `sdd` CLI tool. You can copy and paste the example commands exactly.

- When you see `<input>`, it means “the path to your `.sdd` file”.
- When you use `--out`, you are choosing where the generated file should be written.
- If you omit `--out` with `sdd show`, the preview file is written beside the input file as `<source>.<view>.<detail>[.decorators-<mode>][.<backend>].<format>`.

If you want a visual result quickly, start with the next section and use the commands as written.

## Fastest Path To A Result

For most people, `sdd show` is the right first command. It compiles an SDD document, validates it, and generates a preview artifact for a chosen view.

SVG quick-start:

```bash
pnpm sdd show bundle/v0.2/examples/outcome_to_ia_trace.sdd --view ia_place_map --out ./outcome.svg
```

PNG quick-start:

```bash
pnpm sdd show bundle/v0.2/examples/outcome_to_ia_trace.sdd --view ia_place_map --format png --out ./outcome.png
```

(Inside this repository, use `pnpm sdd ...`; if the binary is on your `PATH`, the equivalent `sdd ...` commands work too.)

What to expect:

- `sdd show` renders a diagram.
- SVG is the default output format.
- PNG is available with `--format png`.
- `simple` is the default validation profile.
- `compact` is the default render detail.
- `none` is the default node decorator mode.

For what it's worth, the [profile](../profiles.md) determines how much the completeness of an SDD is checked. The render detail determines how much detail is shown in the diagram.

## Public Commands At A Glance

Five most relevant subcommands:

- `sdd add <document_path>`: create nodes, relationships, and named diagrams, or assign existing content
- `sdd show <input> --view <view>`: create a diagram
- `sdd validate <input>`: check that the SDD is self-consistent
- `sdd compile <input>`: create json from an SDD
- `sdd defaults show|set|unset`: inspect or manage persistent CLI preferences, including the default bundle version

To edit an SDD without getting an LLM involved, remember `sdd add`.
To make diagrams from SDD, remember `sdd show`.

## Command Reference

:::tabs

== sdd add
Examples:

```bash
pnpm sdd add docs/doc_site/small_app_example/small_app.sdd
pnpm sdd add name_of_a_nonexistent_file.sdd
pnpm sdd add bundle/v0.2/examples/outcome_to_ia_trace.sdd --node O-001 --bundle bundle/v0.2/manifest.yaml
```

- Purpose: interactively add content to an SDD file.  Create a standalone node, an incoming or outgoing relationship, or a named diagram. You can also add an existing node or relationship to a named diagram.
- Use when: you want to create SDD content in a simple way, without writing source code from scratch.
- Invocation: `pnpm sdd add <document_path>`
- Common options: `--node <node_id>` supplies an exact starting-node anchor, and `--bundle <manifest>` selects a different bundle for this invocation. (When omitted, `sdd add` uses the saved bundle version or `0.2`.)
- Output: guided choices, a plain-language review, and one Save or Cancel decision.

`sdd add` will ask you what you want to add and where, presenting only correct choices.

If `<document_path>` does not exist, choose a first standalone node or create an empty named diagram. The file is created only after `Save`; `Cancel` and failed saves leave the path absent. Missing parent directories are created as part of a successful save. The first declaration needs no first/last placement question.

Without `--node`, an existing document offers standalone-node addition, relationship addition, named-diagram creation, and assignment of existing content. Choosing a relationship opens a starting-node browser; `--node` skips that browser by supplying the exact anchor. From a known starting node, outgoing and incoming relationships each support choosing the relationship type first or choosing an existing connected node first. Each choice constrains the next list. You can also assign the anchored node to a named diagram.

Applicable lists let you filter by a diagram type or by a named diagram. You can select a diagram, change it, or return to all diagram types without leaving the current browse step. A named diagram shows its name, ID, type, and member counts. Its node list includes the endpoints of assigned relationships. Choose **Browse the rest of the document** to find a node outside that diagram; you can return to **Show this diagram's nodes**. Filtering changes the choices you see. Assignments are chosen separately and shown in review. This filtering happens inside the guided interaction; `sdd add` does not accept a `--view` option. There is also no `--diagram` option for addition.

To create a named diagram, enter its ID, name, optional description, and diagram type. Names may repeat; IDs distinguish diagrams. An empty diagram is a valid draft. Saving it asks you to accept the empty-diagram warning; it does not require rendering a preview.

After adding content, choose any compatible named diagrams for it, or leave it unassigned. A named diagram selected while browsing can be suggested. Assigning a relationship includes its endpoints; you do not need to assign them separately. If you create a new endpoint, you can also assign that node independently so it remains included separately from its relationships.

To reuse content, choose **Add an existing node or relationship to a named diagram**. Select the diagram, then one node or exact relationship declaration. Relationship choices show their direction, fields, and source line to distinguish repeated declarations. You can add more compatible target diagrams before saving. Node choices distinguish explicit assignment from inclusion through a relationship. If all requested assignments already exist, there is nothing to save.

Assignments preserve every existing membership. Deselecting a proposed target changes only the unsaved choice. Each invocation creates one node or relationship, creates one diagram, or assigns one existing element to one or more diagrams. A relationship can include one new endpoint. Diagram rename, removal of membership, and bulk assignment are outside this guided workflow. Primary and required fields appear first, and optional details are offered only when they apply.

When a new endpoint belongs at the top level, the recommended position is beside the top-level block that contains the starting node. The prompt names that block. When a structural relationship could place one node inside another, the command asks the specific nesting question. A new node can instead remain at top level, and an existing node stays where it is unless you explicitly choose and confirm moving it. Relationship-line placement is handled internally rather than presented as a user choice.

The review shows the values you entered, including relationship annotations and fields on a new endpoint. If you go back to an optional text field, choose **Keep**, **Replace**, or **Clear**. Press Enter to keep its value.

At the review, `Cancel` performs no verification and writes nothing. `Save` verifies the unchanged proposal with a dry run. If verification has no warnings, the command commits immediately without a second ordinary confirmation. A concrete warning offers `Save anyway` or `Go back`; `Save anyway` accepts only the exact warning set just reviewed, while `Go back` returns to the unchanged proposal review. If the document, bundle, candidate result, or warning set changed after review, saving is rejected without writing and the command must be restarted.

== sdd show
Examples:

```bash
pnpm sdd show real_world_exploration/billSage_example/billSage_structure.sdd --view ia_place_map
pnpm sdd show real_world_exploration/billSage_example/billSage_structure.sdd --view ia_place_map --detail detailed --out ./detailed_example.svg
pnpm sdd show bundle/v0.2/examples/service_blueprint_slice.sdd --view service_blueprint --out ./blueprint.svg
pnpm sdd show bundle/v0.2/examples/scenario_branching.sdd --view scenario_flow --profile simple --out ./scenario.svg
pnpm sdd show bundle/v0.2/examples/branching_journey.sdd --view journey_map --profile simple --out ./journey.svg
pnpm sdd show bundle/v0.2/examples/outcome_to_ia_trace.sdd --view all --out ./outcome.svg
```

- Purpose: compile and validate an SDD source, and generate diagrams from it.
- Use when: you want a visible result, want to share diagrams, or want to check how a document renders at a given detail level.
- Invocation: `pnpm sdd show <input> --view <view>`
- Key inputs: an input `.sdd` file and a target selector (`--view`, `--diagram`), as explained below.
- Common options: `--profile`, `--detail`, `--decorators`, `--format`, and `--out`.
- Output: SVG by default, or PNG when `--format png` is provided.

When `--profile`, `--detail`, or `--decorators` is omitted, `sdd show` resolves that setting from your user default and then the bundle fallback. The shipped v0.2 fallbacks are `simple`, `compact`, and `none`; an explicit option overrides the saved preference for one invocation. Profile controls validation, detail controls rendering content, and decorators add orientation information independently.

If you omit `--out`, `sdd show` writes output beside the input file, composing the filename: `<source>.<view>.[diagram-id].<detail>[.decorators-<mode>][.<backend>].<format>`.

### Choosing Views & Named Diagrams

`--view` selects a **diagram type**, such as `scenario_flow` or `journey_map`.  
`--diagram` selects a **named diagram by its ID**, such as `DG-001`.  

See how the two options [work together](../syntax/view_diagram_options/index.md) in detail.

### Detail Choice

- `compact`: cleaner, easier-to-scan diagram
- `detailed`: adds supporting labels and context

== sdd validate

- Purpose: compile and validate a source `.sdd` file against a chosen profile.
- Use when: you want to check whether a document passes profile expectations, or you want to see what metadata or structure is still missing.
- Invocation: `pnpm sdd validate <input>`
- Key inputs: an input `.sdd` file, with optional `--profile`.
- Output: validation feedback and diagnostics in terminal output. A successful default-format run writes
  `Validated N nodes and M edges.` to stdout, including when non-blocking warnings are present. The human
  summary is suppressed with `--diagnostics json` so machine-oriented output remains free of plain text.

This is a good next step after drafting. A common pattern is to start by getting the structure right under `simple`, then move to `permissive` or `strict` as the document becomes more complete.

### Decorator Choice

Use `--decorators` to add orientation information to diagram nodes:

- `none`: show no decorators
- `type`: show each node's type
- `id`: show each node's ID
- `type,id`: show both the type and ID

For example, `--decorators type,id` shows both values. When the option is omitted, `sdd show` uses your saved decorator default and then the bundle fallback. Save a preference with `pnpm sdd defaults set decorators type,id`.

== sdd compile
Examples:

```bash
pnpm sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd
pnpm sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --out ./outcome.json --diagnostics json
```

- Purpose: compile a source `.sdd` file to canonical graph JSON.
- Use when: you want machine-readable compiled output, want to inspect the normalized graph shape, or need JSON for another tool.
- Invocation: `pnpm sdd compile <input>`
- Key inputs: an input `.sdd` file.
- Output: canonical JSON to `stdout` by default, or to a file when `--out` is provided.

If you are just inspecting the output, `stdout` is often enough. If you want to save or compare the result, use `--out`.

== sdd defaults
See current global defaults:

```bash
pnpm sdd defaults show
```

To set a global default:

```bash
pnpm sdd defaults set bundle 0.1
pnpm sdd defaults set profile simple
pnpm sdd defaults set detail compact
pnpm sdd defaults set decorators type,id
```

Revert to the bundle-provided values:

```bash
pnpm sdd defaults unset bundle
pnpm sdd defaults unset profile
pnpm sdd defaults unset detail
pnpm sdd defaults unset decorators
```

The default bundle version is `0.2` when no bundle preference is saved. The bundle fallbacks are `simple` validation, `compact` render detail, and `none` decorators. Saved preferences override these fallbacks, and explicit command options override saved preferences for that invocation.

Each setting resolves independently in this order:

1. `--bundle <manifest>` (or `--profile`, `--detail`, or `--decorators`) for the current invocation
2. your user-global SDD configuration
3. bundle version `0.1` for bundle selection, or the selected bundle's fallback for the other settings

The saved bundle preference is a version ID such as `0.1` and resolves to `bundle/v<version>/manifest.yaml`. Use `--bundle <manifest>` when you need a one-call manifest override; it does not change the saved default.

The global file is `${XDG_CONFIG_HOME}/sdd/config.yaml`, falling back to `~/.config/sdd/config.yaml`, on Linux and WSL. It is `~/Library/Application Support/sdd/config.yaml` on macOS and `%APPDATA%\sdd\config.yaml` on Windows.
:::

## Supported Diagrams

The diagram types in the CLI today are:

- `ia_place_map`
- `ui_contracts`
- `scenario_flow`
- `outcome_opportunity_map`
- `journey_map`
- `service_blueprint`

See [Diagram Types](../diagram_types/) for more information.

## Suggested Starter Flows

### I Want to Create an SDD from Scratch

Use `sdd add` with a file name for a new sdd file. Choose a first node or an empty named diagram; the tool creates the file when you save. If you have a specific diagram in mind, you can filter node types by the diagram types that use them. Re-run `sdd add` to add more nodes and relationships between nodes.

```bash
pnpm sdd add my_sdd_file.sdd
```

### I Want A Diagram Quickly

Start with `sdd show`, use `--profile simple --detail compact`, and stick with SVG unless you specifically need PNG.

```bash
pnpm sdd show bundle/v0.2/examples/outcome_to_ia_trace.sdd --view ia_place_map --profile simple --detail compact
```

### I Want To Check Whether My File Is In Good Shape

Start with `sdd validate`. Use `simple` for early drafts, then move to `permissive` or `strict` as the document matures.

```bash
pnpm sdd validate bundle/v0.2/examples/outcome_to_ia_trace.sdd --profile simple
```

### I Want Structured JSON Output

Use `sdd compile`. Print to `stdout` for quick inspection, or use `--out` when you want a saved artifact.

```bash
pnpm sdd compile bundle/v0.2/examples/outcome_to_ia_trace.sdd --out ./outcome.json
```

## Practical Notes

- Use `pnpm sdd --help` for SDD help. 
- Use `pnpm sdd help <command>` for command-specific details.
- The sdd command looks for files in the current directory.
- When there are temp-directory permission problems in a WSL setup, rerun commands with `TMPDIR=/tmp`.

## Contract And Behavior Sources

- CLI command surface: [`src/cli/program.ts`](../../../src/cli/program.ts)
- Profiles detail: [`docs/toolchain/profiles.md`](../../toolchain/profiles.md)
- Preview behavior background: [`docs/toolchain/architecture.md`](../../toolchain/architecture.md)
- Main README quick-start context: [`README.md`](../../../README.md)
