export interface StockDetail {
  warehouse: string;
  batch: string;
  location: string;
  quantity: number;
}

export interface StockItem {
  id: string;
  code: string;
  name: string;
  specification: string;
  group: 'finished' | 'semi';
  category: string;
  unit: string;
  quantity: number;
  details: StockDetail[];
}

export interface InventoryResult {
  at: string;
  rows: StockItem[];
  warning?: string;
}

export interface StockFilters {
  search: string;
  group: StockItem['group'] | 'all';
  category?: string;
  warehouse?: string;
  balance?: 'zero' | 'stock';
}
