import { sortDiagnostics } from "../diagnostics/types.js";
import { tokenDeprecationErrors } from "./tokenDeprecations.js";
import { isRendererCellSizingConfig } from "./rendererCellSizing.js";
import { uiContractsPresentationProblems } from "./uiContractsPresentation.js";
import type { Diagnostic } from "../types.js";
import { resolveBundleFieldReference, resolveProfileRuleField } from "./bundleReferences.js";
import { COMPILED_EDGE_FIELD_REGISTRY } from "../compiler/types.js";
import type {
  AuthoringFieldDescriptor,
  Bundle,
  GuidedDisplayRule,
  ProfileRule,
  RelationshipContract,
  RuleLogic
} from "./types.js";

const GRAPH_ROLES = new Set(["structural", "ordering", "reference", "dependency", "behavioral", "data"]);
const SOURCE_REPRESENTATIONS = new Set(["edge_line"]);
const SOURCE_ORGANIZATIONS = new Set(["nest_target_under_source", "same_level", "unconstrained"]);
const GUIDED_ROLES = new Set(["primary", "supporting", "bridge"]);
const DISPLAY_PRESENCES = new Set(["connector", "structural", "annotation", "hidden"]);
const DISPLAY_LABELS = new Set(["visible", "hidden", "not_applicable"]);
const EDGE_ANNOTATION_FIELDS = new Set(["event", "guard", "effect"]);
const SUPPORTED_PREDICATES = new Set(["document_has_node_type"]);

function tripleKey(from: string, type: string, to: string): string {
  return `${from}\u0000${type}\u0000${to}`;
}

function sameStringSet(left: Iterable<string>, right: Iterable<string>): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  return leftSet.size === rightSet.size && [...leftSet].every((value) => rightSet.has(value));
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function duplicateValues(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }
    seen.add(value);
  }
  return [...duplicates].sort();
}

function supportedAnnotationFields(relationship: RelationshipContract): Set<string> {
  const supported = new Set<string>();
  for (const rule of relationship.constraints) {
    const logic = record(rule.rule_logic);
    if (logic?.kind === "edge_field_support") {
      for (const field of strings(logic.annotations) ?? []) supported.add(field);
    }
  }
  return supported;
}

function validatePresentationAnnotationReferences(
  relationship: RelationshipContract,
  nodeTypes: Set<string>,
  add: (code: string, message: string) => void
): void {
  if (relationship.presentation_annotation_references === undefined) return;
  const references = record(relationship.presentation_annotation_references);
  if (!references) {
    add("bundle.contracts.presentation_annotation_references_shape", `Relationship '${relationship.type}' presentation_annotation_references must be an object`);
    return;
  }
  const supported = supportedAnnotationFields(relationship);
  for (const [field, rawDescriptor] of Object.entries(references)) {
    const descriptor = record(rawDescriptor);
    if (!supported.has(field)) {
      add("bundle.contracts.presentation_annotation_reference_field", `Relationship '${relationship.type}' presentation reference field '${field}' is not a supported annotation`);
    }
    if (!descriptor || !sameStringSet(Object.keys(descriptor), ["node_type"]) || typeof descriptor.node_type !== "string") {
      add("bundle.contracts.presentation_annotation_reference_shape", `Relationship '${relationship.type}' presentation reference '${field}' must declare exactly node_type`);
    } else if (!nodeTypes.has(descriptor.node_type)) {
      add("bundle.contracts.presentation_annotation_reference_node_type", `Relationship '${relationship.type}' presentation reference '${field}' uses unknown node type '${descriptor.node_type}'`);
    }
  }
}

function caseInsensitiveTokenCollisions(bundle: Bundle): Array<{ source: string; tokens: string[] }> {
  if (bundle.syntax.parsing_model.case_sensitive) {
    return [];
  }

  const vocabulary = bundle.vocab as unknown as Record<string, unknown>;
  const collisions: Array<{ source: string; tokens: string[] }> = [];
  for (const [source, config] of Object.entries(bundle.syntax.token_sources)) {
    const entries = vocabulary[config.key];
    if (!Array.isArray(entries)) {
      continue;
    }

    const byFoldedValue = new Map<string, Set<string>>();
    for (const entry of entries) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const token = (entry as Record<string, unknown>)[config.token_field];
      if (typeof token !== "string") {
        continue;
      }
      const folded = token.toLowerCase();
      const values = byFoldedValue.get(folded) ?? new Set<string>();
      values.add(token);
      byFoldedValue.set(folded, values);
    }

    for (const tokens of byFoldedValue.values()) {
      if (tokens.size > 1) {
        collisions.push({ source, tokens: [...tokens].sort() });
      }
    }
  }

  return collisions.sort((left, right) =>
    left.source.localeCompare(right.source) || left.tokens.join("\0").localeCompare(right.tokens.join("\0"))
  );
}

export class BundleValidationError extends Error {
  readonly code = "bundle.invalid";
  readonly diagnostics: Diagnostic[];

  constructor(diagnostics: Diagnostic[]) {
    const sorted = sortDiagnostics(diagnostics);
    super(`Loaded bundle is invalid (${sorted.length} diagnostic${sorted.length === 1 ? "" : "s"})`);
    this.name = "BundleValidationError";
    this.diagnostics = sorted;
  }
}

function expectedNodeProperties(bundle: Bundle): Map<string, Set<string>> {
  const result = new Map(bundle.vocab.node_types.map(({ token }) => [token, new Set<string>()]));
  const membership = bundle.contracts.diagram_membership;
  if (membership) {
    for (const [type, properties] of result) {
      properties.add(type === membership.declaration_type ? membership.type_property : membership.membership_property);
    }
  }

  for (const profile of Object.values(bundle.profiles)) {
    for (const rule of profile.rules) {
      for (const [nodeType, properties] of Object.entries(rule.required_props ?? {})) {
        const set = result.get(nodeType);
        for (const property of properties) {
          set?.add(property);
        }
      }

      const logic = rule.rule_logic;
      if (!logic) {
        continue;
      }
      const nodeType = typeof logic.node_type === "string" ? logic.node_type : undefined;
      if (nodeType && typeof logic.property === "string") {
        result.get(nodeType)?.add(logic.property);
      }
      if (nodeType && typeof logic.marker_property === "string") {
        result.get(nodeType)?.add(logic.marker_property);
      }
    }
  }

  return result;
}

function validateFieldDescriptor(
  descriptor: AuthoringFieldDescriptor,
  label: string,
  add: (code: string, message: string) => void
): void {
  if (!(["node_id", "name", "property"] as unknown[]).includes(descriptor.source)) {
    add("bundle.authoring.invalid_field_source", `${label} has unknown source '${String(descriptor.source)}'`);
  }
  if (!(["primary", "advanced"] as unknown[]).includes(descriptor.prominence)) {
    add("bundle.authoring.invalid_field_prominence", `${label} has unknown prominence '${String(descriptor.prominence)}'`);
  }
  if (descriptor.source === "property" && !descriptor.property) {
    add("bundle.authoring.missing_property_reference", `${label} uses source 'property' without a property name`);
  }
  if (descriptor.source !== "property" && descriptor.property !== undefined) {
    add("bundle.authoring.unexpected_property_reference", `${label} may declare a property only when source is 'property'`);
  }
}

function validateDiagramMembership(bundle: Bundle, add: (code: string, message: string) => void): void {
  const descriptor = bundle.contracts.diagram_membership;
  const identityLogic = bundle.contracts.common_rules.find((rule) => rule.rule_logic?.kind === "duplicate_edge_identity")?.rule_logic;
  const edgeFields = new Set(Object.keys(COMPILED_EDGE_FIELD_REGISTRY));
  const propertyPattern = new RegExp(`^(?:${bundle.syntax.lexical.identifier_pattern})$`);
  if (identityLogic) {
    const keyFields = strings(identityLogic.key_fields);
    if (!keyFields || !["from", "type", "to"].every((field) => keyFields.includes(field))
      || keyFields.some((field) => !edgeFields.has(field)) || duplicateValues(keyFields).length) {
      add("bundle.identity.invalid_key_fields", "Duplicate identity key_fields must contain unique compiled-edge fields and include from, type, and to");
    }
    const ignoredFields = identityLogic.ignored_fields === undefined ? [] : strings(identityLogic.ignored_fields);
    if (!ignoredFields || ignoredFields.some((field) => !edgeFields.has(field) || ["from", "type", "to"].includes(field)) || duplicateValues(ignoredFields).length) {
      add("bundle.identity.invalid_ignored_fields", "Duplicate identity ignored_fields must contain unique optional compiled-edge field names");
    }
    const ignoredProperties = identityLogic.ignored_properties === undefined ? [] : strings(identityLogic.ignored_properties);
    if (!ignoredProperties || ignoredProperties.some((property) => !propertyPattern.test(property)) || duplicateValues(ignoredProperties).length) {
      add("bundle.identity.invalid_property_exclusion", "Duplicate identity ignored_properties must contain unique valid property names");
    }
  } else if (descriptor) {
    add("bundle.identity.missing", "Diagram membership requires a common duplicate-edge identity contract");
  }
  const refs = identityLogic?.property_exclusion_refs;
  for (const reference of Array.isArray(refs) ? refs : []) {
    const resolved = reference && typeof reference === "object"
      ? resolveBundleFieldReference(bundle, reference as { artifact: string; selector: string }) : undefined;
    if (!(typeof resolved === "string" && propertyPattern.test(resolved))
      && !(Array.isArray(resolved) && resolved.every((value) => typeof value === "string" && propertyPattern.test(value)))) {
      add("bundle.identity.invalid_property_exclusion", "Duplicate identity property exclusion reference must resolve to a property name or list");
    }
  }
  if (refs !== undefined && !Array.isArray(refs)) add("bundle.identity.invalid_property_exclusion", "property_exclusion_refs must be an array");
  if (!descriptor) {
    if (bundle.views.views.some((view) => view.projection.named_diagrams !== undefined)) {
      add("bundle.diagram_membership.missing_descriptor", "Named view enablement requires a diagram_membership descriptor");
    }
    if (bundle.contracts.common_rules.some((rule) => rule.rule_logic?.kind === "diagram_membership")) {
      add("bundle.diagram_membership.missing_descriptor", "Membership validation requires a diagram_membership descriptor");
    }
    return;
  }
  const fail = (message: string): void => add("bundle.diagram_membership.invalid", message);
  if (!record(descriptor) || !sameStringSet(Object.keys(descriptor), ["declaration_type", "type_property", "membership_property", "metadata_only", "references", "source_multiplicity", "selection", "diagnostics"])) {
    fail("diagram_membership has missing or unexpected fields");
  }
  if (!bundle.vocab.node_types.some((entry) => entry.token === descriptor.declaration_type && entry.group === "metadata")) {
    fail("diagram_membership.declaration_type must reference a metadata vocabulary node");
  }
  const schemaTypes = ((bundle.schema.$defs as Record<string, unknown>)?.nodeType as {enum?: unknown[]})?.enum;
  if (!schemaTypes?.includes(descriptor.declaration_type)) fail("Declaration type must exist in the compiled schema");
  if (![descriptor.type_property, descriptor.membership_property].every((value) => typeof value === "string" && propertyPattern.test(value))
    || descriptor.type_property === descriptor.membership_property) fail("Reserved property names must be distinct valid identifiers");
  if (descriptor.metadata_only !== true) fail("Only metadata declarations are supported");
  const references = record(descriptor.references);
  if (!references || !sameStringSet(Object.keys(references), ["delimiter", "trim", "semantics", "repeated"])
    || typeof references.delimiter !== "string" || !references.delimiter.length || typeof references.trim !== "boolean"
    || references.semantics !== "set" || references.repeated !== "warn") fail("Reference-list descriptor has invalid policies");
  const multiplicity = record(descriptor.source_multiplicity);
  if (!multiplicity || !sameStringSet(Object.keys(multiplicity), ["membership", "declaration_type"])
    || multiplicity.membership !== "error" || multiplicity.declaration_type !== "error") fail("Reserved fields must reject source duplicates");
  const selection = record(descriptor.selection);
  if (!selection || !sameStringSet(Object.keys(selection), ["edges", "nodes", "closure"])
    || selection.edges !== "explicit_occurrences" || selection.nodes !== "explicit_and_edge_endpoints" || selection.closure !== "none") fail("Unsupported diagram selection policy");
  const policies = record(descriptor.diagnostics);
  if (!policies || !sameStringSet(Object.keys(policies), ["invalid", "empty"])
    || policies.invalid !== "error" || policies.empty !== "warn") fail("Diagram diagnostics must reject invalid membership and warn on empty drafts");
  for (const view of bundle.views.views) {
    const enablement = view.projection.named_diagrams;
    if (enablement && (!sameStringSet(Object.keys(enablement), ["enabled"]) || typeof enablement.enabled !== "boolean")) fail(`View '${view.id}' has invalid named enablement`);
    if (view.projection.include_node_types.includes(descriptor.declaration_type)) fail(`View '${view.id}' cannot select metadata as primary content`);
  }
  if (bundle.contracts.relationships.some((relationship) => relationship.allowed_endpoints.some((pair) => pair.from === descriptor.declaration_type || pair.to === descriptor.declaration_type))) {
    fail("Metadata declaration may not be a semantic relationship endpoint");
  }
  for (const [id, profile] of Object.entries(bundle.profiles)) {
    const rule = bundle.contracts.common_rules.find((candidate) => candidate.rule_logic?.kind === "diagram_membership");
    if (!rule || rule.severity_by_profile?.[id] !== "error") fail(`Profile '${id}' must activate structural membership validation`);
  }
}

function validateBundleReferences(bundle: Bundle, add: (code: string, message: string) => void): void {
  for (const [profileId, profile] of Object.entries(bundle.profiles)) {
    for (const rule of profile.rules) {
      for (const [field, reference] of Object.entries(rule.bundle_refs ?? {})) {
        if (Object.prototype.hasOwnProperty.call(rule, field)) {
          add(
            "bundle.reference.inline_conflict",
            `Profile '${profileId}' rule '${rule.id}' declares both inline '${field}' and bundle_refs.${field}`
          );
        }
        if (!reference || typeof reference.artifact !== "string" || typeof reference.selector !== "string") {
          add("bundle.reference.invalid", `Profile '${profileId}' rule '${rule.id}' has an invalid reference for '${field}'`);
          continue;
        }
        if (resolveBundleFieldReference(bundle, reference) === undefined) {
          add(
            "bundle.reference.unresolved",
            `Profile '${profileId}' rule '${rule.id}' cannot resolve '${reference.artifact}#${reference.selector}'`
          );
        }
      }
    }
  }
}

function validateIaPlaceMapPolicy(
  bundle: Bundle,
  view: Bundle["views"]["views"][number],
  value: unknown,
  detailIds: string[],
  nodeTypes: Set<string>,
  relationshipTypes: Set<string>,
  add: (code: string, message: string) => void
): void {
  if (value === undefined) return;
  const label = `View '${view.id}' renderer_defaults.ia_place_map`;
  const fail = (suffix: string, message: string): void => add(`bundle.renderer.ia_place_map_${suffix}`, `${label}: ${message}`);
  const includedNodeTypes = strings(view.projection?.include_node_types) ?? [];
  const includedEdgeTypes = strings(view.projection?.include_edge_types) ?? [];
  const hierarchyEdges = strings(view.projection?.hierarchy_edges) ?? [];
  const policy = record(value);
  if (!policy || !sameStringSet(Object.keys(policy).filter((key) => key !== "routing_scope"), ["projection_edge_references", "navigation"])) {
    fail("policy_shape", "must declare projection_edge_references and navigation, with optional routing_scope");
    return;
  }
  if (policy.projection_edge_references !== "exact_source_occurrences") {
    fail("projection_references", "projection_edge_references must be exact_source_occurrences");
  }
  if (policy.routing_scope !== undefined) {
    const scope = record(policy.routing_scope);
    if (!scope || !sameStringSet(Object.keys(scope).filter(key => key !== "export_clearance"), ["container_node_types", "internal_routes", "cross_owner_routes"])) {
      fail("routing_scope_shape", "routing_scope must declare container_node_types, internal_routes, and cross_owner_routes");
    } else {
      if (scope.export_clearance !== undefined && scope.export_clearance !== "readable_gap") fail("export_clearance", "export_clearance must be readable_gap");
      const selectors = strings(scope.container_node_types);
      // The IA scene adapter owns the semantic-node to scene-primitive mapping:
      // Area is an identified container; Place is an identified node (its scopes are anonymous).
      if (!selectors || new Set(selectors).size !== selectors.length
        || selectors.some((type) => !nodeTypes.has(type) || !includedNodeTypes.includes(type) || type !== "Area")) {
        fail("routing_scope_selectors", "container_node_types must select distinct included node types represented as identified IA scene containers");
      }
      if (scope.internal_routes !== "within_common_owner") {
        fail("routing_scope_internal_routes", "internal_routes must be within_common_owner");
      }
      if (scope.cross_owner_routes !== "through_common_ancestor") {
        fail("routing_scope_cross_owner_routes", "cross_owner_routes must be through_common_ancestor");
      }
    }
  }
  const navigation = record(policy.navigation);
  if (!navigation || !sameStringSet(Object.keys(navigation).filter(key => key !== "routing_preferences"), ["relationship", "occurrence_coverage", "presentation", "containment_fusion"])) {
    fail("navigation_shape", "navigation must declare relationship, occurrence_coverage, presentation, and containment_fusion");
    return;
  }
  const navigationType = navigation.relationship;
  const navigationContract = typeof navigationType === "string"
    ? bundle.contracts.relationships.find((relationship) => relationship.type === navigationType)
    : undefined;
  if (typeof navigationType !== "string" || !relationshipTypes.has(navigationType) || !navigationContract) {
    fail("navigation_relationship", "navigation.relationship must reference a loaded relationship contract");
  } else {
    if (!includedEdgeTypes.includes(navigationType)) {
      fail("navigation_relationship", `relationship '${navigationType}' must be included by the view projection`);
    }
    if (!navigationContract.allowed_endpoints.some((pair) =>
      includedNodeTypes.includes(pair.from) && includedNodeTypes.includes(pair.to))) {
      fail("navigation_relationship_endpoints", `relationship '${navigationType}' has no allowed endpoints among the included node types`);
    }
  }
  if (navigation.occurrence_coverage !== "each_selected_occurrence_once") {
    fail("occurrence_coverage", "occurrence_coverage must be each_selected_occurrence_once");
  }

  if (navigation.routing_preferences !== undefined) {
    const preferences = record(navigation.routing_preferences);
    const sideAxis: Record<string, string> = { north: "y", south: "y", east: "x", west: "x" };
    const sideDirection: Record<string, string> = { north: "negative", south: "positive", east: "positive", west: "negative" };
    const vectorValid = (vector: Record<string, unknown> | undefined): boolean => !!vector
      && sameStringSet(Object.keys(vector), ["axis", "direction"])
      && (vector.axis === "x" || vector.axis === "y") && (vector.direction === "positive" || vector.direction === "negative");
    if (!policy.routing_scope) fail("routing_preferences_scope", "routing preferences require routing_scope");
    if (!preferences || !Object.keys(preferences).length || Object.keys(preferences).some(key => !["forward_shortcut", "self_loop"].includes(key))) {
      fail("routing_preferences_shape", "routing_preferences must declare forward_shortcut and/or self_loop");
    } else {
      if (preferences.forward_shortcut !== undefined) {
        const forward = record(preferences.forward_shortcut);
        const progression = record(forward?.progression);
        const pairs = forward && Array.isArray(forward.side_pairs) ? forward.side_pairs : [];
        const seen = new Set<string>();
        if (!forward || !sameStringSet(Object.keys(forward), ["scope", "progression", "side_pairs", "source_offset", "admission"])
          || forward.scope !== "same_owner" || forward.source_offset !== "nearest_feasible"
          || forward.admission !== "fewer_scene_bends_without_extra_crossings_or_expansion" || !vectorValid(progression) || !pairs.length) {
          fail("forward_shortcut_shape", "forward_shortcut must declare supported scope, progression, side_pairs, source_offset and admission");
        }
        for (const value of pairs) {
          const pair = record(value);
          const key = JSON.stringify(pair);
          if (!pair || !sameStringSet(Object.keys(pair), ["source", "target"])
            || typeof pair.source !== "string" || typeof pair.target !== "string" || !sideAxis[pair.source] || !sideAxis[pair.target]
            || sideAxis[pair.source] === sideAxis[pair.target] || sideAxis[pair.source] !== progression?.axis
            || sideDirection[pair.source] !== progression?.direction || seen.has(`${pair.source}:${pair.target}`)) {
            fail("forward_shortcut_side_pairs", "side_pairs must be unique perpendicular supported sides compatible with progression");
          }
          seen.add(pair ? `${pair.source}:${pair.target}` : key);
        }
      }
      if (preferences.self_loop !== undefined) {
        const loop = record(preferences.self_loop);
        const traversal = record(loop?.traversal);
        const trials = loop && Array.isArray(loop.side_trials) ? loop.side_trials : [];
        const seen = new Set<string>();
        if (!loop || !sameStringSet(Object.keys(loop), ["traversal", "side_trials"]) || !vectorValid(traversal) || !trials.length) {
          fail("self_loop_shape", "self_loop must declare supported traversal and nonempty side_trials");
        }
        for (const value of trials) {
          const trial = record(value);
          if (!trial || !sameStringSet(Object.keys(trial), ["side", "pair_placement"]) || typeof trial.side !== "string"
            || !sideAxis[trial.side] || sideAxis[trial.side] === traversal?.axis || seen.has(trial.side)
            || !["before_other_arrivals", "nearest_feasible"].includes(String(trial.pair_placement))) {
            fail("self_loop_side_trials", "side_trials must be unique supported tangent sides and pair placements");
          }
          if (trial && typeof trial.side === "string") seen.add(trial.side);
        }
      }
    }
  }
  const presentation = record(navigation.presentation);
  if (!presentation || !sameStringSet(Object.keys(presentation).filter(key => key !== "wrapping"), ["separator", "parts", "detail_display"])
    || typeof presentation.separator !== "string") {
    fail("presentation_shape", "presentation must declare separator, parts, and detail_display");
  } else {
    if (presentation.wrapping !== undefined && presentation.wrapping !== "prefer_part_boundaries") fail("wrapping", "wrapping must be prefer_part_boundaries");
    const detailDisplay = record(presentation.detail_display);
    if (!detailDisplay || !sameStringSet(Object.keys(detailDisplay), detailIds)
      || Object.values(detailDisplay).some((visible) => typeof visible !== "boolean")) {
      fail("detail_display", "presentation.detail_display must declare one boolean for every manifest render detail");
    }

    const parts = Array.isArray(presentation.parts) ? presentation.parts : undefined;
    if (!parts || parts.length === 0) {
      fail("label_parts", "presentation.parts must contain at least one annotation template");
    } else {
      const supportedAnnotations = navigationContract
        ? supportedAnnotationFields(navigationContract)
        : new Set<string>();
      const fields = new Set<string>();
      for (const [index, rawPart] of parts.entries()) {
        const part = record(rawPart);
        if (!part || !sameStringSet(Object.keys(part), ["field", "template", "resolve_node_name"])
          || typeof part.field !== "string" || !part.field.trim()
          || !Object.prototype.hasOwnProperty.call(COMPILED_EDGE_FIELD_REGISTRY, part.field)
          || typeof part.template !== "string" || !part.template.includes("{value}")
          || part.template.split("{value}").length !== 2
          || /\{[^{}]+\}/.test(part.template.replace("{value}", ""))
          || typeof part.resolve_node_name !== "boolean") {
          fail("label_part_shape", `presentation.parts[${index}] must declare a supported field, one {value} template token, and resolve_node_name`);
          continue;
        }
        if (!supportedAnnotations.has(part.field)) {
          fail("label_part_field", `presentation.parts[${index}].field '${part.field}' is not supported by relationship '${String(navigationType)}'`);
        }
        if (fields.has(part.field)) fail("label_part_duplicate", `presentation.parts repeats field '${part.field}'`);
        fields.add(part.field);
        if (part.resolve_node_name === true) {
          const reference = record(navigationContract?.presentation_annotation_references?.[part.field]);
          if (!reference || typeof reference.node_type !== "string" || !nodeTypes.has(reference.node_type)) {
            fail("label_part_reference", `presentation.parts[${index}] requests node-name resolution without a loaded contract reference for '${part.field}'`);
          }
        }
      }
    }
  }

  const fusion = record(navigation.containment_fusion);
  if (!fusion || !sameStringSet(Object.keys(fusion), ["relationship", "rule"])) {
    fail("containment_fusion_shape", "containment_fusion must declare relationship and rule");
  } else {
    const containmentType = fusion.relationship;
    const containmentContract = typeof containmentType === "string"
      ? bundle.contracts.relationships.find((relationship) => relationship.type === containmentType)
      : undefined;
    if (typeof containmentType !== "string" || !relationshipTypes.has(containmentType) || !containmentContract
      || !includedEdgeTypes.includes(containmentType)
      || !hierarchyEdges.includes(containmentType)) {
      fail("containment_fusion_relationship", "containment_fusion.relationship must reference an included hierarchy relationship contract");
    }
    if (containmentType === navigationType) {
      fail("containment_fusion_relationship", "containment and navigation relationships must be distinct");
    }
    if (fusion.rule !== "single_unannotated_navigation_occurrence") {
      fail("containment_fusion_rule", "containment_fusion.rule must be single_unannotated_navigation_occurrence");
    }
  }
}

function validateDisplayRules(
  bundle: Bundle,
  viewId: string,
  triple: string,
  profileId: string,
  rules: GuidedDisplayRule[],
  nodeTypes: Set<string>,
  add: (code: string, message: string) => void
): void {
  const label = `View '${viewId}' triple '${triple}' profile '${profileId}'`;
  if (!Array.isArray(rules) || rules.length === 0) {
    add("bundle.guided_view.empty_display_rules", `${label} must declare at least one display rule`);
    return;
  }

  rules.forEach((rule, index) => {
    if (!DISPLAY_PRESENCES.has(rule.presence)) {
      add("bundle.guided_view.unknown_presence", `${label} has unknown presence '${String(rule.presence)}'`);
    }
    if (!DISPLAY_LABELS.has(rule.label)) {
      add("bundle.guided_view.unknown_label", `${label} has unknown label '${String(rule.label)}'`);
    }
    if (index < rules.length - 1 && !rule.when) {
      add("bundle.guided_view.unreachable_display_rule", `${label} has an unconditional rule before the end of the list`);
    }
    if (index === rules.length - 1 && rule.when) {
      add("bundle.guided_view.missing_unconditional_rule", `${label} must end with an unconditional display rule`);
    }
    if (rule.when) {
      if (!SUPPORTED_PREDICATES.has(rule.when.kind)) {
        add("bundle.guided_view.unknown_predicate", `${label} uses unknown predicate '${String(rule.when.kind)}'`);
      }
      if (!nodeTypes.has(rule.when.node_type)) {
        add(
          "bundle.guided_view.unknown_predicate_node_type",
          `${label} predicate references unknown node type '${rule.when.node_type}'`
        );
      }
    }
  });
}

function validateProfileAliases(
  viewId: string,
  aliases: Record<string, string>,
  profileIds: Set<string>,
  add: (code: string, message: string) => void
): void {
  for (const [alias, target] of Object.entries(aliases)) {
    if (!profileIds.has(alias)) {
      add("bundle.guided_view.unknown_alias_profile", `View '${viewId}' aliases unknown profile '${alias}'`);
    }
    if (!profileIds.has(target)) {
      add("bundle.guided_view.unknown_alias_target", `View '${viewId}' alias '${alias}' targets unknown profile '${target}'`);
    }

    const visited = new Set<string>();
    let current: string | undefined = alias;
    while (current && aliases[current]) {
      if (visited.has(current)) {
        add("bundle.guided_view.alias_cycle", `View '${viewId}' has a profile alias cycle containing '${current}'`);
        break;
      }
      visited.add(current);
      current = aliases[current];
    }
  }
}

export function collectBundleDiagnostics(bundle: Bundle): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const add = (code: string, message: string): void => {
    diagnostics.push({
      stage: "bundle",
      code,
      severity: "error",
      message,
      file: bundle.manifestPath
    });
  };

  const nodeTokens = bundle.vocab.node_types.map(({ token }) => token);
  const relationshipTokens = bundle.vocab.relationship_types.map(({ token }) => token);
  const nodeTypes = new Set(nodeTokens);
  const relationshipTypes = new Set(relationshipTokens);
  validateDiagramMembership(bundle, add);
  for (const [source, config] of Object.entries(bundle.syntax.token_sources)) {
    const entries = (bundle.vocab as unknown as Record<string, unknown>)[config.key];
    const tokens = Array.isArray(entries)
      ? entries.flatMap(entry => {
        const token = record(entry)?.[config.token_field];
        return typeof token === "string" ? [token] : [];
      })
      : [];
    for (const message of tokenDeprecationErrors(config, tokens, bundle.syntax.parsing_model.case_sensitive)) {
      add("bundle.syntax.invalid_token_deprecation", `Token source '${source}': ${message}`);
    }
  }

  for (const collision of caseInsensitiveTokenCollisions(bundle)) {
    add(
      "bundle.syntax.case_insensitive_token_collision",
      `Token source '${collision.source}' has case-insensitive collision between ${collision.tokens
        .map((token) => `'${token}'`)
        .join(" and ")}`
    );
  }

  for (const duplicate of duplicateValues(nodeTokens)) {
    add("bundle.vocab.duplicate_node_type", `Node type '${duplicate}' is declared more than once`);
  }
  for (const duplicate of duplicateValues(relationshipTokens)) {
    add("bundle.vocab.duplicate_relationship_type", `Relationship type '${duplicate}' is declared more than once`);
  }

  const contractRelationshipTypes = bundle.contracts.relationships.map(({ type }) => type);
  for (const duplicate of duplicateValues(contractRelationshipTypes)) {
    add("bundle.contracts.duplicate_relationship", `Relationship contract '${duplicate}' is declared more than once`);
  }
  if (!sameStringSet(contractRelationshipTypes, relationshipTokens)) {
    add("bundle.contracts.relationship_coverage", "Relationship contracts must cover the relationship vocabulary exactly");
  }

  const triples: string[] = [];
  for (const relationship of bundle.contracts.relationships) {
    validatePresentationAnnotationReferences(relationship, nodeTypes, add);
    if (relationship.semantics !== undefined) {
      const semantics = record(relationship.semantics);
      const fields = semantics?.identity_fields;
      if (!semantics || !sameStringSet(Object.keys(semantics), ["directionality", "reciprocal_declarations", "identity_fields"])
        || !["directed", "symmetric"].includes(String(semantics.directionality))
        || !["preserve", "coalesce"].includes(String(semantics.reciprocal_declarations))
        || !Array.isArray(fields) || !["type", "from", "to"].every((field) => fields.includes(field))
        || fields.some((field) => !["type", "from", "to", "event", "guard", "effect", "props"].includes(field))
        || new Set(fields).size !== fields.length) {
        add("bundle.contracts.invalid_semantics", `Relationship '${relationship.type}' has an invalid semantic descriptor`);
      }
      if (semantics?.directionality === "symmetric" && relationship.allowed_endpoints.some((pair) =>
        !relationship.allowed_endpoints.some((reverse) => reverse.from === pair.to && reverse.to === pair.from))) {
        add("bundle.contracts.asymmetric_endpoints", `Symmetric relationship '${relationship.type}' must permit both authored endpoint directions`);
      }
    }
    if (!relationshipTypes.has(relationship.type)) {
      add("bundle.contracts.unknown_relationship", `Relationship contract uses unknown token '${relationship.type}'`);
    }
    for (const endpoint of relationship.allowed_endpoints) {
      if (!nodeTypes.has(endpoint.from)) {
        add(
          "bundle.contracts.unknown_endpoint_node_type",
          `Relationship '${relationship.type}' has unknown from node type '${endpoint.from}'`
        );
      }
      if (!nodeTypes.has(endpoint.to)) {
        add(
          "bundle.contracts.unknown_endpoint_node_type",
          `Relationship '${relationship.type}' has unknown to node type '${endpoint.to}'`
        );
      }
      triples.push(tripleKey(endpoint.from, relationship.type, endpoint.to));
    }
  }
  for (const duplicate of duplicateValues(triples)) {
    add("bundle.contracts.duplicate_endpoint_triple", `Allowed endpoint triple '${duplicate.replaceAll("\u0000", " ")}' is duplicated`);
  }

  const declaredProfileIds = bundle.manifest.profiles.map(({ id }) => id);
  const profileIds = new Set(declaredProfileIds);
  for (const duplicate of duplicateValues(declaredProfileIds)) {
    add("bundle.profiles.duplicate_manifest_id", `Manifest profile '${duplicate}' is declared more than once`);
  }
  if (!sameStringSet(Object.keys(bundle.profiles), declaredProfileIds)) {
    add("bundle.profiles.loaded_coverage", "Loaded profiles must match manifest profile declarations exactly");
  }

  const renderDetailEntries = Array.isArray(bundle.manifest.render_details)
    ? bundle.manifest.render_details
    : undefined;
  const declaredRenderDetailIds: string[] = [];
  if (!renderDetailEntries) {
    add("bundle.render_details.shape", "render_details must be an array");
  } else {
    for (const [index, rawEntry] of renderDetailEntries.entries()) {
      const entry = record(rawEntry);
      if (!entry || !sameStringSet(Object.keys(entry), ["id", "intent"])) {
        add("bundle.render_details.shape", `render_details[${index}] must contain exactly id and intent`);
        continue;
      }
      const id = entry.id;
      if (typeof id !== "string" || id.trim().length === 0) {
        add("bundle.render_details.invalid_id", `render_details[${index}].id must be a non-empty string`);
      } else {
        declaredRenderDetailIds.push(id);
      }
      if (typeof entry.intent !== "string" || entry.intent.trim().length === 0) {
        add("bundle.render_details.invalid_intent", `Render detail '${String(id)}' must have a non-empty intent`);
      }
    }
    for (const duplicate of duplicateValues(declaredRenderDetailIds)) {
      add("bundle.render_details.duplicate_id", `Render detail '${duplicate}' is declared more than once`);
    }
  }
  const renderDetailIds = new Set(declaredRenderDetailIds);

  const nodeDecoratorModeEntries = Array.isArray(bundle.manifest.node_decorator_modes)
    ? bundle.manifest.node_decorator_modes
    : undefined;
  const declaredNodeDecoratorModeIds: string[] = [];
  if (!nodeDecoratorModeEntries) {
    add("bundle.node_decorator_modes.shape", "node_decorator_modes must be an array");
  } else {
    for (const [index, rawEntry] of nodeDecoratorModeEntries.entries()) {
      const entry = record(rawEntry);
      if (!entry || !sameStringSet(Object.keys(entry), ["id", "intent", "show_node_type", "show_node_id"])) {
        add(
          "bundle.node_decorator_modes.shape",
          `node_decorator_modes[${index}] must contain exactly id, intent, show_node_type, and show_node_id`
        );
        continue;
      }
      const id = entry.id;
      if (typeof id !== "string" || id.trim().length === 0) {
        add("bundle.node_decorator_modes.invalid_id", `node_decorator_modes[${index}].id must be a non-empty string`);
      } else {
        declaredNodeDecoratorModeIds.push(id);
      }
      if (typeof entry.intent !== "string" || entry.intent.trim().length === 0) {
        add(
          "bundle.node_decorator_modes.invalid_intent",
          `Node decorator mode '${String(id)}' must have a non-empty intent`
        );
      }
      for (const field of ["show_node_type", "show_node_id"] as const) {
        if (typeof entry[field] !== "boolean") {
          add(
            "bundle.node_decorator_modes.invalid_display_value",
            `Node decorator mode '${String(id)}' field '${field}' must be boolean`
          );
        }
      }
    }
    for (const duplicate of duplicateValues(declaredNodeDecoratorModeIds)) {
      add("bundle.node_decorator_modes.duplicate_id", `Node decorator mode '${duplicate}' is declared more than once`);
    }
  }
  const nodeDecoratorModeIds = new Set(declaredNodeDecoratorModeIds);

  const toolDefaults = record(bundle.manifest.tool_defaults);
  if (!toolDefaults || !sameStringSet(
    Object.keys(toolDefaults),
    ["validation_profile_id", "render_detail_id", "node_decorator_mode_id"]
  )) {
    add(
      "bundle.tool_defaults.shape",
      "tool_defaults must contain exactly validation_profile_id, render_detail_id, and node_decorator_mode_id"
    );
  }
  if (toolDefaults) {
    const validationProfileId = toolDefaults.validation_profile_id;
    if (typeof validationProfileId !== "string" || validationProfileId.trim().length === 0) {
      add(
        "bundle.tool_defaults.invalid_validation_profile_id",
        "tool_defaults.validation_profile_id must be a non-empty string"
      );
    } else if (!profileIds.has(validationProfileId)) {
      add(
        "bundle.tool_defaults.unknown_validation_profile",
        `Tool validation profile '${validationProfileId}' is not declared by the bundle`
      );
    }
    const renderDetailId = toolDefaults.render_detail_id;
    if (typeof renderDetailId !== "string" || renderDetailId.trim().length === 0) {
      add(
        "bundle.tool_defaults.invalid_render_detail_id",
        "tool_defaults.render_detail_id must be a non-empty string"
      );
    } else if (!renderDetailIds.has(renderDetailId)) {
      add(
        "bundle.tool_defaults.unknown_render_detail",
        `Tool render detail '${renderDetailId}' is not declared by the bundle`
      );
    }
    const nodeDecoratorModeId = toolDefaults.node_decorator_mode_id;
    if (typeof nodeDecoratorModeId !== "string" || nodeDecoratorModeId.trim().length === 0) {
      add(
        "bundle.tool_defaults.invalid_node_decorator_mode_id",
        "tool_defaults.node_decorator_mode_id must be a non-empty string"
      );
    } else if (!nodeDecoratorModeIds.has(nodeDecoratorModeId)) {
      add(
        "bundle.tool_defaults.unknown_node_decorator_mode",
        `Tool node decorator mode '${nodeDecoratorModeId}' is not declared by the bundle`
      );
    }
  }

  for (const view of bundle.views.views) {
    if (view.conventions.renderer_defaults === undefined) {
      continue;
    }
    const rendererDefaults = record(view.conventions.renderer_defaults);
    if (rendererDefaults?.relationship_references !== undefined) {
      const references = rendererDefaults.relationship_references;
      if (!Array.isArray(references)) {
        add("bundle.renderer.relationship_references_shape", `View '${view.id}' relationship_references must be an array`);
      } else {
        const roles = new Set<string>();
        for (const raw of references) {
          const reference = record(raw);
          if (!reference || !sameStringSet(Object.keys(reference), ["relationship", "node_types", "direction", "role", "label", "detail_setting"])
            || !relationshipTypes.has(String(reference.relationship))
            || !Array.isArray(reference.node_types) || reference.node_types.length === 0
            || reference.node_types.some((type) => !nodeTypes.has(type) || !view.projection.include_node_types.includes(type))
            || !["incoming", "outgoing", "incident"].includes(String(reference.direction))
            || ["role", "label", "detail_setting"].some((key) => typeof reference[key] !== "string" || !String(reference[key]).trim())) {
            add("bundle.renderer.relationship_reference_invalid", `View '${view.id}' has an invalid relationship reference`);
            continue;
          }
          if (roles.has(String(reference.role))) add("bundle.renderer.relationship_reference_duplicate_role", `View '${view.id}' repeats reference role '${reference.role}'`);
          roles.add(String(reference.role));
          const contract = bundle.contracts.relationships.find((relationship) => relationship.type === reference.relationship);
          if (reference.node_types.some((nodeType) => !contract?.allowed_endpoints.some((pair) =>
            reference.direction === "outgoing" ? pair.from === nodeType
              : reference.direction === "incoming" ? pair.to === nodeType
                : pair.from === nodeType || pair.to === nodeType))) {
            add("bundle.renderer.relationship_reference_endpoints", `View '${view.id}' reference '${reference.role}' has no legal endpoint for its configured direction`);
          }
          const referenceSchema = record(record(bundle.projectionSchema.$defs)?.reference);
          const properties = record(referenceSchema?.properties);
          for (const field of ["role", "group"]) {
            const allowed = record(properties?.[field])?.enum;
            if (Array.isArray(allowed) && !allowed.includes(reference.role)) {
              add("bundle.renderer.relationship_reference_schema", `View '${view.id}' reference '${reference.role}' is not permitted by projection reference ${field}`);
            }
          }
          const detailDisplay = record(rendererDefaults.detail_display);
          if (bundle.manifest.render_details.some(({ id }) => typeof record(detailDisplay?.[id])?.[String(reference.detail_setting)] !== "boolean")) {
            add("bundle.renderer.relationship_reference_detail_setting", `View '${view.id}' reference '${reference.role}' must declare its detail switch in every detail policy`);
          }
        }
      }
    }
    const detailDisplay = record(rendererDefaults?.detail_display);
    const batchApplicability = record(rendererDefaults?.batch_applicability);
    validateIaPlaceMapPolicy(
      bundle,
      view,
      rendererDefaults?.ia_place_map,
      declaredRenderDetailIds,
      nodeTypes,
      relationshipTypes,
      add
    );
    if (!rendererDefaults || !detailDisplay) {
      add(
        "bundle.render_details.policy_shape",
        `Rendering view '${view.id}' must declare renderer_defaults.detail_display as an object`
      );
      continue;
    }
    if (
      !batchApplicability
      || !sameStringSet(Object.keys(batchApplicability), ["kind", "minimum"])
      || batchApplicability.kind !== "visible_semantic_node_count"
      || !Number.isInteger(batchApplicability.minimum)
      || (batchApplicability.minimum as number) < 1
    ) {
      add(
        "bundle.render_batch.applicability_shape",
        `Rendering view '${view.id}' must declare batch_applicability as { kind: visible_semantic_node_count, minimum: positive integer }`
      );
    }
    // This backend owns the presentation shape; node/edge identifiers remain bundle data.
    if (view.id === "ui_contracts" || rendererDefaults.ui_contracts_presentation !== undefined) {
      for (const problem of uiContractsPresentationProblems(rendererDefaults.ui_contracts_presentation, detailDisplay)) {
        add("bundle.ui_contracts.presentation_shape", `View '${view.id}': ${problem}`);
      }
    }
    // These staged backends require the shared cell-sizing contract.
    if ((view.id === "scenario_flow" || view.id === "service_blueprint"
      || rendererDefaults.cell_sizing !== undefined)
      && !isRendererCellSizingConfig(rendererDefaults.cell_sizing)) {
      add("bundle.renderer.cell_sizing_shape", `Rendering view '${view.id}' must declare valid renderer_defaults.cell_sizing`);
    }
    if (view.id === "scenario_flow") {
      const layout = record(rendererDefaults.scenario_flow_layout);
      const lanes = Array.isArray(layout?.lanes) ? layout.lanes : undefined;
      const laneRecords = lanes?.map(record);
      const laneIds = laneRecords?.map((lane) => lane?.id).filter((id): id is string => typeof id === "string");
      const secondaryPlacement = record(layout?.secondary_placement);
      const secondaryPlacementEdgeTypes = strings(secondaryPlacement?.edge_types);
      const validLanes = laneRecords !== undefined
        && laneRecords.length > 0
        && laneRecords.every((lane) => lane
          && sameStringSet(Object.keys(lane), ["id", "label", "node_types"])
          && typeof lane.id === "string"
          && lane.id.trim().length > 0
          && typeof lane.label === "string"
          && lane.label.trim().length > 0
          && strings(lane.node_types) !== undefined
          && (lane.node_types as string[]).length > 0);
      if (
        !layout
        || !sameStringSet(Object.keys(layout), [
          "primary_lane_id",
          "lanes",
          "empty_lane_policy",
          "component_order",
          "component_gap_rows",
          "branch_order",
          "trailing_track_policy",
          "secondary_placement"
        ])
        || !validLanes
        || !laneIds
        || duplicateValues(laneIds).length > 0
        || typeof layout.primary_lane_id !== "string"
        || !laneIds.includes(layout.primary_lane_id)
        || (layout.empty_lane_policy !== "omit" && layout.empty_lane_policy !== "show")
        || layout.component_order !== "source"
        || !Number.isInteger(layout.component_gap_rows)
        || (layout.component_gap_rows as number) < 0
        || layout.branch_order !== "source"
        || (layout.trailing_track_policy !== "trim" && layout.trailing_track_policy !== "preserve")
        || !secondaryPlacement
        || !sameStringSet(Object.keys(secondaryPlacement), ["edge_types", "strategy", "overflow"])
        || !secondaryPlacementEdgeTypes
        || secondaryPlacementEdgeTypes.length === 0
        || duplicateValues(secondaryPlacementEdgeTypes).length > 0
        || secondaryPlacement.strategy !== "source_next_band"
        || secondaryPlacement.overflow !== "extend_semantic_bands"
      ) {
        add(
          "bundle.scenario_flow.layout_shape",
          "Rendering view 'scenario_flow' must declare a valid renderer_defaults.scenario_flow_layout"
        );
      }
    }
    if (view.id === "journey_map") {
      const layout = record(rendererDefaults.journey_map_layout);
      if (
        !layout
        || !sameStringSet(Object.keys(layout), [
          "branch_placement",
          "branch_order",
          "scope",
          "disconnected_components",
          "unsupported_branch_fallback"
        ])
        || (layout.branch_placement !== "stacked" && layout.branch_placement !== "inline")
        || layout.branch_order !== "source"
        || layout.scope !== "sibling_steps"
        || layout.disconnected_components !== "source_sequential"
        || layout.unsupported_branch_fallback !== "source_row"
      ) {
        add(
          "bundle.journey_map.layout_shape",
          "Rendering view 'journey_map' must declare a valid renderer_defaults.journey_map_layout"
        );
      }
    }
    for (const policyId of Object.keys(detailDisplay)) {
      if (!renderDetailIds.has(policyId)) {
        add(
          "bundle.render_details.unknown_policy_id",
          `Rendering view '${view.id}' declares policy for unknown render detail '${policyId}'`
        );
      }
    }
    for (const detailId of declaredRenderDetailIds) {
      if (!Object.prototype.hasOwnProperty.call(detailDisplay, detailId)) {
        add(
          "bundle.render_details.policy_coverage",
          `Rendering view '${view.id}' is missing detail_display policy '${detailId}'`
        );
        continue;
      }
      const policy = record(detailDisplay[detailId]);
      if (!policy) {
        add(
          "bundle.render_details.policy_shape",
          `Rendering view '${view.id}' detail_display.${detailId} must be an object`
        );
        continue;
      }
      for (const [setting, value] of Object.entries(policy)) {
        if (typeof value !== "boolean") {
          add(
            "bundle.render_details.invalid_display_value",
            `Rendering view '${view.id}' detail_display.${detailId}.${setting} must be boolean`
          );
        }
      }
    }
  }

  validateBundleReferences(bundle, add);

  if (!bundle.authoring) {
    return sortDiagnostics(diagnostics);
  }

  const authoring = bundle.authoring;
  if (!sameStringSet(Object.keys(authoring), ["version", "guided_addition", "node_id_suggestions", "node_forms", "placement_policies"])) {
    add("bundle.authoring.artifact_shape", "Authoring artifact must contain only the declared v0.1 sections");
  }
  const guidedAddition = record(authoring.guided_addition);
  if (!guidedAddition || !sameStringSet(Object.keys(guidedAddition), ["default_display_profile_id", "warning_messages", "edge_field_labels"])) {
    add("bundle.authoring.guided_addition_shape", "guided_addition has unexpected or missing fields");
  }
  const defaultDisplayProfileId = typeof guidedAddition?.default_display_profile_id === "string"
    ? guidedAddition.default_display_profile_id
    : "";
  if (!profileIds.has(defaultDisplayProfileId)) {
    add(
      "bundle.authoring.unknown_default_display_profile",
      `Guided Addition default display profile '${defaultDisplayProfileId}' is not declared by the bundle`
    );
  }
  const warningMessages = record(guidedAddition?.warning_messages);
  const duplicateEdge = record(warningMessages?.duplicate_edge);
  const duplicateDefault = duplicateEdge?.default;
  const duplicateOverrides = record(duplicateEdge?.by_relationship);
  if (!warningMessages || !sameStringSet(Object.keys(warningMessages), ["duplicate_edge"])) {
    add("bundle.authoring.warning_messages_shape", "guided_addition.warning_messages must contain only duplicate_edge");
  }
  if (!duplicateEdge || !sameStringSet(Object.keys(duplicateEdge), ["default", "by_relationship"])) {
    add("bundle.authoring.duplicate_edge_warning_shape", "duplicate_edge warning metadata has unexpected or missing fields");
  }
  const validateWarningTemplate = (
    value: unknown,
    label: string,
    requiredPlaceholders: string[]
  ): void => {
    if (typeof value !== "string" || value.trim().length === 0) {
      add("bundle.authoring.invalid_warning_template", `${label} must be a non-empty string`);
      return;
    }
    const placeholders = [...value.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]!);
    const allowed = new Set(["source", "relationship", "target"]);
    const unmatchedBraces = value.replaceAll(/\{[^{}]+\}/g, "").includes("{") ||
      value.replaceAll(/\{[^{}]+\}/g, "").includes("}");
    if (unmatchedBraces || placeholders.some((placeholder) => !allowed.has(placeholder))) {
      add("bundle.authoring.invalid_warning_placeholder", `${label} contains an unsupported placeholder`);
    }
    for (const placeholder of requiredPlaceholders) {
      if (!placeholders.includes(placeholder)) {
        add("bundle.authoring.missing_warning_placeholder", `${label} must contain {${placeholder}}`);
      }
    }
  };
  validateWarningTemplate(duplicateDefault, "The default duplicate-edge warning", ["source", "relationship", "target"]);
  if (!duplicateOverrides) {
    add("bundle.authoring.duplicate_edge_warning_overrides", "duplicate_edge.by_relationship must be an object");
  } else {
    const relationshipTypes = new Set(bundle.contracts.relationships.map((relationship) => relationship.type));
    for (const [relationshipType, template] of Object.entries(duplicateOverrides)) {
      if (!relationshipTypes.has(relationshipType)) {
        add("bundle.authoring.unknown_warning_relationship", `Duplicate-edge warning references unknown relationship '${relationshipType}'`);
      }
      validateWarningTemplate(template, `Duplicate-edge warning for '${relationshipType}'`, ["source", "target"]);
    }
  }
  const edgeFieldLabels = record(guidedAddition?.edge_field_labels);
  const expectedEdgeFields = new Set<string>();
  for (const relationship of bundle.contracts.relationships) {
    for (const constraint of relationship.constraints) {
      const logic = constraint.rule_logic;
      if (logic?.kind === "edge_field_support") {
        (strings(logic.annotations) ?? []).forEach((value) => expectedEdgeFields.add(value));
        (strings(logic.properties) ?? []).forEach((value) => expectedEdgeFields.add(value));
      }
    }
  }
  if (!edgeFieldLabels || !sameStringSet(Object.keys(edgeFieldLabels), [...expectedEdgeFields])) {
    add("bundle.authoring.edge_field_label_coverage", "guided_addition.edge_field_labels must cover every supported edge field exactly");
  } else {
    for (const [field, label] of Object.entries(edgeFieldLabels)) {
      if (typeof label !== "string" || label.trim().length === 0) {
        add("bundle.authoring.invalid_edge_field_label", `Guided edge field '${field}' must have a non-empty label`);
      }
    }
  }
  if (
    !sameStringSet(Object.keys(authoring.node_id_suggestions), ["sequence_policy", "minimum_digits", "prefix_by_type"])
  ) {
    add("bundle.authoring.id_suggestion_shape", "node_id_suggestions has unexpected or missing fields");
  }
  if (authoring.node_id_suggestions.sequence_policy !== "max_numeric_plus_one") {
    add(
      "bundle.authoring.unknown_sequence_policy",
      `Unknown node ID sequence policy '${String(authoring.node_id_suggestions.sequence_policy)}'`
    );
  }
  if (!Number.isInteger(authoring.node_id_suggestions.minimum_digits) || authoring.node_id_suggestions.minimum_digits < 1) {
    add("bundle.authoring.invalid_minimum_digits", "node_id_suggestions.minimum_digits must be a positive integer");
  }

  if (!sameStringSet(Object.keys(authoring.node_id_suggestions.prefix_by_type), nodeTokens)) {
    add("bundle.authoring.prefix_coverage", "Authoring ID prefixes must cover the node vocabulary exactly");
  }
  for (const [nodeType, prefix] of Object.entries(authoring.node_id_suggestions.prefix_by_type)) {
    if (!nodeTypes.has(nodeType)) {
      add("bundle.authoring.unknown_prefix_node_type", `Authoring ID prefix references unknown node type '${nodeType}'`);
    }
    if (typeof prefix !== "string" || prefix.length === 0) {
      add("bundle.authoring.invalid_prefix", `Authoring ID prefix for '${nodeType}' must be a non-empty string`);
    }
  }
  for (const duplicate of duplicateValues(Object.values(authoring.node_id_suggestions.prefix_by_type))) {
    add("bundle.authoring.duplicate_prefix", `Authoring ID prefix '${duplicate}' is assigned to more than one node type`);
  }

  if (!sameStringSet(Object.keys(authoring.node_forms), ["common_fields", "by_type"])) {
    add("bundle.authoring.node_forms_shape", "node_forms has unexpected or missing fields");
  }

  const commonFields = authoring.node_forms.common_fields;
  commonFields.forEach((descriptor, index) => validateFieldDescriptor(descriptor, `Common authoring field ${index}`, add));
  const commonSources = commonFields.map((descriptor) =>
    descriptor.source === "property" ? `property:${descriptor.property ?? ""}` : descriptor.source
  );
  if (!sameStringSet(commonSources, ["node_id", "name", "property:description"])) {
    add("bundle.authoring.common_field_coverage", "Common authoring fields must be node_id, name, and property description");
  }
  if (commonFields.some((descriptor) => descriptor.prominence !== "primary")) {
    add("bundle.authoring.common_field_prominence", "All common authoring fields must be primary");
  }

  if (!sameStringSet(Object.keys(authoring.node_forms.by_type), nodeTokens)) {
    add("bundle.authoring.form_coverage", "Authoring node forms must cover the node vocabulary exactly");
  }

  const knownProperties = expectedNodeProperties(bundle);
  const commonProperties = new Set(
    commonFields.filter((descriptor) => descriptor.source === "property" && descriptor.property).map((descriptor) => descriptor.property!)
  );
  for (const nodeType of nodeTokens) {
    const form = authoring.node_forms.by_type[nodeType];
    if (!form) {
      continue;
    }
    if (!sameStringSet(Object.keys(form), ["properties"])) {
      add("bundle.authoring.node_form_shape", `Authoring form for '${nodeType}' has unexpected or missing fields`);
    }
    form.properties.forEach((descriptor, index) =>
      validateFieldDescriptor(descriptor, `Authoring field ${nodeType}[${index}]`, add)
    );
    for (const descriptor of form.properties) {
      if (descriptor.choices_from !== undefined && !Array.isArray(resolveBundleFieldReference(bundle, descriptor.choices_from))) {
        add("bundle.authoring.invalid_choices_reference", `Authoring choices for '${nodeType}.${descriptor.property}' must resolve to a list`);
      }
      const where = descriptor.choices_from?.where;
      if (where && (!record(where) || !sameStringSet(Object.keys(where), ["selector", "equals"])
        || typeof where.selector !== "string" || !where.selector || !["string", "number", "boolean"].includes(typeof where.equals)
        || !descriptor.choices_from!.selector.includes("*"))) {
        add("bundle.authoring.invalid_choices_filter", `Authoring choices filter for '${nodeType}.${descriptor.property}' is invalid`);
      }
      if (descriptor.required !== undefined && typeof descriptor.required !== "boolean") add("bundle.authoring.invalid_required_field", `Authoring required flag for '${nodeType}.${descriptor.property}' must be boolean`);
    }
    if (form.properties.some((descriptor) => descriptor.source !== "property" || !["primary", "advanced"].includes(descriptor.prominence))) {
      add("bundle.authoring.advanced_field_shape", `Authoring fields for '${nodeType}' must be property fields with valid prominence`);
    }
    const expected = [...(knownProperties.get(nodeType) ?? [])].filter((property) => !commonProperties.has(property));
    const actual = form.properties.map((descriptor) => descriptor.property ?? "");
    if (!sameStringSet(actual, expected)) {
      add(
        "bundle.authoring.property_coverage",
        `Authoring properties for '${nodeType}' must match bundle-known properties (expected: ${expected.sort().join(", ")})`
      );
    }
    for (const duplicate of duplicateValues(actual)) {
      add("bundle.authoring.duplicate_property", `Authoring property '${nodeType}.${duplicate}' is declared more than once`);
    }
  }

  if (!sameStringSet(Object.keys(authoring.placement_policies), ["default"])) {
    add("bundle.authoring.placement_policies_shape", "placement_policies must contain only the default policy");
  }
  const placement = authoring.placement_policies.default;
  const supportedPlacementValues: Record<string, readonly string[]> = {
    fallback: ["last"],
    outgoing_sequence: ["after_anchor", "after_containing_top_level_node"],
    incoming_sequence: ["before_anchor", "before_containing_top_level_node"],
    structural_new_target: ["nested_last"],
    structural_existing_target: ["reparent_with_confirmation"],
    edge_in_source_body: ["after_relationships_before_nested_nodes", "last"],
    edge_to_name_hint: ["target_name"]
  };
  if (!sameStringSet(Object.keys(placement), Object.keys(supportedPlacementValues))) {
    add("bundle.authoring.placement_policy_shape", "The default placement policy has unexpected or missing fields");
  }
  for (const [field, supported] of Object.entries(supportedPlacementValues)) {
    const actual = (placement as unknown as Record<string, unknown>)[field];
    if (!supported.includes(String(actual))) {
      add(
        "bundle.authoring.unknown_placement_policy_value",
        `Default placement field '${field}' must use a supported value (${supported.join(", ")})`
      );
    }
  }

  for (const [profileId, profile] of Object.entries(bundle.profiles)) {
    for (const rule of profile.rules) {
      if (rule.rule_logic?.kind !== "id_prefix_type_coupling") {
        continue;
      }
      let resolved: Record<string, string> | undefined;
      try {
        resolved = resolveProfileRuleField<Record<string, string>>(bundle, rule, "prefix_map");
      } catch {
        continue;
      }
      if (!resolved || !sameStringSet(Object.keys(resolved), nodeTokens)) {
        add("bundle.authoring.profile_prefix_coverage", `Profile '${profileId}' prefix rule must cover every node type`);
      }
    }
  }

  for (const relationship of bundle.contracts.relationships) {
    const semantics = relationship.authoring;
    if (!semantics) {
      add("bundle.authoring.missing_relationship_semantics", `Relationship '${relationship.type}' lacks authoring semantics`);
    } else {
      if (!sameStringSet(Object.keys(semantics), ["graph_role", "source_representation", "source_organization"])) {
        add("bundle.authoring.relationship_semantics_shape", `Relationship '${relationship.type}' authoring metadata has unexpected fields`);
      }
      if (!GRAPH_ROLES.has(semantics.graph_role)) {
        add("bundle.authoring.unknown_graph_role", `Relationship '${relationship.type}' has unknown graph role '${semantics.graph_role}'`);
      }
      if (!SOURCE_REPRESENTATIONS.has(semantics.source_representation)) {
        add(
          "bundle.authoring.unknown_source_representation",
          `Relationship '${relationship.type}' has unknown source representation '${semantics.source_representation}'`
        );
      }
      if (!SOURCE_ORGANIZATIONS.has(semantics.source_organization)) {
        add(
          "bundle.authoring.unknown_source_organization",
          `Relationship '${relationship.type}' has unknown source organization '${semantics.source_organization}'`
        );
      }
    }

    const supportRules = relationship.constraints.filter((constraint) => constraint.rule_logic?.kind === "edge_field_support");
    if (supportRules.length !== 1) {
      add(
        "bundle.authoring.edge_field_support_coverage",
        `Relationship '${relationship.type}' must declare exactly one edge_field_support rule`
      );
      continue;
    }
    const support = supportRules[0].rule_logic as RuleLogic;
    const annotations = strings(support.annotations);
    const properties = strings(support.properties);
    if (!annotations || !properties) {
      add(
        "bundle.authoring.invalid_edge_field_support",
        `Relationship '${relationship.type}' edge_field_support must declare annotation and property arrays`
      );
      continue;
    }
    for (const annotation of annotations) {
      if (!EDGE_ANNOTATION_FIELDS.has(annotation)) {
        add(
          "bundle.authoring.unknown_edge_annotation",
          `Relationship '${relationship.type}' supports unknown edge annotation '${annotation}'`
        );
      }
    }
    if (duplicateValues(annotations).length > 0 || duplicateValues(properties).length > 0) {
      add("bundle.authoring.duplicate_edge_field", `Relationship '${relationship.type}' declares a supported edge field more than once`);
    }

    for (const constraint of relationship.constraints) {
      const logic = constraint.rule_logic;
      if (logic?.kind === "required_edge_property") {
        if (logic.relationship !== relationship.type) {
          add(
            "bundle.authoring.required_edge_property_relationship",
            `Relationship '${relationship.type}' required_edge_property rule must reference its owning relationship`
          );
        }
        if (typeof logic.property !== "string" || !properties.includes(logic.property)) {
          add(
            "bundle.authoring.required_edge_property_support",
            `Relationship '${relationship.type}' requires an edge property that is not explicitly supported`
          );
        }
      }
      if (logic?.kind === "optional_annotations") {
        const optional = strings(logic.supports);
        if (!optional || optional.some((field) => !annotations.includes(field))) {
          add(
            "bundle.authoring.optional_annotation_support",
            `Relationship '${relationship.type}' optional annotations must be included in edge_field_support`
          );
        }
      }
    }
  }

  const expectedTriples = new Set(triples);
  for (const view of bundle.views.views) {
    const guided = view.conventions.guided_addition;
    if (!guided) {
      add("bundle.guided_view.missing", `View '${view.id}' lacks guided addition metadata`);
      continue;
    }

    if (!sameStringSet(Object.keys(guided), ["profile_aliases", "relationships"])) {
      add("bundle.guided_view.shape", `View '${view.id}' guided addition metadata has unexpected or missing fields`);
    }

    const aliases = guided.profile_aliases ?? {};
    validateProfileAliases(view.id, aliases, profileIds, add);
    let resolvedDefaultProfile = defaultDisplayProfileId;
    const defaultVisited = new Set<string>();
    while (aliases[resolvedDefaultProfile]) {
      if (defaultVisited.has(resolvedDefaultProfile)) break;
      defaultVisited.add(resolvedDefaultProfile);
      resolvedDefaultProfile = aliases[resolvedDefaultProfile];
    }
    const explicitProfiles = declaredProfileIds.filter((profileId) => aliases[profileId] === undefined);
    const actualTriples = guided.relationships.map((relationship) => tripleKey(relationship.from, relationship.type, relationship.to));
    if (!sameStringSet(actualTriples, expectedTriples)) {
      add("bundle.guided_view.incomplete_triple_coverage", `View '${view.id}' must explicitly cover every allowed endpoint triple`);
    }
    for (const duplicate of duplicateValues(actualTriples)) {
      add(
        "bundle.guided_view.duplicate_triple",
        `View '${view.id}' declares triple '${duplicate.replaceAll("\u0000", " ")}' more than once`
      );
    }

    for (const relationship of guided.relationships) {
      const key = tripleKey(relationship.from, relationship.type, relationship.to);
      const readableTriple = `${relationship.from} ${relationship.type} ${relationship.to}`;
      if (!sameStringSet(Object.keys(relationship), ["from", "type", "to", "role", "display_by_profile"])) {
        add("bundle.guided_view.relationship_shape", `View '${view.id}' triple '${readableTriple}' has unexpected or missing fields`);
      }
      if (!expectedTriples.has(key)) {
        add("bundle.guided_view.unknown_triple", `View '${view.id}' declares unknown triple '${readableTriple}'`);
      }
      if (!GUIDED_ROLES.has(relationship.role)) {
        add("bundle.guided_view.unknown_role", `View '${view.id}' triple '${readableTriple}' has unknown role '${relationship.role}'`);
      }
      if (!sameStringSet(Object.keys(relationship.display_by_profile), explicitProfiles)) {
        add(
          "bundle.guided_view.profile_coverage",
          `View '${view.id}' triple '${readableTriple}' must declare each non-aliased profile exactly`
        );
      }
      if (!relationship.display_by_profile[resolvedDefaultProfile]) {
        add(
          "bundle.guided_view.default_profile_unresolvable",
          `View '${view.id}' triple '${readableTriple}' cannot resolve Guided Addition default profile '${defaultDisplayProfileId}'`
        );
      }
      for (const [profileId, rules] of Object.entries(relationship.display_by_profile)) {
        if (!profileIds.has(profileId)) {
          add(
            "bundle.guided_view.unknown_display_profile",
            `View '${view.id}' triple '${readableTriple}' declares unknown profile '${profileId}'`
          );
        }
        validateDisplayRules(bundle, view.id, readableTriple, profileId, rules, nodeTypes, add);
      }
    }
  }

  return sortDiagnostics(diagnostics);
}

export function validateLoadedBundle(bundle: Bundle): void {
  const diagnostics = collectBundleDiagnostics(bundle);
  if (diagnostics.length > 0) {
    throw new BundleValidationError(diagnostics);
  }
}
