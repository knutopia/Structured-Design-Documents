# Named diagrams in `sdd add`: implementation evidence

Status: accepted. All implementation gates, A01–A18 acceptance cases, and
I1–I12 invariants are satisfied. Final verification is recorded below;
preliminary worker entries are retained as the implementation decision trail.

## Authority and frozen expectations (Gate 0)

Machine authority: `bundle/v0.2/core/contracts.yaml` (`diagram_membership`,
relationship endpoint triples and semantic identity), `core/views.yaml`
(named enablement and primary eligibility), and `core/authoring.yaml` (forms,
labels, ID suggestions). `definitions/v0.2/diagram_separation.md` explains
language behavior; `AGENTS.md` supplies architectural guardrails. The archived
guided-addition architecture and accepted transcripts preserve the four routes,
source organization, typed actions, read-only guidance and one Save decision.
There is no new visual requirement.

Non-negotiable invariants: I1 exact assigned occurrences/endpoints/explicit nodes,
no closure; I2 primary eligibility from enabled views and endpoint contracts;
I3 additive membership sets; I4 exact source handles; I5 unchanged global
semantics/validation; I6 semantic inventories before render filtering;
I7 browse is read-only; I8 four separate routes and scoped filters;
I9 shared-runtime wording/actions, executor-owned mutation;
I10 revision/fingerprint-bound atomic Save, no-write Cancel;
I11 discoverable empty drafts; I12 capability follows the loaded descriptor.

Initial working tree: modified `docs/doc_site/.vitepress/theme/custom.css` and
`progress.md`; untracked implementation plan. These are preserved.

Baseline reproduction (read-only, `node --import tsx --input-type=module`):
v1's Diagram primary form offers ID, name and description, omits diagram type,
then rejects submission with `guided_addition.required_field_missing` /
`diagram_type is required`. The initial `pnpm exec tsx` launcher was unavailable
because its IPC socket is blocked by the sandbox; Node's import hook works.

Baseline focused command:
`TMPDIR=/tmp pnpm exec vitest run tests/guidedAddition*.spec.ts tests/additionProposalsV1.spec.ts tests/diagramMembership.spec.ts tests/diagramHelperIntegration.spec.ts tests/diagramSeparation*.spec.ts`:
14 files, 214 tests passed. No preexisting focused failure.

Principal fixture: `tests/fixtures/guided_named_diagrams.sdd`. Literal expectations,
fixed before implementation tests:

| Diagram | Explicit nodes | Exact relationship declarations | Included nodes |
| --- | --- | --- | --- |
| DG-012 Normal checkout | none | first S-001 PRECEDES S-002, condition approved | S-001, S-002 |
| DG-013 Payment recovery | S-001 | second S-001 PRECEDES S-002, condition retry | S-001, S-002 |
| DG-014 Empty draft | none | none | none |

S-003 is an eligible nonmember. The third relationship is identical to the first
but unassigned; selecting it must not affect either earlier occurrence. Source
node order deliberately differs from ID/compiled order. S-002 has no explicit
membership. Decision kind preserves full-document validity. Separate cross-view
proof: Metric INSTRUMENTED_AT ScenarioStep is valid document content but cannot
be primary membership of the outcome/opportunity diagram.

Expected interaction meanings (wording may be refined for clarity):

1. Create named diagram → editable ID/name/description/required human-readable
   type → ordinary top-level placement → review name, ID, type, no members →
   Save → concrete empty-draft warning → Save anyway.
2. Add existing content → Normal checkout (DG-012) → Relationship → select the
   retry occurrence with condition and source line → optionally more targets →
   review adds DG-012, keeps DG-013, includes endpoints → Save changes only that
   line. Selecting an already explicit target reports nothing to save.
3. Add relationship → select starting node → outgoing relationship-first →
   select named Normal checkout → browse its nodes or the rest of the document
   → choose S-003 → fields/organization → suggested DG-012 assignment → review
   relationship assignment and newly included S-003 → Save. No explicit endpoint
   membership is synthesized.

Gate 0 acceptance: semantic expectations frozen; focused baseline and
`TMPDIR=/tmp pnpm run build` passed. The principal fixture compiles without
diagnostics and validates under `simple` with zero errors and the two intended
warnings (empty draft, identical duplicate relationship). Resolver output is
exactly the literal table above. No Gate 0 invariant violation remains.

## Gates 1–2 — core worker evidence (pending independent review)

Changed the v0.2 declaration form prominence, generic bundle authoring-field validation, and v1 required-node-field staging; defined separate v2 data contracts; extracted membership eligibility and reference interpretation used by the resolver; added the v2 named snapshot and focused tests. `v2/snapshot.ts` maps each compiled edge to one inspected handle by equal source offsets, verifies its bundle-defined semantic identity, and rejects missing, duplicated, or ambiguous mappings. The resolver continues to own inventories and diagnostics.

The focused fixture assertion gives DG-012 and DG-013 nodes S-001/S-002; DG-014 is empty; S-003 is excluded. S-001 is explicitly assigned to DG-013. In source order the three S-001 → S-002 occurrences have guards approved, retry, approved, and explicit targets DG-012, DG-013, none respectively; their handles are distinct. DG-012 selects only the first handle and DG-013 only the second. Both included nodes in DG-012 have endpoint-derived inclusion. The empty draft retains its warning.

`TMPDIR=/tmp pnpm exec vitest run tests/guidedAdditionV2Snapshot.spec.ts tests/diagramMembership.spec.ts tests/guidedAdditionV1Planner.spec.ts`: 80 passed before the additional form case; the focused v2 suite then passed all 3 tests. `TMPDIR=/tmp pnpm run build` was run after changes. An initial run exposed a loader rejection of primary type fields; after changing the generic loader validation, the focused suites passed. Existing diagram-membership tests exercise real-loader renames, delimiter and eligibility changes, disabled/removed capability, and invalid descriptors, but these do not yet prove every customization through the new snapshot. V1 planner regression tests pass.

Evidence supports the fixture portions of I1, I2, I6, I11, I12 and A03/A04 read data, and the occurrence identity portion of A09. This is not gate acceptance: the v2 contract schemas/public metadata remain outstanding, as do a loaded-bundle required-advanced-field mutation, snapshot-specific coherent customization tests, and an explicit proof with compiled ordering different from source ordering. UI, executor, assignment writes and their acceptance cases are not yet exercised here. Independent orchestrator review remains required.

Follow-up: a real-loader mutation restoring the declaration field to required/advanced now confirms that it appears in the initial form; the v2 focused suite passes 4 tests. This proves the generic staging behavior for that descriptor, though an independent second required-field configuration is still desirable. The subsequent build completed successfully.

## Gates 3–4 — workflow worker preliminary evidence (not accepted)

The v2 planner wraps the v1 ordinary authoring engine, adds a creation entry and enabled type labels, excludes metadata from ordinary type/endpoint pickers, and offers the existing-content flow with exact occurrence labels and additive target selection. The CLI uses the v2 runtime and executor in its normal dependency configuration; explicit v1 dependency overrides retain the existing test seam. Two real-loader planner assertions pass: required initial type with human label and empty draft review; and the guarded fixture's three separately identified relationships with existing assignments and endpoint inclusion in review.

`TMPDIR=/tmp pnpm exec vitest run tests/guidedAdditionV2Planner.spec.ts tests/guidedAdditionCli.spec.ts` produced 14 passes and 6 failures. Three failures exposed a missing-document bootstrap error in the new executor, being repaired separately. Three old v0.2 CLI scripts select a node type without the newly required entry choice and require adaptation without weakening their checks. Independent real-CLI creation also reached the correct picker and review, but could not save due to the bootstrap error. Consequently A01/A02 and Gate 3 are not yet accepted. Existing assignment has not yet been proven through real CLI, executor and exact source inspection; Gate 4 is not accepted. Named selectors, assignment of new content, reuse, anchored assignment, and recovery remain absent; Gate 5 invariants are violated and the workflow is incomplete.

## Gates 3–5 — executor worker evidence (pending independent review)

The v2 executor in `src/authoring/additionProposalsV2.ts` verifies proposal and inner v1 identity and context, exact existing handles, target declarations and shared eligibility; unions explicit targets and translates all edits to one `executeChangeOperations` candidate. It rejects raw reserved membership fields and excludes metadata anchors. V1 verification and warning construction are reused through bounded exports in `additionProposalsV1.ts`; warning binding uses the outer v2 proposal identity. No-op assignments return before mutation or journaling, including noncanonical already-satisfied source. Existing-node and exact-occurrence edge assignment, multiple targets retaining earlier membership, unknown target atomic rejection, stale revision/identity/handle rejection, no-op journal count, invalid metadata no-op rejection, and commit/undo are exercised by `tests/additionProposalsV2.spec.ts`. Source diagnostic-bearing inspection errors are retained.

`TMPDIR=/tmp pnpm exec vitest run tests/additionProposalsV1.spec.ts tests/authoringMutations.spec.ts tests/additionProposalsV2.spec.ts` passed 29 tests before subsequent additions; the focused v2 suite then passed six tests. `TMPDIR=/tmp pnpm run build` passed before the final bootstrap adjustment. A real CLI new-document proof exposed the empty bootstrap compile diagnostic; the executor was amended to allow the existing empty bootstrap only for a must-not-exist document, with full candidate validation unchanged. CLI proof and final build are pending at this writing.

These results support parts of A09, A10, A14–A16 and A18, but do not establish gate acceptance. V2 new content and diagram creation, incompatible cross-view target, bundle customization, altered warning acceptance, and direct malformed-shape cases need more focused write-side evidence; CLI integration and independent review remain outstanding. The executor needs a readability pass over long verification branches. No goldens were refreshed.

Follow-up: after the bootstrap correction, `TMPDIR=/tmp pnpm exec vitest run tests/guidedAdditionCli.spec.ts -t 'creates a missing document only'` passed and `TMPDIR=/tmp pnpm run build` passed. The warning helper now takes a typed minimal warning input rather than constructing a fake v1 proposal. Other gaps above remain.

Executor follow-up: direct tests now cover absent/existing declaration creation, same names with distinct IDs and duplicate-ID rejection; a new node and a new relationship with independently assigned endpoint; a real incompatible declared view with atomic rejection and no created-target leakage; an existing structural relationship without source movement; a real-loaded renamed declaration/property and semicolon delimiter through a committed write; outer-proposal warning-token replay rejection; raw node and relationship membership fields and forged reference/assignment shapes. The warning test also verifies that omitting `validate_profile` uses the loaded bundle fallback: the candidate still receives full validation and its duplicate warning requires acceptance. This fallback change is limited to v2. The v2 suite passed 13 tests before the final small forged-edge additions, and its two modified focused tests passed afterward. The combined v1, v2, mutation, and v2 CLI suite is running. The executor's candidate execution and major verification blocks were expanded for readability; some concise helper lines remain. Independent audit and overall gate acceptance remain pending.

Combined follow-up `TMPDIR=/tmp pnpm exec vitest run tests/additionProposalsV2.spec.ts tests/additionProposalsV1.spec.ts tests/authoringMutations.spec.ts tests/guidedAdditionV2Cli.spec.ts`: 41 passed. A subsequent stale-bundle direct test passed separately. The latest build briefly encountered an independently edited v2 planner type error; the workflow owner is correcting it and a final build remains necessary.

Latest executor build `TMPDIR=/tmp pnpm run build` passed after the workflow type fix. Independent workflow review identified branch draft reuse across node types and a likely named starting-node document-scope restriction inherited from v1; these were sent to the workflow owner for correction and verification. Raw membership action forgery and declaration form recovery findings were also sent and the owner reports fixes. Workflow acceptance remains pending those checks.

A09 follow-up: `TMPDIR=/tmp pnpm exec vitest run tests/additionProposalsV2.spec.ts -t 'compiled and source edge order differ'` passed. The fixture deliberately places S-009 relationships before S-001 in source while compilation orders S-001 first; two S-009 relationships are identical and only the selected second occurrence is changed.

## Orchestrator integration and independent acceptance

This section supersedes the preliminary worker statuses above. The remaining
integrated-suite result is recorded at the end; earlier transient failures were
implementation findings, not preexisting baseline failures.

The orchestrator read the changed contracts, exact occurrence mapping, shared
eligibility, executor translation, workflow transitions, client adapter, and
public metadata. GPT-6.1-Terra workers implemented bounded core, executor and
workflow assignments. The core worker independently audited the executor; the
executor worker independently audited workflow and authored the reuse and
supporting-reference tests. The orchestrator also authored an independent
acceptance suite and exercised the real CLI without injected proposal execution.
Workers hit account limits twice; the orchestrator completed the final schema,
entry-action, wording and warning fixes directly.

Corrections made during review:

- Required properties cannot be hidden behind optional disclosure. The generic
  loader now permits primary property fields, and required fields are staged
  initially even when the loaded authoring descriptor says advanced.
- Compiled relationship ordering cannot identify source occurrences. Source
  offsets and semantic identity establish a one-to-one mapping, including
  identical duplicates and CRLF input. Unresolved endpoint types produce a
  located authoring diagnostic instead of a generic exception.
- New-file bootstrap remains in memory until Save. Its empty parse state is
  allowed only for the explicit must-not-exist precondition; candidate content
  receives full validation, including when direct callers omit a profile.
- Saved targets are labelled as kept, while only pending targets can be
  deselected. Reviews describe actual newly included endpoints with names/IDs.
- Whole-document browsing under a named starting-node filter includes content
  outside the diagram's type. It retains the visible named context and ordinary
  relationship compatibility.
- Runtime restoration re-renders previous states and preserves confirmed targets
  through correction. Incompatible retained targets require another decision.
  The runtime also supplies the disclosure presentation hint and form-draft
  invalidation predicate; the client does not infer branch semantics.
- Exact reuse is offered after fields and before structural organization. A
  deliberate duplicate resumes organization; reuse drops insertion/movement
  intent and assigns the chosen occurrence.
- V2 does not relabel an unrelated document duplicate warning with the proposed
  relationship's endpoints. Friendly proposal wording is used only when that
  warning is unambiguous. V1's warning contract is unchanged.
- Documents containing only empty diagrams offer creation actions rather than a
  relationship browser with no semantic anchor.

### Current gate decisions

| Gate | Independent outcome |
| --- | --- |
| 0 | Accepted: frozen literal fixture, read-only failure reproduction, build and 214 baseline focused tests |
| 1 | Accepted: separate v2 shapes/schemas, retained v1 contracts, bundle-owned required form correction |
| 2 | Accepted: exact inventories/handles, compiled-vs-source reorder and CRLF, coherent real-loader mutations and invalid cases |
| 3 | Accepted: real CLI creation/Save/warning/Cancel, absent and existing targets, required human-readable type |
| 4 | Accepted: exact guarded/identical occurrence changes, additive multi-target writes, incompatibility rollback, stale refs, undo and no-op |
| 5 | Accepted: independent four-route proofs, scoped filters and expansion, explicit targets, endpoint assignment, reuse and recovery |
| 6 | Accepted: matching v2 exports and strict schemas, v1 retained, library-only restore/form presentation methods, task-oriented documentation |
| 7 | Accepted: fresh build, all 205 test files / 2,309 tests passing with four workers, documentation build and diff audit |

### Acceptance matrix

All entries below have concrete focused proofs; final regression outcome follows.

| Case | Evidence |
| --- | --- |
| A01 | V2 planner/CLI/executor tests: required type, empty warning, duplicate names, unique ID rejection |
| A02 | Real CLI Save/Cancel; v0.1/v0.2 standalone bootstrap compatibility; exclusive creation and stale target tests |
| A03 | Snapshot literal inventory; named member browser includes edge endpoints and excludes metadata/nonmembers |
| A04 | Real-loader no-enabled-types entry, no declarations return, empty eligible-content return, empty draft type browser |
| A05 | Independent `guidedAdditionV2Acceptance` and planner tests cover all four literal directions/selection orders, clear/reselect and scoped context |
| A06 | Each route broadens to S-003; review and real CLI source show intended expansion |
| A07 | No selector/type-only/one named/conflicting named contexts; incompatible supporting-reference suggestion; retained explicit targets |
| A08 | Executor and planner new-edge/new-endpoint tests; derived endpoints without redundant node membership; optional independent node target |
| A09 | Guarded and identical duplicates; exact whole-source comparisons; compiled order differs from source; selected occurrence only |
| A10 | Existing-target union, changed-list normalization, compatible multiple targets and real incompatible declaration rollback |
| A11 | Anchored endpoint-derived member receives explicit assignment; explicit member returns no-change without source/journal rewrite |
| A12 | Independent semantic identity tests distinguish guards and duplicate occurrences; reuse vs deliberate duplicate; structural resume |
| A13 | Valid INSTRUMENTED_AT reference remains selectable, explains primary ineligibility, and dry-runs successfully unassigned |
| A14 | Shared v1 organization regression tests; existing structural assignment source remains unchanged except membership |
| A15 | Revision/bundle/handle/target/identity/warning tampering; mixed candidate rollback and no created handles; Back/form correction and branch draft reset |
| A16 | Real-loader coherent declaration/property/delimiter/prefix/view/eligibility changes through snapshots, forms, metadata and committed assignment; invalid bundle rejection |
| A17 | Retained v1 runtime/executor/schemas and old CLI transcripts; v0.1 tree unchanged; helper, projections and LEGACY rendering regressions |
| A18 | Union-only translation, saved targets kept, pending deselection, direct no-op idempotence; no removal action/operation |

| Invariant | Independently checked implementation path |
| --- | --- |
| I1 | `resolveDocumentDiagrams` owns exact inventories and endpoint inclusion; no additional traversal |
| I2 | Resolver, runtime and executor share bundle-driven membership eligibility |
| I3 | Executor unions explicit sets; serialization uses the loaded delimiter; satisfied source is preserved |
| I4 | Snapshot span/identity mapping and revision-bound authoring handles; executor selects exactly one handle |
| I5 | Full candidate validation and bundle semantic identity; combined and named projection regressions retained |
| I6 | Named filters read semantic inventories before presentation filtering; type filters retain their own meaning |
| I7 | Runtime/filter actions are read-only; assignments are explicit reviewed proposal content |
| I8 | Shared v1 engine preserves routes/organization; v2 scoped selectors and restore preserve complete drafts |
| I9 | Runtime supplies candidates, action payloads, wording, review and presentation hints; executor alone constructs operations |
| I10 | Current source/bundle/proposal reverified; atomic candidate and exact warning consent; Cancel performs no verification/write |
| I11 | Empty metadata drafts remain discoverable, populate normally, save after warning, and require no render |
| I12 | Optional descriptor and enabled views govern capability; no language-version branch |

### Inspected CLI evidence and exact source results

Actual CLI captures are in `docs/evidence/sdd-add-named-diagrams/`:
`create-draft.txt`, `assign-existing.txt`, and `add-filtered.txt`. The orchestrator
read each complete transcript after focused acceptance passed. They are evidence
of runtime behavior, not a replacement for source/inventory assertions.

Creation writes one declaration with the selected type and no membership.
Existing assignment changes only the retry line from
`PRECEDES S-002 {retry} diagrams=DG-013` to
`PRECEDES S-002 {retry} diagrams="DG-012,DG-013"`; the full source is compared in
the CLI test. Filtered addition writes `PRECEDES S-003 "Standalone help"
diagrams="DG-012"` as one relationship line. S-003 receives no explicit
membership; DG-012 gains that occurrence and S-003, while every earlier
occurrence and saved membership remains intact.

### Checks and scope audit

- Baseline focused: 14 files / 214 tests passed; baseline build passed.
- Integrated focused before final small refinements: 22 files / 282 tests passed.
- Independent route/capability suite: 11 passed before the final metadata-only
  entry assertion was added.
- Final warning/executor/reuse/old CLI suites: 3 files / 36 tests passed.
- Initial default-worker `TMPDIR=/tmp pnpm test`: transient failures described below; superseded by the complete passing bounded run.
- Final `TMPDIR=/tmp pnpm run docs:build`: passed (normal bundle-size advisory).
- `git diff --check`: passed. No v0.1 bundle, parser, compiler, validator,
  projector, renderer, rendered corpus, existing test snapshot or golden was changed.

The changes preserve the initial `custom.css` and `progress.md` edits. Historical
completed reports remain intact. There are no new add-command selector flags,
helper/MCP commands, bulk operations, membership removals, persistent working
preferences or preview UI. Deferred diagram lifecycle operations remain outside
this feature.

Full-run follow-up: the first default-concurrency run completed 202 passing
files, with a 60-second TextMate script timeout, two worker communication
timeouts, and one newly added form-recovery assertion expecting “current”
where the runtime correctly displays the previous value and “Keep Scenario
Flow”. The assertion now checks that actual retention behavior; all five v2
CLI tests pass. No product behavior was weakened and no test timeout was
increased. The full suite is being repeated with four workers after a fresh
build to avoid the overloaded default worker pool. This is implementation-run
evidence, not an assertion of a preexisting baseline failure.

Timeout follow-up: the isolated TextMate and staged-spacing suites pass all
14 tests, including the original pnpm forwarding test and both slow spacing
proofs. The enum-retention CLI suite passes all five tests. The bounded full
run uses the corrected assertion and unchanged timeout limits.


## Final handoff

Accepted. `TMPDIR=/tmp pnpm run build` passed, followed by
`TMPDIR=/tmp pnpm exec vitest run --maxWorkers=4 --minWorkers=1`:
**205 files and all 2,309 tests passed**, with no worker errors (581.94 seconds).
The complete run includes the corrected enum-retention assertion, TextMate
forwarding, all ten staged-spacing proofs, all new v2 suites, and the existing
v1/helper/parser/validator/projection/renderer regressions. Documentation build
passed. The final whitespace check and protected-path audit passed.

All A01–A18 and I1–I12 are satisfied; no scoped invariant violation or required
implementation work remains. The source remains additive, exact-occurrence and
revision-bound. Existing v1 entrypoints and the v0.1 bundle remain supported.
The only remaining limitations are the explicitly deferred operations in the
implementation plan.
