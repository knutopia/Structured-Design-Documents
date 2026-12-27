# Linked templates in SDD

*Concept proposal for discussion. The examples describe intended behavior beyond SDD-Text v0.2.*

**A template is a named, reusable fragment of an SDD graph. An instance is a linked use of that fragment.** The author decides what the fragment provides, what the caller supplies, and which members the caller can refer to.

**A template can itself use templates.** A team can use a library dialog, make some decisions, leave others open, and give the result a name. A product can use either definition directly. This works for a single control, a whole interaction, or a service process.

## Three choices for the author

| Intent | Authoring choice | Result |
| --- | --- | --- |
| Show the same Global Navigation on two screens | Reference `C-900` twice | One product element. Edits apply everywhere it appears. |
| Give project deletion and dataset deletion different consequences | Instantiate *Confirm deletion* twice | Two distinct interactions. Each can have its own relationships and receive shared improvements. |
| Describe the detail page for every dataset | Mark Dataset detail *one per dataset* | One addressable design describes any number of product occurrences. |

The choices combine. A single instance of *Dataset detail* can repeat per dataset and refer to shared navigation. Drawing that same node in a second diagram changes none of these decisions.

## One kind of template, many sources

| Source | Example | Decisions contributed |
| --- | --- | --- |
| Library publisher | *Alert dialog*, *Button*, *Table* | The parts and behavior of a supplied control, with an optional reference to its implementation. |
| Product or design system team | *Confirm deletion*, *Searchable directory*, *Bulk action table* | How the parts cooperate, which decisions are fixed and what remains configurable. |
| Product author | *Delete project*, *Delete dataset* | Concrete instances with identities and connections to this product. |

Consider two teams using the same library *Table*. One builds a *Searchable directory* with a search field and filters. The other builds a *Bulk action table* with checkboxes and a rule that changing the filter clears the selection. A third team can use either template, combine them, or use *Table* directly. The rule about selection is part of the design knowledge that travels with the second template.

A designer can also start from scratch. *Approval process* could define a sequence of `Process` nodes and require a reference to a `Policy`. At the smallest scale, a template could contain a single `Component` with useful defaults. Neither example requires a new kind of product node.

Keep **library** and **user-defined** as useful descriptions of origin. A catalog distributes templates. Publishing a team's work in one preserves its authorship and its upstream sources. A mapping to a particular implementation is separate from those sources. A package dependency alone establishes no SDD relationship.

Reserve `Component` for a UI building block. Use *pattern* for the design idea a template may embody. Several templates can embody different solutions to the same problem.

## What can change?

A template contains ordinary nodes, explicit relationships and, optionally, other template uses. Its public interface has three parts.

| Part | What the caller does | Example |
| --- | --- | --- |
| **Values** | Supply content or accept a default | Set the confirmation label to “Delete dataset”. |
| **References** | Supply an existing node of the required type | Bind the operation to a product `SystemAction`. |
| **Exposed members** | Link to a particular member of this instance | Point a scenario step at the confirmation `ViewState`. |

**Fixed** structure applies to every instance. **Defaulted** inputs can be overridden. Clearing an override restores the current default. **Open** inputs need a decision from the caller. They can stay open in a reusable definition or draft. A missing required binding blocks compilation of the product instance and identifies the unresolved decision.

When using a template inside another, the author can fix an input, supply a new default, or pass the decision on to the next caller. They can connect exposed members and expose selected ones again. Using *Button* twice creates two roles with separate identities. Passing in an existing button deliberately shares it.

This also covers fixed reuse. A template with no inputs gives every instance the same internal design. If a design needs a different structure, compose a new template around the existing one or extract a new definition. The original stays understandable because its users can vary only what it exposes.

## Worked example — Confirm deletion

The [v0.1 small app example](../doc_site/small_app_example/small_app.sdd) names a *Delete Project Confirmation Dialog* without describing its controls. Imagine extending that design.

1. **Extract** the view as *Confirm deletion*. The original becomes the first instance. Keep `P-210 CONTAINS VS-210c` in the product. When extracting a larger fragment, review crossing relationships to identify shared targets, inputs that vary by use and members needed by outside callers.
2. **Compose** a library *Alert dialog* and a *Button*. The team adds `ViewState COMPOSED_OF Component` for the dialog and `Component CONTAINS Component` for its button. It requires the button to depend on a supplied operation, defaults the label to “Delete” and exposes the view as *confirmation*.
3. **Use** the result for Dataset Details. Add `P-222 CONTAINS VS-222a`, supply the dataset operation and override the label. A scenario can now refer specifically to the dataset confirmation.

| Member or input | Project instance | Dataset instance |
| --- | --- | --- |
| Exposed confirmation | `VS-210c` | `VS-222a` |
| Confirm button | `C-411` · Delete | `C-421` · Delete dataset |
| Supplied operation | `SA-411` · Delete project | `SA-421` · Delete dataset |
| Dependency | `C-411 DEPENDS_ON SA-411` | `C-421 DEPENDS_ON SA-421` |

Only `VS-210c` in this table comes from the example. The other IDs illustrate the proposed design.

**Who owns the dependency?** The team template requires the edge. The product supplies its target. Changing the dataset binding changes just that edge's target. The action retains its own identity and origin. A product-authored `ScenarioStep REALIZED_BY VS-222a` stays local even though it points into an instance.

Add a Cancel control once to the local definition and both instances gain distinct Cancel controls. Change the default label to “Confirm deletion” and only the project button changes. Removing the dataset override picks up that new default.

The same mechanism lets a team build *Reversible confirmation* by requiring a recovery action, or *Typed confirmation* by adding an input and specifying a verification rule. Capture purpose, applicability, rationale and acceptance criteria alongside the structure. A validator can check that a recovery action was supplied. Verifying that users can actually recover their work still requires evidence.

## How linked designs evolve

The authored source records definitions, instance uses, bindings and local relationships. Compilation resolves those uses into the product graph. Editing a derived member means editing its definition or a declared input at the appropriate level.

- **Keep links stable.** Each instance and each definition member, including each edge and nested use, has a stable key. Preserve the mapping from the instance and member path to ordinary node IDs across renames, reordering and compatible updates. An edge's origin uses its own member path. Two uses of *Button* remain distinguishable even if their labels match.
- **Keep origins inspectable.** Each derived node and edge carries its instance, defining template, resolved revision and member key. Nested uses retain the chain back to the original library. Record which values and endpoints came from local bindings. A locally added edge has its own origin, independent of either endpoint.
- **Keep updates reviewable.** Local edits flow to linked uses. Pin published templates and their dependencies to reviewed revisions. Preview the effects of an upgrade on all uses, preserving explicit bindings. If a member disappears, report each broken link or binding against the affected instance before adopting the change.

An author should be able to ask both “Where was this edge defined?” and “Which uses of this library dialog would this change affect, including those inside team templates?”

## How diagrams communicate the difference

Use a **named origin label** for provenance and a **stacked outline** for repetition. Both must make sense in a static export.

Consider an IA place map with an instance of *Project workspace*.

| Diagram mark | Meaning |
| --- | --- |
| Stacked enclosure labeled *From Project workspace* and *one per project* | Overview, Settings and Datasets belong to the same project. |
| Plain Settings inside it | One Settings place within that scope. It has no additional repetition of its own. |
| Stacked Dataset detail inside it, labeled *one per dataset* | A second unit of repetition within each project. An optional bound such as *0–5 datasets per project* is a separate decision. |
| Overview → Settings and Dashboard → Settings | The enclosure's origin covers the first connector. Mark the second *Local* when the product adds it. |

Declare repetition on an element or an explicit group. It can be authored directly or supplied by a template. Scope comes from the declaration, never from following every outgoing relationship. Shared navigation stays shared. The same rule describes one table row per holding or a group of service activities per claim line.

Show a common origin once when the scope is clear. If a named diagram shows only Settings, label it *From Project workspace · one per project* without importing hidden siblings or edges. Keep exceptions on their connectors. If two relationships share a drawn line, preserve both origins or draw them separately.

## Fit with SDD

The [language roadmap](../doc_site/using_sdd/core_evolution.md) proposes instantiable sections. [Component mapping](../doc_site/practical_applications/index.md#aligning-new-designs-with-existing-ui-components) is one application. Catalog use should remain an [explicit authoring operation](../Deferred/sdd_helper_future_template_options.md).

The [v0.2 bundle](../../bundle/v0.2/manifest.yaml) sets the baseline. A future language change would need to define the following behavior in the bundle first.

- **Authoring and compilation.** Resolve explicit template uses into ordinary nodes and edges governed by the [closed vocabulary](../../bundle/v0.2/core/vocab.yaml) and [relationship contracts](../../bundle/v0.2/core/contracts.yaml). Reject cyclic template expansion. An unused definition contributes no product content.
- **Identity and provenance.** Extend the [compiled graph contract](../../bundle/v0.2/core/schema.json) to carry origin and repetition without changing semantic edge equality. A [projection occurrence ID](../../definitions/v0.2/diagram_separation.md) is scoped to a compiled graph and cannot serve as a durable template member key.
- **Projection and rendering.** Carry the applicable facts through the [projection contract](../../bundle/v0.2/core/projection_schema.json). Preserve exact named diagram selection. Let [view policy](../../bundle/v0.2/core/views.yaml) govern disclosure and the renderer draw labels and stacks.

**First proof.** Extract the project dialog without breaking a reference, use it for datasets, add Cancel once, rebind only the dataset action and trace both dependencies back to their definition. Then show Settings alone with its origin and repetition scope intact. These examples exercise the model before introducing variant sets, arbitrary structural overrides or a catalog service.
