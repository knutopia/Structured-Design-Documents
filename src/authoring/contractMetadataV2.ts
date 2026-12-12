import type { ContractShapeDescriptor, ContractSubjectDescriptor, ContractConstraintSpec, ContractBindingSpec } from "./contracts.js";

type Schema = object;
const str = (values?: string[]): Schema => values ? { type: "string", enum: values } : { type: "string" };
const arr = (items: Schema): Schema => ({ type: "array", items });
const obj = (properties: Record<string,
  Schema>,
  required: string[] = [],
  additionalProperties: boolean | Schema = false): Schema => ({
    type: "object",
    properties,
    required,
    additionalProperties
  });
const union = (...oneOf: Schema[]): Schema => ({ oneOf });
const literal = (kind: string, props: Record<string, Schema>={}, required: string[] = []): Schema => obj({ kind: str([kind]), ...props }, ["kind", ...required]);
const strings = arr(str());
const nullable = { type: ["string", "null"] };

/** Builds v2 shapes using the existing v1 definitions wherever a v1 value is embedded. */
export function buildGuidedV2Metadata(shared: {
  snapshot: Schema; nodeRef: Schema; endpoint: Schema; node: Schema; nodeReference: Schema;
  field: Schema; organization: Schema; effect: Schema; proposal: Schema; state: Schema;
  action: Schema; choicePage: Schema; formPage: Schema; diagnostic: Schema;
  changeSet: Schema; createdTarget: Schema;
}) {
  const element = union(literal("node", { handle: str(), node_id: str() }, ["handle", "node_id"]), literal("edge", { handle: str() }, ["handle"]));
  const selector = union(literal("all"), literal("view", { view_id: str() }, ["view_id"]), literal("named", { diagram_id: str() }, ["diagram_id"]));
  const assignment = obj({ element: str(["content", "new_node", "existing"]), diagram_ids: strings }, ["element", "diagram_ids"]);
  const context = obj({
    document_ref: str(),
    path: str(),
    document_precondition: str(["must_not_exist"]),
    base_revision: str(),
    bundle_fingerprint: str()
  },
    ["document_ref",
      "base_revision",
      "bundle_fingerprint"]);
  const intent = union(literal("ordinary_addition",
    { proposal: shared.proposal },
    ["proposal"]),
    literal("create_diagram",
      { proposal: shared.proposal },
      ["proposal"]),
    literal("assign_existing",
      { element },
      ["element"]));
  const proposal = obj({
    kind: str(["sdd-addition-proposal"]),
    proposal_version: str(["2.0"]),
    proposal_id: str(),
    document_context: context,
    intent,
    assignments: arr(assignment)
  },
    ["kind",
      "proposal_version",
      "proposal_id",
      "document_context",
      "intent",
      "assignments"]);
  const inclusion = obj({ node_id: str(), reasons: arr(str(["explicit_node", "assigned_edge_endpoint"])) }, ["node_id", "reasons"]);
  const diagram = obj({
    diagram_id: str(),
    declaration_handle: str(),
    name: str(),
    view_id: str(),
    node_ids: strings,
    edge_handles: strings,
    inclusions: arr(inclusion),
    diagnostics: arr(shared.diagnostic)
  },
    ["diagram_id",
      "declaration_handle",
      "name",
      "node_ids",
      "edge_handles",
      "inclusions",
      "diagnostics"]);
  const edge = obj({
    handle: str(),
    from: str(),
    from_type: str(),
    type: str(),
    to: str(),
    to_type: str(),
    source_order: { type: "integer" },
    line: { type: "integer" },
    to_name: nullable,
    event: nullable,
    guard: nullable,
    effect: nullable,
    props: obj({},
      [],
      str()),
    explicit_diagram_ids: strings
  },
    ["handle",
      "from",
      "from_type",
      "type",
      "to",
      "to_type",
      "source_order",
      "line",
      "to_name",
      "event",
      "guard",
      "effect",
      "props",
      "explicit_diagram_ids"]);
  const snapshot = obj({
    kind: str(["sdd-guided-document-snapshot-v2"]),
    snapshot_version: str(["2.0"]),
    base: shared.snapshot,
    capability: obj({
      supported: { type: "boolean" },
      declaration_type: str(),
      membership_property: str(),
      enabled_view_ids: strings
    },
      ["supported",
        "enabled_view_ids"]),
    diagrams: arr(diagram),
    node_assignments: arr(obj({
      node_id: str(),
      diagram_ids: strings
    },
      ["node_id",
        "diagram_ids"])),
    edges: arr(edge),
    diagnostics: arr(shared.diagnostic)
  },
    ["kind",
      "snapshot_version",
      "base",
      "capability",
      "diagrams",
      "node_assignments",
      "edges",
      "diagnostics"]);
  const request = obj({ workflow_version: str(["2.0"]), anchor: shared.nodeRef }, ["workflow_version"]);
  const action = union(literal("open_selector", { browse_id: str() }, ["browse_id"]),
    literal("set_scope", { browse_id: str(), scope: str(["members", "document"]) }, ["browse_id", "scope"]),
    literal("choose_assignment", { choice: str(["suggested", "choose", "unassigned"]) }, ["choice"]),
    literal("ordinary",
    { action: shared.action },
    ["action"]),
    literal("set_selector",
      {
        browse_id: str(),
        selector
      },
      ["browse_id",
        "selector"]),
    literal("choose_entry",
      {
        entry: str(["ordinary",
          "standalone",
          "relationship",
          "create_diagram",
          "assign_existing"])
      },
      ["entry"]),
    literal("choose_target",
      { diagram_id: str() },
      ["diagram_id"]),
    literal("choose_element_kind",
      {
        element_kind: str(["node",
          "edge"])
      },
      ["element_kind"]),
    literal("choose_element",
      { element },
      ["element"]),
    literal("set_assignments",
      { assignments: arr(assignment) },
      ["assignments"]),
    literal("continue"),
    literal("back"));
  const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` });
  const route = obj({
    kind: str(["choose_relationship_route"]), addition_kind: str(["relationship"]),
    direction: str(["outgoing", "incoming"]), selection_order: str(["relationship_first", "existing_node_first"])
  }, ["addition_kind", "direction", "selection_order"]);
  const draft = obj({
    route: ref("v2_route"), anchor: ref("v2_node_ref"), triple: ref("v2_endpoint"),
    candidate_triples: arr(ref("v2_endpoint")), remote_endpoint: ref("v2_node_reference"),
    new_node: ref("v2_node"), relationship_fields: arr(ref("v2_field")),
    node_organization: arr(ref("v2_organization")), pending_effect: ref("v2_effect")
  }, ["route", "anchor", "relationship_fields", "node_organization"]);
  const ordinaryProgress = union(
    ...["choose_addition_kind", "browse_starting_node", "standalone.browse_node_type"].map((kind) => literal(kind)),
    literal("choose_relationship_route", { anchor: ref("v2_node_ref") }, ["anchor"]),
    literal("standalone.edit_primary", { node_type: str() }, ["node_type"]),
    ...["standalone.choose_details", "standalone.edit_additional", "standalone.choose_order"].map((kind) => literal(kind, { node: ref("v2_node") }, ["node"])),
    literal("standalone.ready", { node: ref("v2_node"), node_organization: arr(ref("v2_organization")) }, ["node", "node_organization"]),
    ...["relationship_first.browse_combination", "existing_node_first.browse_endpoint"].map((kind) => literal(kind, { route: ref("v2_route"), anchor: ref("v2_node_ref") }, ["route", "anchor"])),
    ...[
      "relationship_first.browse_endpoint", "existing_node_first.choose_relationship",
      "relationship.choose_node_details", "relationship.edit_node_details", "relationship.choose_details",
      "relationship.edit_details", "relationship.choose_organization", "relationship.confirm_effect", "relationship.ready"
    ].map((kind) => literal(kind, { draft: ref("v2_draft") }, ["draft"])),
    literal("relationship.edit_new_node", { draft: ref("v2_draft"), node_type: str() }, ["draft", "node_type"]),
    literal("relationship.choose_order", { draft: ref("v2_draft"), order_context: str(["nested", "top_level"]) }, ["draft", "order_context"])
  );
  const strictV1Progress = union(ref("v2_ordinary_progress"), literal("browse_diagram_filter", { browse_id: str(), return_progress: ref("v2_ordinary_progress") }, ["browse_id", "return_progress"]));
  const v1State = shared.state as { properties: Record<string, Schema> };
  const strictV1State = { ...v1State, properties: { ...v1State.properties, progress: ref("v2_v1_progress") } };
  const defs = {
    v2_route: route, v2_draft: draft, v2_ordinary_progress: ordinaryProgress,
    v2_v1_progress: strictV1Progress, v2_node_ref: shared.nodeRef, v2_endpoint: shared.endpoint,
    v2_node_reference: shared.nodeReference, v2_node: shared.node, v2_field: shared.field,
    v2_organization: shared.organization, v2_effect: shared.effect
  };
  const progress = union(literal("entry"),
    literal("ordinary",
      { state: strictV1State },
      ["state"]),
    literal("create_diagram",
      { state: strictV1State }),
    literal("select_target", { anchor: element }),
    literal("select_element_kind",
      { diagram_id: str() },
      ["diagram_id"]),
    literal("select_element",
      {
        diagram_id: str(),
        element_kind: str(["node",
          "edge"])
      },
      ["diagram_id"]),
    literal("select_assignments",
      { element }),
    literal("new_assignment", { proposal: shared.proposal, review: obj({ title: str(["Review proposed addition"]), lines: strings }, ["title", "lines"]), phase: str(["reuse", "suggest", "content", "new_node"]), resume_state: strictV1State }, ["proposal", "review", "phase"]),
    literal("review"));
  const state = obj({
    kind: str(["sdd-guided-addition-state"]),
    workflow_version: str(["2.0"]),
    document_context: obj({
      document_ref: str(),
      document_precondition: str(["must_not_exist"]),
      revision: str(),
      bundle_fingerprint: str()
    },
      ["document_ref",
        "revision",
        "bundle_fingerprint"]),
    selectors: obj({},
      [],
      selector),
    scopes: obj({}, [], str(["members", "document"])),
    assignments: arr(assignment),
    assignments_confirmed: { type: "boolean" },
    new_node_assignment_confirmed: { type: "boolean" },
    reuse_checked: { type: "boolean" },
    progress
  },
    ["kind",
      "workflow_version",
      "document_context",
      "selectors",
      "assignments",
      "progress"]);
  const choice = obj({ choice_id: str(), display: str(), description: str(), action }, ["choice_id", "display", "action"]);
  // V1 form pages expose a submit template; field values are supplied only on submission.
  const v1Form = shared.formPage as { properties: Record<string, Schema> };
  const formPage = {
    ...v1Form,
    properties: {
      ...v1Form.properties,
      submit_action: union(
        literal("submit_new_node_fields", { local_node_id: str(["node_1"]), field_group: str(["primary", "additional"]) }, ["local_node_id", "field_group"]),
        literal("submit_relationship_fields", { local_edge_id: str(["edge_1"]), field_group: str(["required", "additional"]) }, ["local_edge_id", "field_group"])
      )
    }
  };
  const page = union(literal("ordinary",
    {
      page: union(shared.choicePage,
        formPage),
      prefer_choice_prompt: { type: "boolean" },
      value_labels: obj({},
        [],
        obj({},
          [],
          str()))
    },
    ["page"]),
    literal("choice",
      {
        page_id: str(),
        title: str(),
        lines: strings,
        choices: arr(choice)
      },
      ["page_id",
        "title",
        "lines",
        "choices"]));
  const effect = obj({
    element: str(),
    existing_diagram_ids: strings,
    added_diagram_ids: strings,
    resulting_diagram_ids: strings,
    endpoint_node_ids: strings
  },
    ["element",
      "existing_diagram_ids",
      "added_diagram_ids",
      "resulting_diagram_ids",
      "endpoint_node_ids"]);
  const review = obj({ title: str(), lines: strings, effects: arr(effect) }, ["title", "lines", "effects"]);
  const result = union(literal("sdd-guided-addition-step",
    {
      api_version: str(["2.0"]),
      state,
      page,
      diagnostics: arr(shared.diagnostic)
    },
    ["api_version",
      "state",
      "page",
      "diagnostics"]),
    literal("sdd-guided-addition-complete",
      {
        api_version: str(["2.0"]),
        state,
        proposal,
        review,
        diagnostics: arr(shared.diagnostic)
      },
      ["api_version",
        "state",
        "proposal",
        "review",
        "diagnostics"]),
    literal("sdd-guided-addition-no-change",
      {
        api_version: str(["2.0"]),
        state,
        diagnostics: arr(shared.diagnostic)
      },
      ["api_version",
        "state",
        "diagnostics"]));
  const begin = obj({ snapshot, request }, ["snapshot", "request"]); const advance=obj({ snapshot, state, action }, ["snapshot", "state", "action"]);
  const restore = obj({ snapshot, previous_result: result, current_state: state }, ["snapshot", "previous_result", "current_state"]);
  const apply = obj({
    proposal,
    mode: str(["dry_run",
      "commit"]),
    validate_profile: str(),
    projection_views: strings,
    projection_diagrams: strings,
    accepted_warning_token: str()
  },
    ["proposal"]);
  const warning = obj({ title: str(["Warning"]), lines: strings, acceptance_token: str() }, ["title", "lines", "acceptance_token"]);
  const applyResult = union(literal("sdd-addition-proposal-result",
    {
      proposal,
      base_revision: str(),
      resulting_revision: str(),
      mode: str(["dry_run",
        "commit"]),
      status: str(["applied",
        "rejected"]),
      change_set: shared.changeSet,
      created_targets: arr(shared.createdTarget),
      diagnostics: arr(shared.diagnostic),
      warning_review: warning
    },
    ["proposal",
      "base_revision",
      "mode",
      "status",
      "change_set",
      "created_targets",
      "diagnostics"]),
    literal("sdd-addition-proposal-no-change",
      {
        proposal,
        base_revision: str(),
        mode: str(["dry_run",
          "commit"]),
        diagnostics: arr(shared.diagnostic)
      },
      ["proposal",
        "base_revision",
        "mode",
        "diagnostics"]));
  const definitions: Record<string,
    Schema>={
      guided_v2_snapshot: snapshot,
    guided_v2_request: request,
    guided_v2_selector: selector,
    guided_v2_action: action,
    guided_v2_progress: progress,
    guided_v2_state: state,
    guided_v2_page: page,
    guided_v2_review: review,
    guided_v2_proposal: proposal,
    guided_v2_result: result,
    guided_v2_begin_args: begin,
    guided_v2_advance_args: advance,
    guided_v2_restore_args: restore,
    guided_v2_discard_form_drafts_args: obj({ action }, ["action"]),
    guided_v2_discard_form_drafts_result: { type: "boolean" },
    guided_v2_apply_args: apply,
    guided_v2_apply_result: applyResult
  };
  const shapes: ContractShapeDescriptor[] = Object.entries(definitions).map(([name, schema]) => ({
    shape_id: `shared.shape.${name}`,
    summary: `Guided Addition v2 ${name.slice(10).replaceAll("_", " ")}.`,
    schema_format: "json_schema_2020_12",
    schema: { ...schema, $defs: defs },
    stability: "experimental"
  }));
  const subjectInputs = [
    ["guided_addition_v2.begin", "guided_v2_begin_args", "guided_v2_result", "never"],
    ["guided_addition_v2.advance", "guided_v2_advance_args", "guided_v2_result", "never"],
    ["guided_addition_v2.restore", "guided_v2_restore_args", "guided_v2_result", "never"],
    ["guided_addition_v2.discard_form_drafts", "guided_v2_discard_form_drafts_args", "guided_v2_discard_form_drafts_result", "never"],
    ["addition_proposal_v2.apply", "guided_v2_apply_args", "guided_v2_apply_result", "conditional"]
  ] as const;
  const subjects: ContractSubjectDescriptor[] = subjectInputs.map(([name, input, output, mutates]) => ({
    subject_id: `domain.service.${name}`,
    surface_kind: "domain_service",
    surface_name: name,
    summary: `Version 2 ${name} service.`,
    stability: "experimental",
    mutates_repo_state: mutates,
    input_shape_id: `shared.shape.${input}`,
    output_shape_id: `shared.shape.${output}`,
    detail_modes: ["static", "bundle_resolved"],
    has_deep_introspection: true
  }));
  const constraintInputs = [
    ["guided_v2_begin_args", "same_bundle_fingerprint", "The snapshot is bound to the loaded bundle."],
    ["guided_v2_advance_args", "same_document_revision", "State and exact handles are bound to the same source revision."],
    ["guided_v2_advance_args", "currently_offered_opaque_option", "Only currently offered actions may be submitted."],
    ["guided_v2_restore_args", "same_document_revision", "Restored history and current state must share the snapshot revision."],
    ["guided_v2_apply_args", "same_document_revision", "The proposal and exact handles are bound to the current source revision."],
    ["guided_v2_apply_args", "same_bundle_fingerprint", "The proposal is bound to the current bundle."],
    ["guided_v2_apply_args", "atomic_membership_validation", "Assignments reference named declarations in the current document and union targets only; eligibility and exact occurrences are rechecked, and reserved membership is supplied through assignment intent."],
    ["guided_v2_apply_args", "bound_warning_acceptance", "Warnings are bound to the exact candidate and bundle."],
    ["guided_v2_apply_args", "canonical_proposal_identity", "Proposal identity covers its version and target assignments."]
  ] as const;
  const constraints: ContractConstraintSpec[] = constraintInputs.map(([shape, kind, summary], index) => ({
    constraint_id: `shared.constraint.guided_v2.${index}`,
    applies_to_shape_id: `shared.shape.${shape}`,
    kind,
    parameters: {},
    summary
  }));
  const bindings: ContractBindingSpec[] = ["guided_v2_begin_args", "guided_v2_advance_args", "guided_v2_restore_args"].map((shape) => ({
    binding_id: `shared.binding.${shape}.enabled_views`,
    applies_to_shape_id: `shared.shape.${shape}`,
    applies_to_json_pointer: "/snapshot/capability/enabled_view_ids/*",
    kind: "bundle_value_set",
    bundle_source: { artifact: "views_yaml", selector: "views.named_enabled" },
    static_behavior: "reference_only",
    bundle_resolved_behavior: "expand_values",
    summary: "Named diagram types are enabled views when the bundle declares membership support."
  }));
  return { shapes, subjects, constraints, bindings };
}
