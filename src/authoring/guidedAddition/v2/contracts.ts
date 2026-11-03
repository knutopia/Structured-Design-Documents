import type { Diagnostic } from "../../../types.js";
import type { Handle } from "../../contracts.js";
import type { GuidedDocumentSnapshot } from "../sharedContracts.js";
import type {
  CompletedAdditionProposalV1,
  ExistingNodeRefV1,
  GuidedAdditionActionV1,
  GuidedAdditionStateV1,
  GuidedPageV1,
  GuidedProposalReviewV1
} from "../v1/contracts.js";

/** V2 selectors are separate from V1's historical diagram-type filters. */
export type GuidedBrowseSelectorV2 =
  | { kind: "all" }
  | { kind: "view"; view_id: string }
  | { kind: "named"; diagram_id: string };
export type ExistingElementRefV2 =
  | { kind: "node"; handle: Handle; node_id: string }
  | { kind: "edge"; handle: Handle };

export interface NamedDiagramV2 {
  diagram_id: string;
  declaration_handle: Handle;
  name: string;
  view_id?: string;
  node_ids: string[];
  edge_handles: Handle[];
  inclusions: Array<{ node_id: string; reasons: Array<"explicit_node" | "assigned_edge_endpoint"> }>;
  diagnostics: Diagnostic[];
}
export interface GuidedEdgeOccurrenceV2 {
  handle: Handle;
  from: string;
  from_type: string;
  type: string;
  to: string;
  to_type: string;
  source_order: number;
  line: number;
  to_name: string | null;
  event: string | null;
  guard: string | null;
  effect: string | null;
  props: Record<string, string>;
  explicit_diagram_ids: string[];
}
export interface GuidedDocumentSnapshotV2 {
  kind: "sdd-guided-document-snapshot-v2";
  snapshot_version: "2.0";
  base: GuidedDocumentSnapshot;
  capability: { supported: boolean; declaration_type?: string; membership_property?: string; enabled_view_ids: string[] };
  diagrams: NamedDiagramV2[];
  node_assignments: Array<{ node_id: string; diagram_ids: string[] }>;
  edges: GuidedEdgeOccurrenceV2[];
  diagnostics: Diagnostic[];
}
export interface AssignmentIntentV2 {
  element: "content" | "new_node" | "existing";
  diagram_ids: string[];
}
export interface CompletedAdditionProposalV2 {
  kind: "sdd-addition-proposal";
  proposal_version: "2.0";
  proposal_id: string;
  document_context: CompletedAdditionProposalV1["document_context"];
  intent:
    | { kind: "ordinary_addition"; proposal: CompletedAdditionProposalV1 }
    | { kind: "create_diagram"; proposal: CompletedAdditionProposalV1 }
    | { kind: "assign_existing"; element: ExistingElementRefV2 };
  assignments: AssignmentIntentV2[];
}
export type GuidedAdditionActionV2 =
  | { kind: "ordinary"; action: GuidedAdditionActionV1 }
  | { kind: "open_selector"; browse_id: string }
  | { kind: "set_selector"; browse_id: string; selector: GuidedBrowseSelectorV2 }
  | { kind: "set_scope"; browse_id: string; scope: "members" | "document" }
  | { kind: "choose_entry"; entry: "ordinary" | "standalone" | "relationship" | "create_diagram" | "assign_existing" }
  | { kind: "choose_target"; diagram_id: string }
  | { kind: "choose_element_kind"; element_kind: "node" | "edge" }
  | { kind: "choose_element"; element: ExistingElementRefV2 }
  | { kind: "set_assignments"; assignments: AssignmentIntentV2[] }
  | { kind: "choose_assignment"; choice: "suggested" | "choose" | "unassigned" }
  | { kind: "continue" }
  | { kind: "back" };
export type GuidedProgressV2 =
  | { kind: "entry" }
  | { kind: "ordinary"; state: GuidedAdditionStateV1 }
  | { kind: "create_diagram"; state?: GuidedAdditionStateV1 }
  | { kind: "select_target"; anchor?: ExistingElementRefV2 }
  | { kind: "select_element_kind"; diagram_id: string }
  | { kind: "select_element"; diagram_id: string; element_kind?: "node" | "edge" }
  | { kind: "select_assignments"; element?: ExistingElementRefV2 }
  | { kind: "new_assignment"; proposal: CompletedAdditionProposalV1; review: GuidedProposalReviewV1; phase: "reuse" | "suggest" | "content" | "new_node"; resume_state?: GuidedAdditionStateV1 }
  | { kind: "review" };
export interface GuidedAdditionStateV2 {
  kind: "sdd-guided-addition-state";
  workflow_version: "2.0";
  document_context: GuidedAdditionStateV1["document_context"];
  selectors: Record<string, GuidedBrowseSelectorV2>;
  scopes?: Record<string, "members" | "document">;
  assignments: AssignmentIntentV2[];
  assignments_confirmed?: boolean;
  new_node_assignment_confirmed?: boolean;
  reuse_checked?: boolean;
  progress: GuidedProgressV2;
}
export interface GuidedChoiceV2 {
  choice_id: string;
  display: string;
  description?: string;
  action: GuidedAdditionActionV2;
}
export type GuidedPageV2 =
  | { kind: "ordinary"; page: GuidedPageV1; value_labels?: Record<string, Record<string, string>>; prefer_choice_prompt?: boolean }
  | { kind: "choice"; page_id: string; title: string; lines: string[]; choices: GuidedChoiceV2[] };
export interface GuidedProposalReviewV2 {
  title: string;
  lines: string[];
  effects: Array<{
    element: string;
    existing_diagram_ids: string[];
    added_diagram_ids: string[];
    resulting_diagram_ids: string[];
    endpoint_node_ids: string[];
  }>;
}
export type GuidedAdditionResultV2 =
  | { kind: "sdd-guided-addition-step"; api_version: "2.0"; state: GuidedAdditionStateV2; page: GuidedPageV2; diagnostics: Diagnostic[] }
  | { kind: "sdd-guided-addition-complete"; api_version: "2.0"; state: GuidedAdditionStateV2; proposal: CompletedAdditionProposalV2; review: GuidedProposalReviewV2; diagnostics: Diagnostic[] }
  | { kind: "sdd-guided-addition-no-change"; api_version: "2.0"; state: GuidedAdditionStateV2; diagnostics: Diagnostic[] };
export interface BeginGuidedAdditionRequestV2 { workflow_version: "2.0"; anchor?: ExistingNodeRefV1 }
export interface GuidedAdditionRuntimeV2 {
  begin(snapshot: GuidedDocumentSnapshotV2, request: BeginGuidedAdditionRequestV2): GuidedAdditionResultV2;
  advance(snapshot: GuidedDocumentSnapshotV2, state: GuidedAdditionStateV2, action: GuidedAdditionActionV2): GuidedAdditionResultV2;
  restore(snapshot: GuidedDocumentSnapshotV2, previous: GuidedAdditionResultV2, current: GuidedAdditionStateV2): GuidedAdditionResultV2;
  discardFormDrafts(action: GuidedAdditionActionV2): boolean;
}
