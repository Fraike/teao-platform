import type { ReactNode } from "react";

export type StandardStatus = "draft" | "pending_review" | "published" | "archived" | "obsolete" | "deleted";
export type StandardType = "formal" | "temporary" | "new_pending";

export interface StandardCategoryField {
  variant?: "paired" | "component";
  group?: string;
  key: string;
  label: string;
}

export interface StandardCategory {
  key: string;
  name: string;
  fields: StandardCategoryField[];
}

export interface StandardCategoryTabsProps {
  categories: StandardCategory[];
  activeKey: string;
  onChange: (key: string) => void;
  pendingCounts?: Record<string, number>;
  extra?: ReactNode;
}

export interface StandardPendingReviewItem {
  taskId: string;
  kind: "standard" | "retirement";
  id: string;
  serialNo: string;
  categoryKey: string;
  categoryName: string;
  customer: string;
  model: string;
  reviewerId: string;
  reviewerName: string;
  submittedAt: string;
}

export interface StandardPendingReviewCategory {
  categoryKey: string;
  categoryName: string;
  total: number;
  standardCount: number;
  retirementCount: number;
}

export interface StandardPendingReviewPage {
  ok: boolean;
  data: StandardPendingReviewItem[];
  total: number;
  overallTotal: number;
  categories: StandardPendingReviewCategory[];
  page: number;
  pageSize: number;
  version: string;
}

export interface StandardPendingOverviewProps {
  data?: StandardPendingReviewPage;
  loading: boolean;
  error: string;
  admin: boolean;
  onRetry: () => void;
  onOpen: (item: StandardPendingReviewItem) => void;
  onViewAll: (category?: string) => void;
}

export interface StandardPendingReviewDrawerProps {
  open: boolean;
  category: string;
  scope: string;
  version: string;
  admin: boolean;
  onClose: () => void;
  onOpen: (item: StandardPendingReviewItem) => void;
}

export interface StandardFields {
  [key: string]: string;
}

export interface StandardVersion {
  assignedReviewerId: string;
  assignedReviewerName: string;
  id: string;
  revision: number;
  createdById: string;
  updatedById: string;
  submittedById: string;
  submittedBy: string;
  submittedAt: string;
  reviewedById: string;
  versionNo: number;
  serialNo: string;
  customer: string;
  model: string;
  customerPartNo: string;
  vehicleModel: string;
  categoryKey: string;
  categoryName: string;
  standardType: StandardType;
  fields: StandardFields;
  status: StandardStatus;
  reviewComment: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  reviewedBy: string;
  reviewedAt: string;
  publishedAt: string;
}

export interface StandardListItem {
  retirementRequest?: StandardRetirementRequest | null;
  createdById: string;
  publishedAt?: string;
  reviewedAt?: string;
  hasPreviousPublication?: boolean;
  assignedReviewerId?: string;
  submittedById?: string;
  id: string;
  versionId: string;
  revision: number;
  serialNo: string;
  categoryKey: string;
  categoryName: string;
  standardType: StandardType;
  status: StandardStatus;
  versionNo: number;
  customer: string;
  model: string;
  customerPartNo: string;
  vehicleModel: string;
  fields: StandardFields;
  hasPending: boolean;
  updatedAt: string;
  updatedBy: string;
  reviewComment: string;
}

export type StandardRetireTarget = Pick<StandardListItem, "id" | "serialNo" | "versionNo" | "versionId" | "revision">;
export type StandardPendingActionTarget = StandardRetireTarget & { versionId: string; revision: number; action: "reject" | "delete" };
export type StandardDraftAction = "withdraw" | "discard-draft";
export type StandardDraftActionTarget = Pick<StandardListItem, "id" | "serialNo" | "versionId" | "revision">;
export interface StandardDraftActionResponse { ok: boolean; data: StandardDetail | null; }

export interface StandardRetirementRequest {
  id: string; versionId: string; versionRevision: number; applicantId: string; applicantName: string;
  reviewerId: string; reviewerName: string; reason: string; revision: number;
  status: "pending" | "approved" | "rejected" | "invalidated";
  createdAt?: string; reviewedAt?: string; reviewedBy?: string; reviewComment?: string;
}

export type StandardPublicationNotice = "new" | "changed" | null;

export interface StandardReminderResponse {
  ok: boolean;
  status: "disabled" | "sent" | "not_configured" | "failed" | "unknown" | "unbound" | "invalid_reviewer" | "cancelled";
  recipientDelivered?: boolean;
  channel?: "app";
  retryAt?: string;
  nextReminderAt?: string;
}

export interface StandardReviewResponse {
  ok: boolean;
  data: StandardDetail;
  notification?: StandardPublicationDelivery;
}

export interface StandardPublicationDelivery {
  id?: string;
  versionId?: string;
  revision?: number;
  updatedAt?: string;
  status: "disabled" | "sent" | "not_configured" | "failed" | "unknown" | "queued" | "sending" | "not_recorded" | "superseded";
  sentParts: number;
  totalParts: number;
  mentionedSubmitter?: boolean;
}

export interface StandardChange {
  id: string;
  versionId: string;
  fieldKey: string;
  fieldLabel: string;
  author: string;
  changedAt: string;
  description: string;
}

export interface StandardSourceComment {
  id: string;
  versionId: string;
  sourceCell: string;
  fieldKey: string;
  fieldLabel: string;
  author: string;
  text: string;
  changedAt: string;
  sourceHash: string;
}

export interface StandardDetail {
  sourceComments?: StandardSourceComment[];
  id: string;
  serialNo: string;
  categoryKey: string;
  categoryName: string;
  standardType: StandardType;
  versions: StandardVersion[];
  changes: StandardChange[];
}

export interface StandardInput {
  serialNo: string;
  customer: string;
  model: string;
  customerPartNo: string;
  vehicleModel: string;
  categoryKey: string;
  standardType: StandardType;
  fields: StandardFields;
}

export interface StandardImportComment {
  fieldKey: string;
  fieldLabel: string;
  author: string;
  text: string;
  cell: string;
  changedAt: string;
}

export interface StandardImportRecord {
  sourceHash?: string;
  sourceSheet?: string;
  sourceRow?: number;
  comments?: StandardImportComment[];
  serialNo: string;
  customer: string;
  model: string;
  customerPartNo: string;
  vehicleModel?: string;
  categoryKey: string;
  standardType: StandardType;
  fields: StandardFields;
}

export interface StandardImportPreview {
  token: string | null;
  skipped: number;
  total: number;
  valid: number;
  errors: { row: number; message: string }[];
}

export const STANDARD_TYPE_LABELS: Record<StandardType, string> = {
  formal: "受控",
  temporary: "临时",
  new_pending: "受控",
};

export const STANDARD_TYPE_COLORS: Record<StandardType, string> = {
  formal: "green",
  temporary: "orange",
  new_pending: "green",
};

export const STANDARD_STATUS_LABELS: Record<StandardStatus, string> = {
  draft: "草稿",
  pending_review: "待审核",
  published: "已发布",
  archived: "已归档",
  deleted: "已删除（归档）",
  obsolete: "已停用",
};

export interface StandardRowSelectionStore {
  subscribe: (listener: () => void) => () => void;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
}

export interface StandardPageResponse {
  canPublish?: boolean;
  canMaintain?: boolean;
  maintenanceEnabled?: boolean;
  overallTotal: number;
  canRetire?: boolean;
  canImport?: boolean;
  canEdit?: boolean;
  canReview?: boolean;
  ok: boolean;
  data: StandardListItem[];
  total: number;
  page: number;
  pageSize: number | null;
  updatedAt: string;
  version: string;
}

export interface StandardHistoryPage<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface StandardDuplicate {
  id: string; revision: number; serialNo: string; customer: string; model: string;
  torque: string; status: string; match: string; exact: boolean;
}
export interface StandardDuplicateWarning { token: string; hits: StandardDuplicate[] }
