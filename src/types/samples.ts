export type SampleStatus = 'pending_intake' | 'pending_production' | 'in_production' | 'pending_inspection'
  | 'pending_review' | 'pending_shipment' | 'shipped' | 'completed';
export type SampleView = 'sales' | 'engineering' | 'mine';
export type SampleSignature = 'production' | 'inspection' | 'review';
export type SampleAction = 'assign' | 'editRequest' | 'editTechnical' | 'setSchedule' | 'start' | 'finishProduction'
  | 'inspect' | 'approve' | 'returnReview' | 'reassignReview' | 'reassign' | 'ship' | 'followUp' | 'complete';
export type SampleAssignment = 'intake' | 'maker' | 'inspector' | 'sales';
export interface SampleProduct { id: string; name: string; model: string; number: string; catalogModel?: string; category?: string }
export interface SampleRecipient { name?: string; phone?: string; address?: string; email?: string }
export interface SampleItem {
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
  trackingNo?: string;
}
export interface SampleBusiness {
  trackingNo?: string;
  followedOn?: string;
  nextFollowUpOn?: string;
  result?: string;
  feedback?: string;
  remark?: string;
}
export interface SampleAttachment { id: string; name: string; mime: string; size: number; round: number }
export interface SampleHistory {
  action: SampleAction | 'create' | 'engineeringRegister';
  actorId: string;
  actorName: string;
  at: string;
  version: number;
  round: number;
  signature?: SampleSignature;
  note?: string;
  fields?: string[];
  changes?: { before: Record<string, unknown>; after: Record<string, unknown> };
}
export interface SamplePerson { id: string; name: string }
export interface SampleConfig { intakeId: string; reviewerId: string; backupIds: string[] }
export type SampleSettingsInput = Pick<SampleConfig, 'intakeId' | 'backupIds'>;
export interface SampleSettings {
  config: SampleConfig | null;
  intakeCandidates: SamplePerson[];
  primaryReviewer: SamplePerson | null;
  backupCandidates: SamplePerson[];
}
export interface SampleOptions {
  sales: SamplePerson[];
  engineers: SamplePerson[];
}
export interface SampleListRow {
  id: string;
  engineeringRegistration?: boolean;
  historical?: boolean;
  number: string;
  customer?: string;
  project?: string;
  models: string[];
  status: SampleStatus;
  createdAt: string;
  dueOn?: string;
  shippedOn?: string;
  owner?: string;
  overdue: boolean;
}
export interface SampleDetail extends Omit<SampleListRow, 'models'>, SampleRequest {
  version: number;
  round: number;
  creatorId: string;
  intakeId?: string;
  makerId?: string;
  inspectorId?: string;
  reviewerId?: string;
  business?: SampleBusiness;
  attachments: SampleAttachment[];
  history: SampleHistory[];
  actions: SampleAction[];
  people: SamplePerson[];
  reviewCandidates: SamplePerson[];
  reassignTargets?: SampleAssignment[];
}
