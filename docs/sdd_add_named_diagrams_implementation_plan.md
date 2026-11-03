# Named diagrams in `sdd add`: architecture and implementation plan

Status: implementation handoff; no implementation gates have been completed.

Intended implementer: a GPT-6.1 orchestrator with bounded worker assignments and independent gate review.

## 1. What this work should let a person do

An SDD document can describe both a normal checkout and payment recovery. A person should be able to create a named diagram for each, reuse nodes and relationships between them, and use `sdd add` to build either diagram without typing membership properties.

Deliver these capabilities:

1. Create a named diagram, including an empty draft.
2. Filter existing-node choices by a named diagram, while retaining diagram-type filtering.
3. Assign a newly created node or relationship to one or more compatible named diagrams. Suggest a diagram selected during browsing, and let the person change that suggestion.
4. Assign an existing node or exact relationship declaration to one or more compatible named diagrams.
5. Show existing assignments and explain when a node is included because it is an endpoint of an assigned relationship.

**Assignment is additive. Removal is explicitly out of scope at the user's request.** Existing memberships must survive every operation in this feature. Deselecting a proposed target before Save changes an unsaved choice; it never removes a saved membership.

This plan extends the existing guided addition experience. Keep the four relationship routes: outgoing or incoming, each with relationship-first or existing-node-first selection. Preserve their direction, decision order, source-organization choices, and final Save/Cancel review.

### Scope limits

The first release handles one semantic addition or one existing element per invocation, with any number of compatible target diagrams. A relationship addition may continue to create its one new endpoint.

Defer bulk selection of several existing elements, diagram creation inside another unfinished addition, diagram rename/type-change/deletion, assignment removal, persistent working-diagram preferences, preview UI, and new helper/MCP commands. Existing preview, discovery, and journal facilities remain available. Do not add `--diagram` or `--view` to `sdd add` in this release; selection happens in the guided interaction.

## 2. Authority and acceptance rules

Read the following in their stated roles. Archived guided-addition documents explain the existing experience; they do not override the current bundle or this feature's explicit scope.

| Role | Source | Use |
| --- | --- | --- |
| Machine authority | [v0.2 membership contract](../bundle/v0.2/core/contracts.yaml), [views](../bundle/v0.2/core/views.yaml), [authoring metadata](../bundle/v0.2/core/authoring.yaml) | Declaration fields, enabled types, eligibility, identity, reference encoding, forms, ID suggestions |
| Explanation of language behavior | [Named diagrams](../definitions/v0.2/diagram_separation.md) | Explain assignment and inclusion without inventing additional selection rules |
| Architectural guardrails | [AGENTS.md](../AGENTS.md) | Bundle authority, shared ownership, deterministic behavior, acceptance before snapshots |
| Existing interaction contract | [Guided Addition v1 architecture](<Done/[Done] guided_addition_api/[Done] guided_addition_api_v1_architecture.md>) | Four routes, scoped filters, typed choices, read-only guidance, revision-bound proposals, one Save decision |
| Existing user-facing examples | [Accepted transcripts](<Done/[Done] guided_addition_api/[Done] guided_addition_ux_acceptance_transcripts.md>) | Preserve the distinctions between relationship routes and understandable review wording |
| Prior implementation evidence | [Diagram separation report](v0.2_syntax_extension/diagram_separation_v0_2_implementation_report.md) | Locate reusable discovery, exact-occurrence, mutation, compatibility, and validation proofs |

There is no new visual-layout requirement. CLI transcripts and exact source/inventory assertions are the proof cases. Existing rendered outputs are regression evidence, not permission to change rendering.

### Non-negotiable invariants

| ID | Acceptance invariant | Authority |
| --- | --- | --- |
| I1 | A named diagram includes its assigned relationship occurrences, their endpoints, and explicitly assigned nodes. It gains no other relationships, ancestors, children, or paths. | `contracts.yaml`: `diagram_membership.selection` |
| I2 | Assignment accepts only enabled diagram types and compatible nodes/relationship endpoint triples. Supporting references and render visibility do not establish primary-member eligibility. | `views.yaml`: `projection`; `contracts.yaml`: `allowed_endpoints`; diagram definition |
| I3 | Assignment unions new targets with existing targets. It never replaces or subtracts saved membership. Generated lists follow the loaded delimiter and set rules. | User scope; `diagram_membership.references` |
| I4 | Updating an existing relationship changes exactly the selected source occurrence. Same endpoints and relationship type are insufficient identification. | `selection.edges: explicit_occurrences`; diagram definition's occurrence/handle distinction |
| I5 | Named selection preserves shared node identity, relationship semantic identity, full-document validation, and combined-view behavior. | Membership/identity contracts; diagram definition |
| I6 | Diagram-type filters retain their meaning. Named filters use actual semantic inventories, including endpoint-derived nodes, before render-detail filtering. | Existing guided architecture; diagram definition |
| I7 | A browse filter changes choices, not saved source. Assignment targets are explicit proposal content and are visible in review. | Read-only guided architecture; this feature's interaction design |
| I8 | The four relationship routes remain distinct. Filter changes rerender the relevant browse step and invalidate only dependent choices. | Guided architecture, sections 2 and 8 |
| I9 | The shared runtime supplies choices, actions, explanations, and review. The CLI renders them. The executor alone converts semantic proposals to mutations. | Guided architecture, sections 2 and 12 |
| I10 | Save verifies the entire candidate against the same revision and bundle fingerprint. Cancel writes nothing. A rejected candidate applies none of its edits. | Guided architecture; existing mutation contract |
| I11 | Empty diagrams are valid drafts with the bundle's warning. They remain discoverable and can be populated. | `diagram_membership.diagnostics`; diagram definition |
| I12 | Capability follows the loaded descriptor and view enablement, not a language-version string or literal keyword. Bundles without named support retain ordinary addition. | Bundle authority; optional membership descriptor |

The following sections make product decisions where the language leaves interaction choices open. They do not change language semantics.

## 3. The intended interaction

### 3.1 Entry actions and diagram creation

For an existing document with named-diagram support, the unanchored entry page offers:

1. Add a standalone node.
2. Add a relationship.
3. Create a named diagram.
4. Add an existing node or relationship to a named diagram.

For a missing document, offer standalone-node creation and named-diagram creation. Creating the file remains part of Save. Existing-content actions require existing content. If the bundle has no named support, retain the current entry behavior.

If the descriptor exists but no view enables named diagrams, explain that this bundle currently offers no named diagram types and retain ordinary addition. If types are enabled but no diagrams have been declared, the existing-content action explains that a diagram must be created first and returns to the entry choices. Neither case opens an empty required picker.

With `--node`, preserve the existing four relationship-route choices in their current order. Add a separate choice to assign that node to a named diagram. A diagram metadata declaration is not a semantic relationship anchor; give a clear diagnostic if supplied as one. The ordinary starting-node picker excludes metadata declarations using the bundle descriptor.

The dedicated creation action uses the descriptor's declaration type. The ordinary v2 semantic-node picker omits that declaration type to avoid offering two competing creation routes.

Creation collects the suggested editable ID, name, optional description, and required diagram type in the initial form. Use the established field order, with the required type included before the form can be submitted. Display human-readable view names; submit their exact bundle IDs. Preserve bundle validation of nonempty names and unique IDs; duplicate diagram names are allowed.

Reuse ordinary top-level placement and new-file behavior. The review identifies the diagram by name, ID, and type, and states that it has no members yet. Preserve the empty-diagram warning and its existing warning-acceptance mechanism. Saving a draft must not require successfully rendering it.

### 3.2 Filtering by type or by named diagram

Keep the filter control in the existing browse locations. Its choices distinguish:

- All diagram types.
- A diagram type, such as Scenario Flow.
- A named diagram, such as Normal checkout — DG-012 — Scenario Flow.

A named diagram fixes the applicable view type. Use a single discriminated selection so the state cannot contain conflicting type and named-diagram selectors. Choosing a type replaces the named selection for that browse context; choosing All clears it. These actions never change saved assignments.

Show a named diagram's name, ID, type, and semantic node/relationship counts. An empty draft is still selectable. Counts and node lists come from the membership resolver, not from rendered SVG or a compact-detail projection.

| Current task | Effect of selecting a named diagram |
| --- | --- |
| Choose a starting node | List included nodes, including nodes included through relationships |
| Choose a standalone node type | List eligible types, even if no node of that type is already a member |
| Choose a relationship type | Use its declared view for relevance and annotate whether the relationship can be assigned to it |
| Choose an existing endpoint | List included nodes that satisfy the selected direction and endpoint constraints |
| Choose an existing element to assign | List eligible document content available to add; show current inclusion/assignment status |

For the relationship-first route, treat its combination picker and subsequent endpoint picker as one browse context. Carry its named selection into the endpoint picker visibly. This is an intentional extension of the current flow, whose endpoint picker has no diagram filter. The starting-node context and each relationship route remain separate; do not silently apply a starting-node filter to a later route.

A named endpoint/starting-node picker offers **Browse the rest of the document** and **Show this diagram's nodes**. The first broadens node search while retaining the visible named selection as context. Normal relationship compatibility still applies. Annotate nonmembers so the person can predict an expansion of the diagram. Keep the existing Create new endpoint action where that route allows it.

Preserve valid cross-diagram relationship choices. Explain when a choice cannot be assigned to the selected diagram. Such a choice can still create a valid document relationship with other compatible assignments or no assignment. A bridge label is never permission to assign an otherwise ineligible relationship.

If the list is empty, explain why and retain useful exits: change/clear the filter, browse the document, create a permitted node, or go back. Do not turn an empty diagram into a dead end.

### 3.3 Choosing assignments for new content

After the content and source-organization choices are complete, supply a concise assignment choice before final review. Membership is an ordinary part of authoring, not an optional raw-text property hidden among advanced details.

| Browsing history on the current branch | Initial suggestion |
| --- | --- |
| No named diagram selected | No assignment; offer compatible named diagrams |
| Only a diagram type selected | No assignment; a type does not identify a particular diagram |
| Exactly one distinct named diagram remains selected | Suggest that diagram if the element is eligible |
| Different browse contexts retain different named diagrams | No inferred winner; ask the person to choose explicitly |
| The selected named diagram is incompatible | Explain incompatibility; offer compatible diagrams or no assignment |

For a single compatible suggestion, offer Add to that diagram, Choose diagrams, and Leave unassigned. The multi-diagram chooser shows selected targets and a Done action. A client can implement it as repeated numbered choices; terminal checkbox support is not required.

Changing/clearing a browse selector recomputes suggestions. Once targets have been explicitly chosen, a later content change rechecks them. If a target becomes incompatible, require a new assignment choice; never silently drop it. Back restores the previous draft state, and abandoning a branch discards that branch's choices.

Assignment rules by content:

- Standalone node: assign that node to the chosen targets.
- Relationship between existing nodes: assign the new relationship. Its endpoints become included without writing node memberships.
- Relationship with a new endpoint: use the same relationship assignment. Offer a secondary choice to assign the new node independently, with its own compatible targets; default to no explicit node assignment. Explain that an independent assignment keeps the node included separately from its relationships.
- No declared diagrams: state that none exist and continue without assignment. Creating a diagram inside this unfinished operation is deferred.

The review lists what will be assigned, the target names and IDs, and newly included endpoints. It states any decision to leave a new relationship unassigned. Existing semantic organization choices remain visible separately from diagram membership.

### 3.4 Assigning existing content

The new entry action follows this sequence:

1. Choose an existing named diagram. This is an assignment target, not merely a browse filter.
2. Choose Node or Relationship.
3. Browse eligible content throughout the document, including nonmembers. Show the chosen diagram throughout.
4. Select one exact element.
5. Optionally add more compatible target diagrams.
6. Review and Save or Cancel.

The anchored-node action starts at target selection with the element already known. Both entry paths use the same assignment machinery.

For nodes, distinguish **explicitly assigned**, **included through a relationship**, and **not included**. A node included only through a relationship can receive an explicit assignment. Do not confuse that operation with a no-op.

For relationships, display direction, endpoint names/IDs, type, and distinguishing trigger/condition/effect/property values. If these still do not distinguish declarations, add their source line numbers. Membership updates use the revision-bound authoring handle; the display text is not an identifier.

Already-explicit assignments are marked as such. The person can choose another element or add another target. If every requested assignment already exists, report that nothing needs saving; do not rewrite source or create an empty journal entry. Executor-side idempotence must also hold when a caller submits such a proposal directly.

### 3.5 Reusing a relationship during an addition

The explicit existing-content flow is the primary way to reuse relationships. Also offer reuse when a proposed relationship between existing endpoints exactly matches one already present.

Compare after relationship fields have been collected, using the bundle's semantic identity contract. A relationship with a different condition is not an exact match. Show each matching occurrence separately and offer assignment of that occurrence to diagrams. Keep the existing ability to deliberately create another relationship, subject to its duplicate warning. Never silently substitute an existing occurrence for a requested new relationship.

Reuse changes the proposal to an existing-element assignment. Discard new-relationship insertion and movement choices; assigning membership must not move either endpoint. This shortcut is unavailable for a relationship with a newly created endpoint.

### 3.6 Review, errors, and cancellation

One ordinary Save/Cancel review remains the commit point. Guidance, filter changes, and assignment selection are read-only. Cancel performs no verification or write. Save verifies the exact proposal, then commits it if accepted under existing warning rules.

Example review for an existing relationship:

> Add “Continue → Payment” to Normal checkout (DG-012).
> Payment will also be included as the relationship's endpoint.
> Keep its existing assignment to Payment recovery (DG-013).

Keep form values when correctable input fails, show the specific field problem, and allow correction/back/cancel. At final verification, invalid membership anywhere in the candidate is an error. Explain the relevant source location; do not provide a force path or silently fall back to combined content. Membership repair is outside this additive workflow.

## 4. Current implementation and architectural changes

The reusable implementation is already substantial. Extend it at the following seams rather than building membership logic in the CLI.

| Module | Current entrypoints/files | Required work |
| --- | --- | --- |
| Bundle loading and forms | `loadBundle`, `createGuidanceCatalog`, `createNodeFieldDefinitions`; `src/bundle/guidedAuthoring.ts` | Fix required declaration-type presentation; expose named support and enabled-view choices generically |
| Diagram semantics | `src/diagrams/resolveDiagrams.ts` | Share eligibility and reference-set interpretation with authoring while preserving selection behavior |
| Guided document snapshot | `src/authoring/guidedAddition/snapshot.ts`, `sharedContracts.ts` | Add a versioned named-aware snapshot with inventories, explicit assignments, and exact relationship details |
| Guided workflow | `src/authoring/guidedAddition/v1/` | Reuse route/form/organization machinery; add versioned creation, filters, assignment, and reuse actions |
| Proposal executor | `src/authoring/additionProposalsV1.ts` | Add a versioned proposal path for existing-element assignments; share verification/mutation infrastructure |
| Source mutation | `src/authoring/mutations.ts` | Reuse property operations, canonical membership serialization, atomic validation, and journal behavior |
| Human CLI | `src/cli/guidedAddition.ts`, `src/cli/program.ts` | Present the new runtime pages; retain thin-client ownership |
| Public contracts | `src/index.ts`, `src/authoring/contractMetadata.ts`, `contractResolution.ts` | Publish matching versioned shapes, resolved metadata, and capability descriptions |

### 4.1 Bundle changes and their consumers

The current canonical declaration form marks `diagram_type` as both required and advanced. A read-only check during exploration selected Diagram in the current runtime, received only ID/name/description fields, and then failed with `guided_addition.required_field_missing: diagram_type is required`.

Change the declaration type field's prominence to primary in `bundle/v0.2/core/authoring.yaml`. Also correct generic form grouping: every required field belongs in the initial applicable form, even when its descriptor marks it advanced. Optional advanced fields remain behind the existing details choice. Validate required values after that form has offered them. Cover another required-field configuration through a loaded bundle mutation.

| Bundle location | Consumer and purpose | Expected change |
| --- | --- | --- |
| `core/authoring.yaml`: declaration form, ID suggestions, `choices_from` | `loadBundle` → `createGuidanceCatalog` → form/page construction | Required form correction; keep type choices derived from enabled views |
| `core/contracts.yaml`: `diagram_membership`, endpoint triples, duplicate identity | Shared diagram semantics and executor verification | Reuse current rules; do not change membership semantics |
| `core/views.yaml`: named enablement and projection selectors | Shared eligibility and discovery | Reuse current rules; do not infer eligibility from guided role/visibility metadata |
| `core/vocab.yaml`, `core/schema.json`, validation profiles | Existing parsing, compilation, and validation | No planned feature change |

The declared type/property names, reference delimiter, ID prefix, and enabled views must all remain bundle-derived. The CLI wording and workflow actions are product behavior; they may live in the shared guided runtime. If implementation discovers a genuinely new spec convention, extend bundle types, loading, validation, and consumers before relying on it. Record that extension at the gate where it becomes necessary.

No parser branch is needed. Existing source continues through `loadBundle(...)` and `createParserSyntaxRuntime(bundle)`.

### 4.2 Shared eligibility and membership data

Extract only the reusable checks already owned by the diagram resolver:

- Capability and valid target declaration/view resolution.
- Node-type eligibility for a view.
- Relationship eligibility from its type and exact endpoint types.
- Parsing and normalization of explicit membership references under the loaded descriptor.

Use these checks in the resolver, guided candidate builders, and proposal verification. Return eligibility with a useful reason, so the runtime can explain an incompatible choice without parsing diagnostic text. Keep relationship rendering roles separate from assignment eligibility.

`resolveDocumentDiagrams` remains the authority for derived inventories and inclusion reasons. Do not maintain a second graph traversal or infer members from nesting. Sharing predicates must preserve its existing diagnostics, ordering, and no-closure behavior.

### 4.3 Named-aware snapshot

Build the new snapshot from the same inspected source and compiled graph already available during snapshot creation. Retain the complete document, revision, bundle fingerprint, and source-order data; filter views over it rather than truncating it.

The named-aware data needs:

| Record | Required information |
| --- | --- |
| Capability | Whether the descriptor exists; enabled declaration types/views as resolved from the bundle |
| Diagram | Declaration handle, ID, name, view ID, counts, diagnostics, member node IDs, exact relationship handles, inclusion reasons |
| Node | Existing identity/placement data plus explicit diagram IDs |
| Relationship | Authoring handle, endpoint IDs/types, relationship type, annotations/properties needed for identity and display, explicit diagram IDs, source span/line |

Map compiled relationship occurrences to inspected source handles using source spans and verified identity. Check a one-to-one correspondence. Compiled source-edge IDs and authoring handles are different identifiers; neither is a durable cross-revision ID. Never join them by endpoint triple, global array position, or semantic identity alone. Identical duplicate occurrences must remain distinguishable. Fail with a diagnostic if an exact mapping cannot be established.

Preserve raw source through the existing inspection/mutation system; the snapshot's parsed sets are for reasoning. A no-op must not normalize unrelated or already-satisfied authored values. Apply sorted, unique serialization only to a membership property actually changed by this proposal.

### 4.4 Versioned interfaces

Use Guided Addition workflow/proposal version **2.0** for the new shapes. This is independent of SDD language/bundle version 0.2 and the overall helper contract-index version. Existing `browse_filters.diagram_id` means a view ID, and the v1 proposal has no existing-element assignment variant; silently changing either would be ambiguous.

Expose `createGuidedAdditionRuntimeV2` and `applyAdditionProposalV2`, with a named-aware snapshot entrypoint and versioned public types. Preserve the existing v1 exports, accepted v1 shapes, filter meaning, and proposal identity verification. Reuse internal candidate, form, organization, and mutation machinery. Avoid copying the entire v1 planner/executor into a second implementation; extract shared behavior in bounded, regression-tested changes.

The v2 CLI uses the new runtime even with a bundle lacking named support, in which case it offers the existing ordinary-addition experience. V1 callers remain limited to their established interface. Both paths use the current shared semantic rules. Do not require consumers to migrate to use old features.

Define the following concepts in the contract gate; exact internal names can follow repository style:

| Concept | Shape and meaning |
| --- | --- |
| Browse selector | One of all types, a view ID, or an authored diagram ID. A named selector also records whether node browsing is limited to members or broadened to the document. |
| Existing element reference | Tagged node or relationship reference, bound to the snapshot revision. Relationship references contain an exact authoring handle. |
| Assignment choice | Element reference plus selected diagram IDs. Store explicit choices separately from filter-derived suggestions. |
| Proposal intent | Create node, create relationship with optional new endpoint, create diagram, or assign existing element. |
| Assignment effect | Existing explicit target set, targets being added, resulting set, and endpoint inclusions to explain. Effects are derived and checked, not caller-authorized source edits. |
| Result/page | Existing step/complete model plus a no-change completion for an already-satisfied assignment. All page choices carry typed actions. |

The v2 proposal contains semantic content, additive assignment intent, document/bundle preconditions, and existing organization decisions where applicable. It contains no arbitrary low-level operations. Creating a diagram reuses ordinary node insertion with the bundle declaration type; it does not require a second source representation.

For v2, the dedicated assignment channel owns the reserved membership property. Omit that property from raw advanced node/relationship forms, and reject a caller that tries to supply both raw membership and assignment intent. This prevents two competing ways to describe the same edit. Keep v1 input compatibility at its existing interface.

Give v2 metadata shapes their own identifiers and schemas. Preserve existing v1 identifiers and schemas rather than relabeling them as v2. A v1 request or saved proposal must never acquire named-filter meaning through an implicit version conversion.

Treat any extra caller-supplied review/effect data as untrusted. Recompute the effect from the current source during execution. Canonical proposal identity includes the version and assignment targets; warning acceptance is bound to the exact candidate and warning set.

### 4.5 State and page responsibilities

Keep one caller-carried state and explicit progress variants. Store:

- The unchanged document/bundle binding and selected relationship route.
- Per-browse-context selectors, with explicit return destinations for filter pages.
- New content or the exact existing element being assigned.
- Confirmed assignment targets, distinct from suggested targets.
- Existing semantic organization choices and accepted movement effects where applicable.

The runtime computes every option and explanation. The client does not calculate eligibility, look up memberships, synthesize source, interpret display text, or choose an occurrence. Back navigation must restore selectors, targets, content, and proposed effects together.

Required page families are declaration creation, selector selection, existing-element selection, assignment-target selection, exact-existing-relationship reuse, and review content. Reuse ordinary choice/form mechanics; add a general mechanism only where an actual required interaction needs it.

### 4.6 Executor behavior

For each Save request:

1. Reload the source and bundle through the existing authoring path and verify preconditions, version, proposal identity, element references, and target declarations.
2. Resolve current memberships and verify each requested target using the shared eligibility checks.
3. Derive the resulting explicit membership as existing targets union requested targets. For a new element, start with the empty set.
4. Translate to existing insertion/property operations. Existing-element assignment uses `set_node_property` or `set_edge_property`; it never inserts a duplicate relationship, moves source, or emits removal operations.
5. If nothing changes, return the no-change result before mutation/journaling.
6. Evaluate all operations as one candidate using the existing atomic executor. Keep full-document validation and membership checks.
7. Preserve dry-run/commit warning binding, source comments and unrelated properties, canonical list serialization, and undo records through the existing journal.

For new relationships, membership belongs to the relationship line. Endpoint inclusion is derived. Write explicit node membership only if the proposal independently requests it. Assigning an existing structural relationship does not invoke the source-reparenting machinery.

## 5. Proof cases and acceptance matrix

Create an independent small fixture specifically for this feature. Do not use snapshots to decide its expected membership.

The principal fixture should contain two same-type diagrams and a third empty one; a shared decision node; two relationships with the same source/target/type but different conditions; another identical duplicate occurrence; a node included only through an assigned relationship; and a standalone eligible nonmember. Add a separate cross-view case with a valid supporting/reference relationship that cannot be assigned to the selected diagram.

Keep the fixture semantically valid under the selected profile, including decision markers required by the full graph. Record a literal expected table of explicit assignments, included nodes, and exact selected occurrences before implementation tests or transcript snapshots are written.

| Case | Required proof |
| --- | --- |
| A01 Create draft | Required type is actually offered; empty draft saves with the expected warning; duplicate names and unique IDs work |
| A02 Missing file | Create either a standalone node or diagram on Save; Cancel leaves the file absent |
| A03 Named node filter | Includes explicit members and assigned-edge endpoints; excludes unrelated nodes and metadata declarations |
| A04 Empty/unavailable choices | An empty diagram can be populated; no declarations, no enabled views, and no eligible candidates each have a clear explanation and usable exit |
| A05 Four relationship routes | Incoming/outgoing direction and both selection orders survive named select/change/clear and Back |
| A06 Endpoint expansion | Browse outside a named diagram, select an eligible nonmember, then review and save the intended inclusion |
| A07 Suggested targets | No named filter, type-only filter, one named filter, conflicting named filters, and incompatible suggestions follow section 3.3 |
| A08 New relationship | Assigning it includes endpoints without redundant explicit node assignments; unrelated edges remain unselected |
| A09 Existing relationship | Select one guarded occurrence and change only that line; distinguish identical duplicate occurrences by source identity |
| A10 Multiple targets | Add membership across compatible diagrams, preserve existing targets, normalize the changed list, reject any incompatible target atomically |
| A11 Existing node | Explicitly assign an endpoint-derived member; recognize an already-explicit assignment as a no-op |
| A12 Existing-edge reuse | Exact identity offers reuse; different guards do not; deliberately inserting a duplicate retains the existing warning behavior |
| A13 Ineligible supporting edge | Explain why it cannot be assigned; valid document addition remains available without an invalid membership |
| A14 Source organization | Existing assignment never moves nodes; new structural additions retain established nesting/organization behavior |
| A15 Recovery and integrity | Back, Cancel, correctable form errors, stale revision/bundle, forged references, altered targets, and changed warning sets behave predictably |
| A16 Bundle authority | Coherent real-loader changes to declaration/property names, delimiter, ID prefix, enabled views, and eligibility change offered choices and persisted behavior |
| A17 Compatibility | V1 public callers, v0.1 ordinary addition, combined/named projections, helper mutation paths, and existing LEGACY rendering behavior retain their contracts |
| A18 Additive scope | No UI action or accepted v2 proposal subtracts saved membership; unselected pending targets do not affect saved targets |

For A16, mutate all dependent bundle references coherently and use `loadBundle`, not an in-memory object with a fabricated fingerprint. Test both valid customization and invalid bundle rejection. For A09, include source ordering different from compiled ordering. For A15, test rejected mixed changes leave both source and created-target results consistent.

## 6. Gated implementation sequence

Each gate ends with a short evidence entry in `docs/sdd_add_named_diagrams_implementation_report.md`, created by the implementer. Record changed files, commands and outcomes, satisfied invariant/case IDs, violations, and acceptance. A green test suite does not override a failed invariant. The orchestrator advances only when the listed exit criteria are met; successful gates do not require another user confirmation.

### Gate 0 — Establish the starting point and freeze expected behavior

Owner: orchestrator.

Work:

- Read the sources in section 2 and current code at the seams in section 4.
- Record the working-tree baseline and preserve unrelated edits. During planning, `docs/doc_site/.vitepress/theme/custom.css` and `progress.md` were already modified; inspect their current state rather than assuming that remains the complete list.
- Reproduce the Diagram required-field failure without modifying a real document.
- Run the existing focused guided-addition, diagram-membership, and proposal tests. Separate preexisting failures from new failures.
- Define the principal fixture inventory and short human-readable expected transcripts for creation, assignment of one existing relationship, and a named-filtered new relationship.

Exit: cited invariants, expected source/inventories, and baseline outcomes are written down. No unresolved question about membership semantics is being delegated to implementation guesses.

### Gate 1 — Freeze the versioned contracts and bundle ownership

Owner: contract/core worker; orchestrator reviews compatibility.

Work:

- Define v2 snapshot, selector, action, progress, proposal, review, and no-change result shapes from section 4.4.
- Specify v1 retention and the shared internal helpers to extract. Identify which files each worker owns.
- Correct the bundle form prominence and generic required-field staging with focused tests.
- Establish the public export and contract-metadata changes needed for v2. Add declarations/schemas at this gate; publish only functional runtime entrypoints as later gates land.

Exit: representative values type-check and match schemas; v1 field meanings and proposal identity remain unchanged; required declaration type is reachable; no string convention has moved from bundle data into code. Contract shapes are stable enough for executor and workflow work to proceed independently.

### Gate 2 — Build shared eligibility and exact snapshot data

Owner: core worker.

Work:

- Extract common eligibility/reference interpretation with resolver regression coverage.
- Build the named-aware snapshot, exact source-occurrence mapping, explicit assignments, and derived inclusion explanations.
- Cover unsupported bundles, disabled views, empty diagrams, malformed metadata, duplicate names, and identical edge occurrences.
- Exercise coherent loaded-bundle mutations for capability, naming, delimiter, and eligibility.

Exit: independent fixture inventories match exactly; A03, A04's read-data requirements, A09's occurrence mapping, and A16's read-path checks pass. Existing resolver selection and projection tests remain unchanged. No UI-local membership resolver is needed.

### Gate 3 — Complete diagram creation through the real CLI

Owner: workflow/client worker, with executor owner for versioned execution plumbing.

Work:

- Implement the v2 creation entry and required initial form.
- Reuse node insertion, source ordering, bootstrap, Save/Cancel, warning acceptance, and journal machinery.
- Connect the new runtime to the CLI while retaining ordinary addition for bundles without named support.
- Capture and inspect transcripts for existing-file creation, missing-file creation, empty-draft warnings, and cancellation.

Exit: A01 and A02 pass end to end. The source contains the expected bundle-derived declaration and nothing else. The existing four routes still work. Creation is usable without manually entering a hidden property or bypassing validation.

### Gate 4 — Prove exact assignment of an existing relationship

Owners: executor worker and workflow worker, against Gate 1 contracts.

Work:

- Implement additive existing-element verification/translation, exact handles, membership unions, no-change results, and source-preserving atomic application.
- Implement the minimum guided path: choose diagram → relationship → exact occurrence → targets → review → Save.
- Use the principal guarded/duplicate fixture. Include multiple targets and a deliberately incompatible target submitted directly to the executor.
- Prove Cancel, stale references, failed candidates, and undo via the existing journal interface. This does not add a guided undo/removal feature.

Exit: A09, A10, A18, and the relevant A15 cases pass through the real shared executor and CLI. Independently inspect that only the chosen occurrence changed and all prior memberships survived. Do not broaden the UI or refresh transcript snapshots to conceal a failure here.

### Gate 5 — Integrate named filtering and assignment into all addition routes

Owner: workflow worker; client worker handles presentation mechanics only.

Work:

- Implement type/named/all selectors, member/document browsing, same-context endpoint carry-forward, and empty-list recovery.
- Add filter-aware assignment suggestions, explicit multi-target selection, and independent new-node assignment where requested.
- Complete all four relationship routes and standalone-node addition with the new assignment step.
- Add existing-node assignment, its anchored entry, inclusion explanations, and no-op completion.
- Add the exact-existing-relationship reuse shortcut after semantic fields are known.
- Preserve entered content across recoverable form errors and restore complete draft state on Back.

Exit: A03–A08 and A11–A14 pass as behavior assertions and inspected transcripts. Each route preserves its selection order and literal direction. No selected assignment is silently changed by a filter or content change. Required choices remain available for an empty diagram and for eligible nonmembers.

### Gate 6 — Finish public contracts, regression coverage, and documentation

Owners: contracts/docs worker and independent reviewer.

Work:

- Finalize v2 exports, static/resolved metadata, schemas, capability descriptions, and independent version fields. Retain v1 entrypoints and their tests.
- Extend architecture and executor tests to cover tampered state/proposals and ensure the CLI does not reconstruct semantics.
- Complete A15–A17 across public library, CLI, and existing helper/mutation behavior.
- Update `docs/toolchain/architecture.md` with technical structures. Update the public CLI guide, named-diagram guide, helper capability explanation, and root README with user tasks and accurate feature scope. Correct obsolete nearby statements about unsupported guided workflows or default bundle selection when touched.
- Keep historical completed reports intact. Record this implementation in a new companion report, not by rewriting the historical evidence.

Exit: runtime and published metadata agree; examples describe real supported actions; neither documentation nor UI offers removal, bulk operations, new CLI flags, or new guided helper/MCP commands. Compatibility cases pass without weakening old assertions.

### Gate 7 — Integrated acceptance and handoff

Owner: orchestrator; independent reviewer checks invariants and transcripts.

Work:

- Run the complete appropriate checks once after integration, including build/full tests and documentation build if public docs changed. Use `TMPDIR=/tmp` for commands that may create temporary files.
- Inspect all acceptance transcripts and exact source/inventory assertions. Review the diff for hidden spec literals, accidental membership replacement, wrong occurrence joins, metadata endpoints, and CLI semantic logic.
- Review bundle mutations and capability absence through the real loader. Confirm v0.1 bundle files are unchanged.
- Refresh only downstream evidence whose expected behavior has already passed acceptance. Do not regenerate rendering corpora merely because bundle metadata changed; first establish whether artifact content is affected.
- Finish the companion report with every A01–A18 and I1–I12 status, test commands/outcomes, any baseline failures, and remaining limitations.

Exit: every scoped acceptance case and invariant passes, or the work is explicitly reported incomplete with a concrete blocker. The final summary names what changed, why, how it was checked, and any remaining limitation. No gate may be marked accepted solely because worker tasks ended.

## 7. Orchestrator delegation and verification

Run Gate 0 before delegation. After Gate 1 freezes interfaces, delegate bounded work with these ownership areas:

| Assignment | Main ownership | Required handback |
| --- | --- | --- |
| Core and bundle | Bundle forms/validation, diagram semantics, snapshot | Shared interfaces, exact inventory/identity proofs, bundle-mutation evidence |
| Executor | Versioned proposal verification and translation; shared mutation integration | Atomic additive edits, stale/tamper/no-op proofs, preserved source evidence |
| Workflow and CLI | State/pages, candidate choices, review, prompt adapter | Route transcripts, named/whole-document browsing, suggestion and Back behavior |
| Review and docs | Acceptance audit, metadata/docs after interfaces settle | Independent invariant findings and accurate public descriptions |

These are ownership areas, not a requirement to run four workers simultaneously. Respect available concurrency. Serialize edits to shared contract files, `forms.ts`, the central planner, and contract metadata. The orchestrator owns integration and decides when a gate is accepted. A worker may not certify its own proof case as sufficient without the orchestrator checking the concrete output.

Every worker assignment must include: the gate and acceptance IDs; owned files; required predecessor interfaces; scope exclusions, including additive-only membership; commands to run; and the concrete evidence to return. Workers should report discoveries that contradict the plan rather than introducing an unreviewed local workaround.

Use current `package.json` scripts. Representative targeted suites to select from are `guidedAddition*.spec.ts`, `additionProposalsV1.spec.ts`, new v2 equivalents, `diagramMembership.spec.ts`, `diagramHelperIntegration.spec.ts`, `diagramSeparation*.spec.ts`, and `authoringMutations.spec.ts`. Broaden tests once after integration, and rerun after changes/failures that justify it. A documentation-only planning handoff does not require running these implementation checks now.

Stop the affected gate and report the concrete conflict if exact occurrence mapping is ambiguous, a required rule cannot be expressed by the bundle, assignment would remove a saved target, or a proposed evidence refresh would hide a failed acceptance case. Continue independent authorized work. Resolve the architecture or contract problem before proceeding; elapsed time or green unrelated tests do not waive it.

### Suggested implementation-thread instruction

> Implement `docs/sdd_add_named_diagrams_implementation_plan.md` using its architecture, acceptance matrix, and gates. Start with Gate 0. You are the orchestrator: assign bounded worker tasks after contracts are settled, integrate their work, and independently check each gate's evidence. Membership changes are additive; removal is out of scope. Preserve unrelated working-tree changes and the existing four relationship flows. Continue through accepted gates without routine confirmation requests. Produce the implementation and a companion acceptance report; report the work incomplete if any scoped invariant still fails.

This file is the handoff artifact. Creating or messaging an implementation thread is a separate user action.
