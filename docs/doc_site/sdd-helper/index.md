# SDD Helper

`sdd-helper` is the JSON-first companion CLI for SDD authoring workflows. Its primary callers are agents and automation workflows using an SDD-focused skill, such as a Codex skill, Claude skill, or Gemini skill. It is designed for structured automation, not for interactive terminal narration: successful commands return exactly one JSON payload, and the command surface stays narrow, repo-local, and focused on `.sdd` documents.

Intended audiences for this page:
- LLMs and automation authors who need a human-readable explanation of the helper's capabilities and constraints.
- Future contributors who need to keep the documentation aligned with the actual helper contract.

`sdd-helper` is not a second version of `sdd`. The main `sdd` CLI is a broader human-oriented toolchain entrypoint for compiling, validating, and rendering. `sdd-helper` is the machine-facing companion surface for inspecting SDD structure, submitting structured change requests, generating previews, and performing narrow `.sdd`-scoped git actions without falling back to raw file editing.

## Quick Orientation

Inside this repository, invoke the helper as `pnpm sdd-helper ...`. If the binary is on your `PATH`, the equivalent `sdd-helper ...` commands work too.

Bare invocation and `--help` both return a short JSON stub rather than text help:

```bash
pnpm sdd-helper --help
pnpm sdd-helper
```

That stub is intentionally brief. It tells callers that the helper is JSON-first and points them at the deeper discovery command:

```bash
pnpm sdd-helper capabilities
```

Use `capabilities` for lightweight discovery: command names, invocation patterns, result kinds, and pointers to deeper contract detail. Use `contract` when you need the full nested request or result shape, semantic constraints, continuation semantics, or bundle-binding metadata for one subject. Use `--purpose request` on subjects that declare it when you only need request-composition guidance:

```bash
pnpm sdd-helper contract helper.command.author
pnpm sdd-helper contract helper.command.create --purpose request
pnpm sdd-helper contract helper.command.author --purpose request --resolve bundle
pnpm sdd-helper contract helper.command.apply --purpose request --resolve bundle
pnpm sdd-helper contract helper.command.undo --purpose request --resolve bundle
pnpm sdd-helper contract helper.command.preview --resolve bundle
pnpm sdd-helper --bundle bundle/v0.1/manifest.yaml contract helper.command.create --purpose request --resolve bundle
```

`capabilities` is helper command discovery and remains static. `contract` is deep helper contract detail. `contract --purpose request` is a lossy request-composition view over the same contract metadata and does not change full no-purpose output. The request-purpose view is currently available for `helper.command.create`, `helper.command.author`, `helper.command.apply`, and `helper.command.undo`. `contract --resolve bundle` expands the selected bundle's creation version, `view_id`, validation `profile_id`, and render `detail_id` values for helper commands that declare those bindings, plus bundle-derived authoring format guidance. Its `resolution.manifest_path` is an absolute path on the current host; pass it as `--bundle` on later bundle-backed commands to keep a workflow on the same bundle.

Bundle-backed commands accept `--bundle <manifest>` before or after the command. A relative manifest path resolves from the caller's directory. Without the option, the helper uses the saved global bundle version, then the built-in v0.2 fallback. An explicit manifest bypasses a malformed saved preference. A document's header is checked against the selected bundle and does not select or migrate a bundle by itself. `create --version`, when present, asserts the selected bundle's default document version; omit it for normal creation.

The shared library contract index also contains Guided Addition v1 `domain.service.*` metadata for existing callers, and separate v2 metadata for named-diagram workflows. Library callers use the public `createGuidedAdditionRuntimeV1(...)` and `applyAdditionProposalV1(...)` boundary plus the exported static or bundle-resolved contract metadata accessors. Named-diagram library callers use `createGuidedAdditionRuntimeV2(...)`, the v2 snapshot functions, and `applyAdditionProposalV2(...)`. This does not add guided helper commands: `capabilities` is unchanged, and `sdd-helper contract` deliberately rejects non-`helper.command.*` subjects. Any helper or MCP adapter requires a separate approved plan.

Use this page when you want the same surface explained in practical terms.

## Core Operating Conventions

- Successful commands write exactly one JSON payload to `stdout`.
- Helper-level failures return `sdd-helper-error` and exit non-zero. This covers malformed arguments, malformed JSON request bodies, and runtime failures. Some helper errors, especially preview failures, also include optional `diagnostics`.
- Domain-level rejections stay structured. For example, a rejected change set still comes back as a normal JSON result and still exits zero.
- Relevant success payloads and `sdd-helper-error` payloads may include optional `assessment` data for workflow decisions.
- Public path inputs are repo-relative and `.sdd`-focused.
- Direct helper execution works from anywhere inside the repo checkout; bundle-backed commands resolve the repo root at runtime rather than assuming the current directory is the repo root.
- `capabilities`, static `contract`, and git commands do not load a bundle or read the saved bundle preference. Bundle selection failures return a nonzero `sdd-helper-error`; domain rejections remain structured and can exit zero.
- `apply`, `author`, and `undo` load request bodies through `--request <file>` or `--request -` for stdin.
- `stderr` is not part of the public helper contract.

## Authority Routing

Helper mechanics are not SDD language authority. Use the helper surfaces for helper behavior, and route language questions to the active bundle:

- Use helper discovery for helper mechanics: which commands exist, how they are invoked, and what result kind each command returns.
- Use helper `contract <subject_id>` for deep helper request and result shape, continuation semantics, constraints, and helper-specific bundle bindings.
- Use helper `contract <subject_id> --purpose request` for supported request-composition payloads when the full result schema is unnecessary. The supported request-purpose subjects are `helper.command.create`, `helper.command.author`, `helper.command.apply`, and `helper.command.undo`.
- Use `contract --resolve bundle` when a helper command needs active bundle-owned `view_id`, validation `profile_id`, or render `detail_id` values exposed through its contract bindings.
- Read the selected manifest and follow its relative core and profile paths for SDD language semantics such as syntax, vocabulary, endpoint rules, profile behavior, and view behavior.
- Use docs to explain a surface or investigate a mismatch.
- Use implementation code for implementation debugging, not normal helper request-shape recovery.

The helper README explains the implemented helper surface. It does not redefine SDD language rules, and it should not duplicate bundle-owned language facts.

## Outcome Assessment

`sdd-helper` attaches optional `assessment` data to authoring, validation, projection, preview, and helper-error payloads. This field is additive: it does not replace existing fields, change any `kind` value, or change helper exit-code behavior. Structured domain rejections still exit zero, while `sdd-helper-error` still exits non-zero.

The assessment shape is identified by `kind: "sdd-authoring-outcome-assessment"`. Callers should use these fields for workflow decisions:

- `outcome`: the top-level judgment, such as `acceptable`, `review_required`, or `blocked`.
- `layer`: the first layer that determines the judgment, such as `transport`, `request_shape`, `domain_rejection`, `candidate_diagnostics`, `persisted_validation`, `projection`, `render`, or `success`.
- `can_commit` and `can_render`: whether the assessed result is eligible for the next commit or render step.
- `should_stop`: whether the caller must stop before continuing the workflow.
- `next_action`: the recommended immediate follow-on action.
- `blocking_diagnostics`: the error-severity diagnostics that block the next workflow step.

For request-loading commands, request files remain the safest default. `--request -` remains valid only when the JSON body is actually supplied on stdin in the same command; empty stdin is classified by assessment as a transport-layer failure.

## Layer Boundaries

Keep these layers distinct when diagnosing a result:

- Domain rejections are structured helper success payloads, such as rejected change sets, and exit zero.
- Helper errors are `sdd-helper-error` payloads and exit non-zero when the helper cannot complete request transport, request parsing, argument validation, or runtime execution.
- Diagnostics are structured evidence attached to results or helper errors; error-severity diagnostics may become `assessment.blocking_diagnostics`.
- Persisted validation reads the on-disk document state and reports validation diagnostics through `validate`.
- Projection reads the on-disk document state and reports projection output or projection diagnostics through `project`.
- Render failures happen in preview generation or materialization and may surface as helper errors with render-stage diagnostics.

Use `assessment.layer`, `assessment.should_stop`, `assessment.next_action`, and `assessment.blocking_diagnostics` to decide whether to retry, revise a request, report a blocker, validate, project, render, or stop.

## Worked Workflow: Dry-Run Editing

The helper is especially useful when you want to plan a structural edit without committing it yet.

### 1. Discover the helper surface

```bash
pnpm sdd-helper capabilities
```

This returns the static helper manifest: command names, invocation patterns, result kinds, key constraints, and the subject and shape ids needed to fetch deeper detail.

If the next step requires request-shape detail, semantic constraints, or continuation rules before composing JSON, fetch request-purpose contract detail for that specific subject:

```bash
pnpm sdd-helper --bundle bundle/v0.1/manifest.yaml contract helper.command.apply --purpose request --resolve bundle
```

Use the full no-purpose contract when you also need the result schema. This example targets v0.1 documents: read the returned `resolution.manifest_path` and use that absolute path as `<manifest>` in subsequent commands.

### 2. Find a target document

If you know the document already, go straight to `inspect`. If you need to locate one first, use `search`:

```bash
pnpm sdd-helper --bundle <manifest> search --query claim --under bundle/v0.1/examples --limit 5
```

Search works across compile-valid `.sdd` documents and returns matches plus diagnostics for anything skipped.

### 3. Inspect the document to obtain revision and handle context

```bash
pnpm sdd-helper --bundle <manifest> inspect <document_path>
```

The `sdd-document-inspect` result gives you the current document revision plus stable same-revision handles for nodes and body items. Those handles are what later mutation requests refer to.

### 4. Submit a dry-run request

Use `author` when the task is common scaffold creation or nested structure authoring. Use `apply` when you already know the exact low-level handles and operations you want.

Create a compact `ApplyChangeSetArgs` request like this:

```json
{
  "path": "<document_path>",
  "base_revision": "<base_revision_from_inspect>",
  "operations": [
    {
      "kind": "set_node_property",
      "node_handle": "<node_handle_from_inspect>",
      "key": "description",
      "value_kind": "quoted_string",
      "raw_value": "Updated description from helper dry run"
    }
  ]
}
```

Then submit it through `apply`:

```bash
pnpm sdd-helper --bundle <manifest> apply --request request.json
```

If another tool is generating the JSON stream directly, stdin is still supported:

```bash
pnpm sdd-helper --bundle <manifest> apply --request -
```

Because `mode` is omitted, this is a dry run by default. The same dry-run default also applies to `author`.

### 5. Interpret the returned `sdd-change-set`

The returned change-set payload tells you whether the request was applied or rejected, what summary of changes it computed, what diagnostics it produced, and what assessment it carries. Use `assessment.can_commit`, `assessment.should_stop`, and `assessment.next_action` as the primary workflow signal before deciding whether to submit the same request with commit mode.

If you commit a change and want persisted-state semantic confirmation afterward, use `validate` and `project`. If you need transient rendered confirmation from the helper surface, use `preview` after the committed revision has already passed the intended validation gate. If you need a durable user-facing artifact, use `sdd show` instead.

## Command Reference

### Discovery And Read Workflows

#### `sdd-helper capabilities`

- Purpose: return the full machine-readable helper capability manifest.
- Use when: you need canonical command discovery, especially from automation or a skill.
- Invocation: `pnpm sdd-helper capabilities`
- Key inputs: none.
- Result kind: `sdd-helper-capabilities`
- Important constraints: the payload is static and does not require repo inspection or bundle loading.
- Practical notes: treat this as the surfaced command inventory; if the helper grows or changes, this payload and this page should stay aligned.

```ts
interface HelperCapabilitiesResultCommand {
  name: string;
  invocation: string;
  summary: string;
  mutates_repo_state: "never" | "conditional" | "always";
  arguments: Array<{
    name: string;
    required: boolean;
    description: string;
  }>;
  options: Array<{
    flag: string;
    required: boolean;
    description: string;
    value_name?: string;
  }>;
  request_body?: {
    via_option: "--request";
    top_level_shape: "ApplyAuthoringIntentArgs" | "ApplyChangeSetArgs" | "UndoChangeSetArgs";
    source: "file_path_or_stdin_dash";
  };
  result_kind: string;
  constraints: string[];
  subject_id: string;
  input_shape_id?: string;
  output_shape_id?: string;
  has_deep_introspection: true;
  detail_modes?: Array<"static" | "bundle_resolved">;
  contract_purposes?: Array<"request">;
}

// The capabilities payload also has one global_options entry for --bundle.
// It describes selection for bundle-backed commands without loading a bundle.
```

#### `sdd-helper contract <subject_id> [--purpose request] [--resolve bundle]`

- Purpose: return full shared contract detail for one helper subject.
- Use when: you need the full input or output shape, semantic constraints, continuation rules, or bundle-binding metadata for a specific helper command; use `--purpose request` when supported and only request-composition detail is needed.
- Invocation: `pnpm sdd-helper contract <subject_id> [--purpose request] [--resolve bundle]`
- Key inputs: one helper `subject_id`, optional `--purpose request`, plus optional `--resolve bundle`.
- Result kind: `sdd-contract-subject-detail`
- Important constraints: static full detail is the default and does not require bundle loading; `--purpose request` excludes full result schemas for `helper.command.create`, `helper.command.author`, `helper.command.apply`, and `helper.command.undo`; `--resolve bundle` is opt-in and expands bundle-bound allowed values such as `view_id`, `profile_id`, and `detail_id`. For `helper.command.author` and `helper.command.apply`, resolved request detail also includes an `authoring_format_card`, a compact bundle-derived guide for authoring JSON formatting.
- Practical notes: use `capabilities` first to discover the command and its `subject_id`, then use `contract` only for the specific subject that needs deep detail.

#### `sdd-helper inspect <document_path>`

- Purpose: inspect one parseable repo-relative `.sdd` document as structured document data.
- Use when: you need revision information, node handles, body-item handles, or stable structural reads before making a mutation request.
- Invocation: `pnpm sdd-helper inspect <document_path>`
- Key inputs: one repo-relative `.sdd` document path.
- Result kind: `sdd-document-inspect`
- Important constraints: the path must resolve to a repo-relative `.sdd` file; parse-invalid documents return `sdd-helper-error` with `code: "runtime_error"`.
- Practical notes: `inspect` is the usual precursor to `apply`, because its revision and handle data are what keep change requests revision-bound and structured.

#### `sdd-helper search`

- Purpose: search compile-valid graph content across repo-local `.sdd` documents.
- Use when: you need to find likely documents or nodes before inspecting a specific file.
- Invocation: `pnpm sdd-helper search --query <query> --node-type <node_type> --node-id <node_id> --under <path> --limit <count>`
- Key inputs: at least one of `--query`, `--node-type`, or `--node-id`; optional `--under` scope and `--limit`.
- Result kind: `sdd-search-results`
- Important constraints: at least one search filter is required; compile-invalid documents are skipped and surfaced through diagnostics.
- Practical notes: `--query` is a case-insensitive substring search over node id, type, and name; `--under` lets you narrow the search to a repo-relative directory. Search uses one selected bundle. In a mixed-version repository, repeat the search with another explicit manifest and appropriate `--under` scope to cover both versions.

### Authoring And Change Management

#### `sdd-helper create <document_path> [--version <version>] [--bundle <manifest>]`

- Purpose: create a new `.sdd` document through the shared authoring core.
- Use when: you want a repo-safe way to bootstrap a new document instead of hand-creating the file.
- Invocation: `pnpm sdd-helper create <document_path> [--version <version>] [--bundle <manifest>]`
- Key inputs: a repo-relative document path and an optional version.
- Result kind: successful creates return `sdd-create-document`; create domain rejections return a structured `sdd-change-set` and still exit zero.
- Important constraints: create always bootstraps an empty document skeleton using the selected bundle's default document version. An incompatible explicit `--version` returns a structured rejection before writing the file.
- Practical notes: the result includes a nested `change_set`, so creation is still described in the same structured change model as later edits. The empty bootstrap document can carry parse diagnostics and may not be inspectable until initial content is authored. Use the returned create `revision` as the continuation surface for the first follow-on `author` or `apply` request; this is helper workflow behavior, not SDD language authority. Use `pnpm sdd-helper contract helper.command.create --purpose request` when you only need the create request shape and bootstrap continuation guidance.

For commands that accept `--request <file-or-stdin>`, `-` reads the complete JSON request from stdin until EOF. Empty stdin fails JSON parsing and returns `sdd-helper-error` with `code: "invalid_json"` and message `Unexpected end of JSON input`.

For request composition, use request-purpose to learn contract detail for the mutation command you are about to call:

```bash
pnpm sdd-helper contract helper.command.create --purpose request --resolve bundle
pnpm sdd-helper contract helper.command.author --purpose request --resolve bundle
pnpm sdd-helper contract helper.command.apply --purpose request --resolve bundle
pnpm sdd-helper contract helper.command.undo --purpose request --resolve bundle
```

For `create`, request-purpose detail describes the command arguments, `document_path` and optional `version`. For `apply`, `author`, and `undo`, it describes the JSON body loaded through `--request`.

For first-pass `author` JSON, prefer the bundle-resolved `helper.command.author` request-purpose contract. Read the returned `authoring_format_card` before composing IDs, edge targets, events, or effects. It is intentionally smaller than `syntax.yaml`: it summarizes the active bundle's SDD node id pattern, event/effect atom forms, and the JSON escaping needed when an effect or event is prose. `capabilities` remains static and does not inline this card.

#### `sdd-helper apply --request <file-or-stdin>`

- Purpose: apply or dry-run a structured change-set request.
- Use when: you want to submit precise structural edits without doing raw text replacement.
- Invocation: `pnpm sdd-helper apply --request <file-or-stdin>`
- Key inputs: an `ApplyChangeSetArgs` JSON body loaded from a file path or from stdin via `--request -`.
- Result kind: `sdd-change-set`
- Important constraints: dry-run is the default when `mode` is omitted; rejected change sets remain structured and still exit zero.
- Practical notes: the request usually includes `path`, `base_revision`, and `operations`, with optional validation and projection requests; successful insertions now populate returned node and edge handles when deterministically knowable; dry-run first is the safest default for both humans and LLMs. The low-level operation inventory includes `set_edge_property` and `remove_edge_property` for in-place edits identified by the current revision’s `edge_handle`. `set_edge_property` takes `key`, `value_kind`, and `raw_value`; removal takes `key`. These edits preserve other edge fields and comments and participate in ordinary journal undo. Invalid named memberships reject the entire candidate without writing; edited reference lists use the active bundle delimiter, unique IDs, and ascending order. Node membership and Diagram declarations use existing node operations. The inventory also includes `reparent_node_block` for moving a complete node subtree between top-level and nested streams. It remains revision/handle-bound, rejects self or descendant cycles, and reports old/new parents and stream indexes. This does not add a guided helper command; the human `sdd add` client uses the separate shared guided proposal boundary.

#### `sdd-helper author --request <file-or-stdin>`

- Purpose: apply or dry-run high-level authoring intents through the shared authoring core.
- Use when: you want to create or extend common SDD structure without spelling out every low-level `ChangeOperation` by hand.
- Invocation: `pnpm sdd-helper author --request <file-or-stdin>`
- Key inputs: an `ApplyAuthoringIntentArgs` JSON body loaded from a file path or from stdin via `--request -`.
- Result kind: `sdd-authoring-intent-result`
- Important constraints: dry-run is the default when `mode` is omitted; committed results are the continuation-safe source of `created_targets`; dry-run `created_targets` are informational previews only.
- Practical notes: the result includes both the high-level `created_targets` mapping and a nested derived `sdd-change-set`; use inline `validate_profile`, combined `projection_views`, and named `projection_diagrams` here for pre-commit candidate feedback.

#### `sdd-helper undo --request <file-or-stdin>`

- Purpose: undo a committed change set through a structured request.
- Use when: you need to reverse a helper-managed committed change through the same structured mutation system.
- Invocation: `pnpm sdd-helper undo --request <file-or-stdin>`
- Key inputs: an `UndoChangeSetArgs` JSON body loaded from a file path or stdin.
- Result kind: `sdd-change-set`
- Important constraints: only committed and undo-eligible change sets can be undone; rejected undo results remain structured and still exit zero.
- Practical notes: like `apply`, `undo` supports dry-run versus commit behavior, which makes it possible to inspect an undo before carrying it out.

#### `sdd-helper validate <document_path> --profile <profile_id>`

- Purpose: return validation diagnostics for the current persisted document revision.
- Use when: you want structured semantic confirmation of the on-disk document state after a commit or outside a mutation request.
- Invocation: `pnpm sdd-helper validate <document_path> --profile <profile_id>`
- Key inputs: a repo-relative document path and a validation profile id.
- Result kind: `sdd-validation`
- Important constraints: this reads the current persisted document only; it does not inspect dry-run candidates.
- Practical notes: use inline `validate_profile` on `apply` or `author` when you need pre-commit candidate feedback. If a caller needs the active bundle-owned `profile_id` values first, use `pnpm sdd-helper contract helper.command.validate --resolve bundle`.

#### `sdd-helper diagrams <document_path> [--details]`

Lists named declarations, their IDs and titles, resolved view types, and exact node and edge counts. Add `--details` for exact inventories and derived inclusion reasons. Invalid declarations include diagnostics without fabricated counts. Responses include document revision/version and bundle context. Empty drafts remain discoverable. The response kind is `sdd-diagram-list`; unsupported bundles return a capability diagnostic.

#### `sdd-helper project <document_path> [--view <view_id>] [--diagram <diagram_id>]`

- Purpose: return a structured projection for the current persisted document revision.
- Use when: you want the current read-side semantic projection without issuing a write request.
- Invocation: `pnpm sdd-helper project <document_path> [--view <view_id>] [--diagram <diagram_id>]`
- Key inputs: a repo-relative document path and a view ID or named Diagram ID. A Diagram infers its view; supplying both is a consistency assertion and they must agree. `all` is unsupported on this single-target helper path.
- Result kind: `sdd-projection`
- Important constraints: this reads the current persisted document only; it does not inspect dry-run candidates.
- Practical notes: use inline `projection_views` for combined types or `projection_diagrams` for named IDs on `apply` or `author` when you need pre-commit candidate feedback. If a caller needs the active bundle-owned `view_id` values first, use `pnpm sdd-helper contract helper.command.project --resolve bundle`.

### Preview Generation

#### `sdd-helper preview <document_path> [--view <view_id>] [--diagram <diagram_id>] --profile <profile_id> --detail <detail_id> --format <svg|png> [--backend <backend_id>]`

- Purpose: render a preview artifact for a repo-relative `.sdd` document.
- Use when: another tool, UI, or workflow needs preview output directly from the helper surface.
- Invocation: `pnpm sdd-helper preview <document_path> [--view <view_id>] [--diagram <diagram_id>] --profile <profile_id> --detail <detail_id> --format <svg|png> [--backend <backend_id>]`
- Key inputs: document path, `view` or named `diagram`, validation `profile`, render `detail`, and `format`, with optional `backend`. A named result includes `diagram_id` and `diagram_name`; its artifact basename includes `diagram-<ID>` after the view. Duplicate titles do not collide. Invalid selectors, invalid memberships, and named diagrams without visible content fail without falling back to the combined view.
- Result kind: `sdd-preview`
- Important constraints: if preview generation cannot produce or materialize an artifact, the helper returns `sdd-helper-error` with `code: "runtime_error"`, a stage-specific message, and any available diagnostics.
- Practical notes: SVG and PNG previews are materialized to a helper-owned temp file and returned through `artifact_path`; the helper no longer returns inline SVG text or base64 PNG data. `artifact_path` is an absolute, ephemeral local path under `/tmp/unique-previews/<timestamp-and-suffix>/<basename>`, with a unique parent directory for every successful preview invocation and a detail-based basename matching the `sdd show` default naming convention. The result reports both `profile_id` validation provenance and `detail_id` rendering identity. This temp path is for immediate tool/UI consumption and is not the canonical saved preview artifact. Preview helper errors can also reflect an invalid intermediate document state under the requested profile, so callers should inspect the returned message and diagnostics before assuming the preview environment is broken. If a caller needs the active bundle-owned `view_id`, `profile_id`, or `detail_id` values first, use `pnpm sdd-helper contract helper.command.preview --resolve bundle`.

When a durable user-facing SVG or PNG is needed, use the main CLI saved-artifact path instead:

```bash
TMPDIR=/tmp pnpm sdd show <document_path> --bundle <manifest> --view <view_id> --profile <profile_id> --detail <detail_id>
```

Helper `preview` artifact paths are transient helper output and are not saved artifacts.

### Narrow Git Workflows

#### `sdd-helper git-status [<document_path> ...]`

- Purpose: inspect narrow `.sdd`-scoped git status.
- Use when: you want a structured view of SDD-related git changes without exposing general git plumbing.
- Invocation: `pnpm sdd-helper git-status [<document_path> ...]`
- Key inputs: optional explicit repo-relative `.sdd` document paths.
- Result kind: `sdd-git-status`
- Important constraints: `paths` is the exhaustive `.sdd` reporting scope for the request, while `status` is the sparse list of actual git status entries within that scope.
- Practical notes: with no arguments, the helper reports the full repo-local `.sdd` scope; with explicit paths, it narrows the scope to those documents only.

#### `sdd-helper git-commit --message <message> <document_path>...`

- Purpose: stage and commit only explicit repo-relative `.sdd` paths.
- Use when: you want to commit helper-managed document work without sweeping in unrelated files.
- Invocation: `pnpm sdd-helper git-commit --message <message> <document_path>...`
- Key inputs: a commit message plus one or more explicit `.sdd` document paths.
- Result kind: `sdd-git-commit`
- Important constraints: at least one explicit `.sdd` path is required, and the helper keeps commit scope narrow to the supplied `.sdd` paths plus any paired rename sources needed to complete those renames.
- Practical notes: this is intentionally narrow. It exists to support helper-centric document workflows, not to replace general-purpose git usage.

## Result Kinds At A Glance

- `sdd-helper-help`: the short JSON help stub returned by bare invocation and `--help`.
- `sdd-helper-capabilities`: the full static discovery payload for the helper command surface.
- `sdd-contract-subject-detail`: deep static or bundle-resolved contract detail for one helper subject.
- `sdd-document-inspect`: structured document inspection data, including revision and handles.
- `sdd-search-results`: cross-document search matches plus diagnostics.
- `sdd-create-document`: document creation result, including the creation change set.
- `sdd-authoring-intent-result`: the structured result for `author`, including `created_targets` plus a nested derived change set.
- `sdd-change-set`: the structured result for `apply` and `undo`, whether applied or rejected, and for create domain rejections.
- `sdd-validation`: validation diagnostics for the current persisted document revision.
- `sdd-diagram-list`: declarations and derived semantic inventories for named diagrams.
- `sdd-projection`: projection output for the current persisted document revision.
- `sdd-preview`: preview metadata plus an ephemeral local `artifact_path` for the materialized SVG or PNG file.
- `sdd-git-status`: narrow `.sdd`-scoped git status information.
- `sdd-git-commit`: the commit result for helper-scoped `.sdd` commits.
- `sdd-helper-error`: the helper-level error payload for invalid args, invalid JSON, and runtime failures, with optional structured diagnostics and optional assessment.
- `sdd-authoring-outcome-assessment`: optional workflow assessment attached to relevant helper result payloads.

## Guidance By Audience

### For SDD Users

- Use `search` to find relevant documents or nodes, then use `inspect` before you plan a structured edit.
- Prefer `author` or `apply` dry-run before commit, especially when you are generating requests programmatically.
- Use `validate` and `project` when you need persisted-state semantic reads without wrapping them in a mutation request.
- Use `sdd show` when a durable user-facing preview artifact is needed.
- Use `preview` when you need transient rendered output as helper output rather than a saved artifact.
- Use the helper git commands only when you specifically want `.sdd`-scoped behavior.

### For LLMs And Automation

- Start with `capabilities`; it is the canonical discovery surface.
- Use `contract` when you need nested request-shape detail, semantic constraints, continuation semantics, or binding metadata for one subject.
- Use `contract --purpose request` on `helper.command.create`, `helper.command.author`, `helper.command.apply`, or `helper.command.undo` when composing a request and the full result schema is unnecessary.
- Use `contract --resolve bundle` only when you need active bundle-owned values such as `view_id`, `profile_id`, or `detail_id`.
- Use bundle files, not helper mechanics, for SDD language semantics.
- Treat JSON as the public interface. Do not expect human-readable CLI text.
- Keep path inputs repo-relative and `.sdd`-focused.
- Prefer request files for `--request`; use `--request -` only when the JSON body is supplied on stdin in the same command.
- Use `inspect` to obtain current `revision` and stable same-revision handles before constructing low-level mutation requests.
- Use committed `author` `created_targets` and committed `apply` insertion handles as continuation surfaces for later requests at the returned `resulting_revision`.
- Treat dry-run insertion handles and dry-run `created_targets` as review aids only.
- Prefer the returned `assessment` fields over status-only inference when deciding whether to commit, render, stop, or continue.
- Distinguish helper errors from structured domain rejections: non-zero `sdd-helper-error` means the helper could not complete the request transport or execution path; a zero-exit rejected change set means the request was understood and rejected within the domain model.
- Do not assume every helper error is a permanent environment failure. Preview can fail in the helper-error lane for an invalid intermediate document state, and those cases should be classified from the helper message, assessment, and any attached diagnostics.
- Use helper discovery for helper mechanics, bundle files for SDD language, docs for explanation or mismatch investigation, and implementation code for implementation debugging. Do not inspect code, tests, or repo `.sdd` examples for normal request-shape knowledge when helper contract introspection already provides it.

### For Future Contributors

- Keep this page aligned with `pnpm sdd-helper capabilities`, `src/cli/helperDiscovery.ts`, `src/cli/helperProgram.ts`, and `src/authoring/contracts.ts`.
- Treat `capabilities` as the thin orientation surface and `contract` as the deep contract surface; keep both aligned to the implemented helper behavior.
- Keep Guided Addition v1 `domain.service.*` metadata library-visible only unless a later approved plan explicitly adds a helper or MCP adapter.
- When behavior changes, update both the machine-readable discovery surface and this human-readable page.
- Document current implementation limits explicitly. Do not quietly broaden the docs ahead of the implementation.
- Preserve the distinction between helper-level error behavior and structured domain-level results.

## Contract Sources

- Helper capability manifest: [`src/cli/helperDiscovery.ts`](../../../src/cli/helperDiscovery.ts)
- Runtime command wiring: [`src/cli/helperProgram.ts`](../../../src/cli/helperProgram.ts)
- Shared request and result contracts: [`src/authoring/contracts.ts`](../../../src/authoring/contracts.ts)
- Shared outcome assessment: [`src/authoring/outcomeAssessment.ts`](../../../src/authoring/outcomeAssessment.ts)
- Helper design intent: [`docs/future_explorations/mcp_server/sdd_mcp_server_design.md`](../../future_explorations/mcp_server/sdd_mcp_server_design.md)

When in doubt, the machine-readable capability payload and the shared contract types govern the command surface. This page exists to explain that surface, not to redefine it.

### Named diagrams and guided filters

The v0.2 bundle supplies Diagram declaration/type/membership conventions. Resolve the active bundle rather than assuming spellings in a custom bundle. `--view` selects the existing whole-document combined view, including unassigned content. `--diagram` selects exact assigned edges, their endpoints, and explicitly assigned nodes. Include structural grouping edges explicitly. Validation always retains the complete document’s semantic obligations; authorized supporting references can annotate selected members without importing their targets.

Existing v1 guided `browse_filters.diagram_id` values continue to identify view types. They do not identify authored Diagram nodes. Guided Addition v2 uses separate type and named-diagram selectors. The human `sdd add` command can create diagrams, suggest assignment targets after browsing, and add one new or existing element to compatible diagrams. Assignment remains an explicit, additive choice; filtering never edits membership. These workflows are available through the versioned library and human CLI, with no new helper or MCP commands.
