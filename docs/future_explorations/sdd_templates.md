# Linked templates in SDD

*Design proposal for discussion. The examples explore possible additions to SDD beyond v0.2.*

A team is designing two searchable directories. People looking for a project need to filter by status and owner. People looking for a dataset need to filter by format and date. The team wants both directories to behave consistently. For example, clearing the filters should leave the search text in place so that people can broaden their search without retyping it.

Which decisions could the team make once, and which would it leave to the designer of each directory?

## Templates and instances

A **template** is a named definition of a reusable section of SDD content. It describes design elements and the relationships between them. It can also explain why particular design decisions were made and when they apply.

In this example, the team could define a *Searchable directory* template. It would describe how search, filtering and the display of results work together, including what happens when someone clears the filters.

An **instance** is a particular use of a template in a design. *Projects* and *Datasets* would be two instances of *Searchable directory*. Each has its own identity so that a scenario can refer specifically to one of them. Both stay linked to the template, allowing the team to revise the behavior they share in one place.

### Building on existing designs

A template can include instances of other templates. A component library publisher might supply SDD templates for *Search field* and *Data table*. The team could use both in *Searchable directory*, adding the rules for how the controls work together. Another designer could use *Data table* directly, or combine it with checkboxes and a confirmation dialog to design a *Bulk action table*.

In this example, *Data table* is a **library template** supplied by the publisher. *Searchable directory* is a **user-defined template** created by the team. These terms describe where the design originated. Both kinds of template can be configured, combined and shared in the same way.

In SDD, `Component` continues to mean a UI building block. A template can describe a single component, a collection of places, a scenario or a service process. For example, an *Approval process* template could define the activities in a review and let each team identify the policy that governs its decisions.

## What can vary between instances?

A **parameter** is an aspect of a template that the designer can configure for each instance. It might let the designer choose the wording of a label or refer to something that already exists in the product, such as the data the directory presents.

Sometimes the choice concerns a whole part of the design. A **slot** is a parameter that specifies which templates can fill a particular role and how many instances the designer may include. Each selection creates a nested instance. For example, choosing *Date filter* twice would let the designer configure one filter for the creation date and another for the last modification date.

| Decision in *Searchable directory* | What the designer can supply | Example for *Projects* |
| --- | --- | --- |
| Search prompt | A text value | “Find a project” |
| Records to search | A reference to an existing `DataEntity` | Project |
| Results slot | One instance of a template for presenting records | Data table |
| Filters slot | Up to five individually configured filter instances | Status filter and Owner selector |

In this example, the records to search are a **required** parameter. The template author leaves that choice to the designer of each directory. The search prompt has a **default** of “Search”. The designer of *Projects* can override it with “Find a project”. Removing that override restores the current default.

When one template uses another, its author can make some of these choices and pass others on. For example, a team could define a *Staff directory* that always uses a *Record list* for its results and still allows each department to choose its filters.

### What does a fixed decision mean?

Suppose someone searches for “bridge” and filters the results to show only active projects. Clearing the filters should show projects of any status that match “bridge”. Preserving the search text is a **fixed** decision. It applies to every instance of *Searchable directory*, and the template offers no option to change it.

The template author can record this expectation in words. To show the interaction in a diagram, the author could also describe a *Clear filters* event and a transition from *Search with filters* to *Search without filters*.

If the template requires that transition, an SDD validator could check that each instance includes it. The transition alone leaves open what happens to the text. Checking that part of the design automatically would require a rule for comparing the search text before and after the event.

The product team can try the same example in the application. After clearing the filters, does “bridge” remain in the search field, and do the results still match it?

## Which templates fit a slot?

A slot describes the part that a design element plays and how it relates to the surrounding design. Its position on a screen or in a diagram is a separate question.

For *Searchable directory*, the author might require exactly one way to present results, with *Data table* as the default. The *Filters* slot could start empty and accept up to five controls. The designer can choose their order and configure each one separately. If the slot stays empty, people can still search and view the results.

### Naming the alternatives

The simplest way to constrain a slot is to name the eligible templates. For *Results*, the author might offer *Data table*, *Card grid* and *Record list*. If the team later designs a *Map* for location-based results, the author can decide whether to add it to the list.

An explicit list works well when the team wants to review every alternative. Maintaining lists becomes more work when several teams develop filters that could be useful in many different directories.

### Describing what a filter needs to do

Suppose a team introduces a *Geographic region filter*. How could the team make it available to existing directories without having to revise each one?

A **template interface** is a shared description of what a template must provide to fill a particular role. For example, a *Directory filter* needs to identify the field it filters, provide a control for making a selection and tell the directory when the selection changes.

The author of *Searchable directory* could specify that the *Filters* slot accepts templates that meet the *Directory filter* interface. The author of a new filter would identify the field, control and event that meet those requirements. Both a *Status filter* and a *Geographic region filter* could qualify. A *Status badge* would be ineligible because it only displays a value.

The authoring tool could explain the choices to the designer of *Projects* in everyday language.

> **Choose up to five filters for Projects**
>
> Status and Owner are available. Geographic region is unavailable because projects have no region field.

Here the new filter meets the shared requirements, yet the records in this particular directory make it unsuitable. Making a new filter available would leave each directory's existing selection unchanged.

Designers could fill a slot without learning the term *interface*. Whether defining one is worth the effort for template authors remains open. A useful trial would be to ask designers to add a new filter and predict which directories could use it. A team that finds the requirements hard to explain or maintain may prefer explicit lists.

## Finding and sharing templates

A designer could define *Searchable directory* in the same document as *Projects* and *Datasets*. Once colleagues want to use it in other documents, the team might decide to share it through a **template library**, a collection of templates maintained together. A folder of files with a short guide could serve as a library.

When sharing a template, the team should be able to credit its author and trace the contributions of other templates. For example, colleagues could see who designed *Searchable directory* and which publisher supplied its *Search field*.

### Reusing a template from another file

Moving *Searchable directory* into a shared file raises a question for SDD's current single-document workflow. When a colleague opens the document containing *Projects*, how can they be sure they are working with the same templates?

For colleagues to reproduce the design, the document needs to identify the templates it uses, including the versions of any published templates. The compiler should be able to follow those references from *Projects* to *Searchable directory* and on to *Search field*. If a template is missing, the compiler should identify the affected instance and the expected source so the designer can repair the link.

One possibility is for the authoring tool to record the file path, template name and, for published templates, the revision when the designer creates an instance. How would those links survive a move to another folder or another organization's file system?

### When would a catalog help?

A **template catalog** is an index that helps people find and compare templates across one or more libraries. Someone who knows where the team's filters are stored can open the file directly. Someone looking for a filter that works with geographic data may have little idea which file to open.

A catalog entry could show a template's purpose, an example, its author, the choices it offers, which slots it can fill and where to find the relevant version. It could also link to a corresponding component in a front-end library.

An authoring tool could build a catalog from folders the designer selects. When the designer opens the *Filters* slot, the tool could use the slot's requirements to suggest suitable controls across those folders.

Suppose the designer chooses *Owner selector*. Whether they found it in the catalog or opened the file directly, the authoring tool should record the same reference. A colleague should be able to compile the document with the referenced files alone.

Would a catalog help designers find and evaluate unfamiliar templates more easily than the team's existing folders and documentation? That benefit would need to justify the effort of maintaining the index.

## Keeping links intact as designs change

In the [v0.1 small app example](../doc_site/small_app_example/small_app.sdd), Dashboard and Projects Overview both refer to the same Global Navigation (`C-900`). A change to that one element applies wherever it appears.

Now suppose Dataset Details also needs a deletion confirmation. The interaction resembles project deletion, but each confirmation needs to initiate a different operation. A scenario about deleting a dataset needs to refer to the dataset confirmation specifically.

### Creating a template from the project confirmation

The example already names a *Delete Project Confirmation Dialog* (`VS-210c`). A designer could select that view and create a *Confirm deletion* template from it. The original view would become the first instance, keeping its ID and its relationship to Projects Overview (`P-210 CONTAINS VS-210c`).

When a selection has links to the rest of the product, the designer needs to decide which references stay the same and which the designer of each instance will supply. The template author also identifies the elements that other designs can refer to. Here, making the confirmation view available lets a scenario step point directly to it.

The designer could use *Alert dialog* and *Button* templates to supply the controls. The *Confirm deletion* template would require the button to depend on a deletion operation. Each instance would supply a reference to an existing `SystemAction`. The following example extends the small app with illustrative IDs for the new elements.

| Design element | Project deletion | Dataset deletion |
| --- | --- | --- |
| Confirmation view | `VS-210c` | `VS-222a` |
| Confirm button | `C-411` · Delete | `C-421` · Delete dataset |
| Operation supplied by the product | `SA-411` · Delete project | `SA-421` · Delete dataset |
| Relationship defined by the template | `C-411 DEPENDS_ON SA-411` | `C-421 DEPENDS_ON SA-421` |

Dataset Details would contain its own confirmation (`P-222 CONTAINS VS-222a`). Adding Cancel to the *Confirm deletion* template gives each confirmation its own Cancel control. Choosing a different operation for dataset deletion changes only the target of the second dependency. A scenario step linked to `VS-222a` still identifies the same confirmation.

### Where did a relationship come from?

**Provenance** records the origin of a design element or relationship. The *Confirm deletion* template defines the dependency in the example above. The product designer supplies the operation and adds the scenario's link to the confirmation. Both relationships involve elements from the template, yet only the first relationship comes from it.

For a local template, edits would flow through to its linked instances while preserving explicit choices. For a published library, a team could review a proposed update before adopting it. The review should show which uses would change, including uses inside other templates. If an update removes a view that a scenario refers to, the review should identify the affected instance and the broken reference.

## Repetition in the product

Choosing two filters creates two controls in the design. What about the rows in the results table? A search might return two projects or two thousand. The designer could describe the row once and label it *One per project*. This kind of **repetition** lets one design element or group stand for many occurrences in the product. It applies equally to a design created from a template and one drawn up for a single use.

The scope of repetition matters in an information architecture (IA) place map. Consider a *Project workspace* template containing Overview, Settings and Datasets. Each project has its own workspace. Each dataset within a project has its own detail page.

| Proposed diagram convention | What it tells the reader |
| --- | --- |
| A stacked outline around the workspace labeled *One per project* | Overview, Settings and Datasets belong to the same project. |
| An ordinary Settings place inside the outline | Each workspace has one Settings place. |
| A stacked Dataset detail place labeled *One per dataset* | Within a project, the detail page repeats for each dataset. |
| *From Project workspace* on the enclosure | The enclosed places and their internal links share a template origin. |
| *Local* on a link from Dashboard to Settings | The product designer added this link independently. |

The unit of repetition and any limits on its frequency are separate decisions. A designer can specify *one per dataset* before deciding whether a project may contain at most five datasets. A service blueprint could similarly group several activities that recur for each claim line.

A diagram showing only Settings could carry the label *From Project workspace · One per project* on that place. This preserves both facts in an exported diagram even when the enclosure and the other places are absent.

## Relationship to SDD v0.2

The [language roadmap](../doc_site/using_sdd/core_evolution.md) identifies reusable sections of SDD as a possible extension. [Mapping existing UI components](../doc_site/practical_applications/index.md#aligning-new-designs-with-existing-ui-components) is one use for them. The [starter pack exploration](../Deferred/sdd_helper_future_template_options.md) also considers how designers might find and apply existing content.

### What v0.2 already describes

The [v0.2 bundle](../../bundle/v0.2/manifest.yaml) defines the current [vocabulary](../../bundle/v0.2/core/vocab.yaml) and [relationship rules](../../bundle/v0.2/core/contracts.yaml). For example, a `Component` can depend on a `SystemAction` through `DEPENDS_ON`. The two deletion confirmations use this existing relationship. The ability to define it once in a template and supply a different operation for each instance is part of this proposal.

### Proposed design principles

- **Product content.** The compiler should produce ordinary SDD nodes and explicit relationships for each instance. An unused template should add nothing to the product design.
- **Stable references.** When a designer renames a control or reorders filters, the affected elements should keep their IDs and existing links.
- **Traceable origins.** A designer should be able to trace each node and relationship through nested instances to the template that defined it, and see which choices were made locally.
- **Diagram membership.** A [named diagram](../../definitions/v0.2/diagram_separation.md) should be able to show an element's origin and scope of repetition without adding other members of its template. Where one line represents several relationships, the reader should still be able to distinguish their origins.

### Possible ways to represent these decisions

For the *Filters* slot, the directory's `ViewState` could include each filter's `Component` through `COMPOSED_OF`. The filter author could use `BINDS_TO` to identify a field on the selected `DataEntity` and `EMITS` to link the control to the directory's *Filter changed* event. A validator could then check whether a filter claiming to meet the interface declares the expected connections.

To preserve provenance, the compiler could record the template, revision, instance and stable identity of each template member in the [compiled graph](../../bundle/v0.2/core/schema.json). Recording these details separately from the properties used to detect duplicate relationships would preserve the current comparison rules.

The [projection](../../bundle/v0.2/core/projection_schema.json) could carry origin and repetition information for the selected content. The renderer could use the [view policy](../../bundle/v0.2/core/views.yaml) to decide where to show a common label and where to identify individual exceptions.

### Which problems should prevent compilation?

If one template includes a second that in turn includes the first, the compiler cannot finish expanding the instance. For a cycle like this, the proposal is for the compiler to stop and show the author the chain of uses that led back to the first template.

An incomplete draft raises a more practical question. The author of *Searchable directory* deliberately leaves the choice of records open. When a designer creates *Projects*, the authoring tool could flag that choice as pending. One option is to prevent compilation until the designer supplies all required parameters. Should the designer still be able to preview the parts of the directory they have already specified?
