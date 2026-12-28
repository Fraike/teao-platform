import type { SAMPLE_CLOSURE_RESULTS } from '../../server/shared/sample-access.ts';

export type SampleStatus = 'pending_intake' | 'pending_production' | 'in_production' | 'pending_inspection'
  | 'pending_review' | 'pending_shipment' | 'shipped' | 'completed' | 'cancelled';
export type SampleView = 'sales' | 'engineering' | 'mine';
export type SampleSignature = 'production' | 'inspection' | 'review';
export type SampleAction = 'editShipment' | 'editRegistration' | 'scrap' | 'cancel' | 'assign' | 'editRequest' | 'editTechnical' | 'setSchedule' | 'start' | 'finishProduction'
  | 'approve' | 'returnReview' | 'reassignReview' | 'reassign' | 'delegateProduction' | 'ship' | 'correctShipment' | 'followUp' | 'complete';
export type SampleAssignment = 'intake' | 'maker' | 'sales';
export interface SampleProduct { id: string; name: string; model: string; number: string; catalogModel?: string; category?: string; categoryKeys?: string[] }
export interface SampleRecipient { name?: string; phone?: string; address?: string; email?: string }
export interface SampleLot {
  index?: number; model: string; requestedTorque?: string; quantity: number; produced: number; scrapped: number; round: number;
}

export interface SampleItem {
  /** 复寄时对应已寄出原单的行号，从 1 开始。 */
  sourceLine?: string;
  categoryKey?: string; categoryName?: string; parameters?: Record<string, string>; parameterLabels?: Record<string, string>;
  model: string;
  productId?: string;
  productName?: string;
  productNumber?: string;
  requestedTorque?: string;
  torqueSource?: string;
  spec?: string;
  quantity?: number;
  actualModel?: string;
  partNo?: string;
  actualTorque?: string;
  oilType?: string;
  oilAmount?: string;
  material?: string;
  weldDelay?: string;
  weldTime?: string;
  pressure?: string;
  weldHeight?: string;
  inspection?: 'pass' | 'fail';
  inspectionNote?: string;
}
export interface SampleRequest {
  customer?: string;
  project?: string;
  reason?: string;
  sampleOn?: string;
  dueOn?: string;
  salesId?: string;
  sourceId?: string;
  unassignedTorque?: string;
  recipient: SampleRecipient;
  items: SampleItem[];
}
export interface SampleDraftInput {
  request: SampleRequest;
  sourceNumber?: string;
  text?: string;
}
export interface SampleDraft extends SampleDraftInput {
  id: string;
}
export interface SampleShipmentRegistration {
  items: SampleItem[];
  shippedOn: string;
  note?: string;
  customer?: string;
  recipient?: SampleRecipient;
  salesId?: string;
  carrier?: string;
  trackingNo?: string;
}
export interface SampleFollowUp {
  followedOn?: string;
  nextFollowUpOn?: string;
  result?: string;
  feedback?: string;
  remark?: string;
}
export interface SampleFollowUpRecord extends SampleFollowUp {
  actorName: string;
  at: string;
  version: number;
}
export interface SampleBusiness extends SampleFollowUp {
  carrier?: string;
  trackingNo?: string;
  closureResult?: typeof SAMPLE_CLOSURE_RESULTS[number];
  closureNote?: string;
}
export interface SampleAttachment { id: string; name: string; mime: string; size: number; round: number }
export interface SampleHistory {
  action: SampleAction | 'create' | 'engineeringRegister' | 'inspect';
  actorId: string;
  actorName: string;
  at: string;
  version: number;
  round: number;
  signature?: SampleSignature;
  note?: string;
  followUp?: SampleFollowUp;
  fields?: string[];
  changes?: { before: Record<string, unknown>; after: Record<string, unknown> };
}
export interface SamplePerson { id: string; name: string }
export interface SampleConfig { intakeId: string; reviewerId: string; backupIds: string[] }
export type SampleSettingsInput = SampleConfig;
export interface SampleSettings {
  config: SampleConfig | null;
  intakeCandidates: SamplePerson[];
  primaryReviewer: SamplePerson | null;
  reviewerCandidates: SamplePerson[];
}
export interface SampleOptions {
  sales: SamplePerson[];
  engineers: SamplePerson[];
}
export interface SampleListItemSummary {
  actualTorque?: string;
  model?: string;
  requestedTorque?: string;
  spec?: string;
  quantity?: number | string;
}
export interface SampleListRow {
  carrier?: string;
  trackingNo?: string;
  contact?: Pick<SampleRecipient, 'name' | 'address' | 'phone'>;
  id: string;
  myTask?: boolean;
  actions?: SampleAction[];
  engineeringRegistration?: boolean;
  historical?: boolean;
  number: string;
  customer?: string;
  project?: string;
  models: string[];
  itemSummaries: SampleListItemSummary[];
  status: SampleStatus;
  createdAt: string;
  dueOn?: string;
  shippedOn?: string;
  owner?: string;
  overdue: boolean;
}
export interface SampleDetail extends Omit<SampleListRow, 'models' | 'itemSummaries'>, SampleRequest {
  registrationNote?: string;
  registrationTrackingNo?: string;
  lots?: SampleLot[];
  version: number;
  round: number;
  creatorId: string;
  intakeId?: string;
  makerId?: string;
  inspectorId?: string;
  reviewerId?: string;
  business?: SampleBusiness;
  followUps?: SampleFollowUpRecord[];
  attachments: SampleAttachment[];
  history: SampleHistory[];
  actions: SampleAction[];
  people: SamplePerson[];
  reviewCandidates: SamplePerson[];
  reassignTargets?: SampleAssignment[];
}
