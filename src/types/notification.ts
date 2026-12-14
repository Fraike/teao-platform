export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  description: string;
  time: string;
  link: string;
  toast?: 0 | 1;
}
