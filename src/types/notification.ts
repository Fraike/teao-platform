export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  description: string;
  time: string;
  link: string;
  groupSize?: number;
  overdue?: boolean;
  toast?: 0 | 1;
}
