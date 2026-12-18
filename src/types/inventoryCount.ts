export type InventoryCountState = 'counting' | 'analysis' | 'completed';
export interface InventoryWarehouse { id: string; name: string }
export interface InventoryCountConfig { finishedWarehouseId: string; semiWarehouseId: string; enabled: boolean; assigneeId?: string }
export interface InventoryCountItem {
  id: string;
  materialId: string;
  code: string;
  name: string;
  specification?: string;
  group: 'finished' | 'semi';
  warehouse: InventoryWarehouse;
  unit: string;
  locations: string[];
  counted?: number;
  countedAt?: string;
  book?: number;
  difference?: number;
  tolerance?: number;
  reason?: string;
  resolution?: string;
}
export interface InventoryCountSummary {
  month: string;
  dueOn: string;
  createdAt: string;
  assigneeName: string;
  state: InventoryCountState;
  matched: number;
  tolerated?: number;
  surplus: number;
  shortage: number;
}
export interface InventoryCountTask extends InventoryCountSummary {
  version: number;
  assigneeId: string;
  assignmentRevision?: number;
  items: InventoryCountItem[];
  bookAt?: string;
  submittedAt?: string;
  history: { at: string; actorId?: string; actor: string; action: string }[];
}
export interface InventoryCountPerson { id: string; name: string; bound: boolean }
export interface InventoryCountSettings {
  config: InventoryCountConfig | null;
  assignee: { id?: string; name: string; eligible: boolean; bound: boolean };
  candidates: InventoryCountPerson[];
  attempt?: { at: string; error: string };
}
