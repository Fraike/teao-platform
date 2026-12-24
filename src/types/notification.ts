export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  description: string;
  time: string;
  link: string;
  groupSize?: number;
  overdue?: boolean;
  alertSequence?: number;
  toast?: 0 | 1;
}

export type WecomAcknowledgement = { id: string } | { title: string; through: number };

export interface DeliveryDetail {
  subject: string;
  stage: string;
  customer?: string;
  recipient: string;
  reason: string;
  note?: string;
  canRetry: boolean;
  link?: string;
}
