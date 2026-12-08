export const INVENTORY_COUNT_TOLERANCE_BANDS = [
  { upTo: 10, tolerance: 0 },
  { upTo: 20, tolerance: 1 },
  { upTo: 100, tolerance: 5 },
  { upTo: 500, tolerance: 20 },
  { upTo: 1000, tolerance: 50 },
] as const;
export const INVENTORY_COUNT_TOLERANCE_PERCENT = 5;

export function inventoryCountTolerance(book: number) {
  const band = INVENTORY_COUNT_TOLERANCE_BANDS.find(({ upTo }) => book <= upTo);
  return band?.tolerance ?? Math.floor(book * INVENTORY_COUNT_TOLERANCE_PERCENT / 100);
}

export function inventoryCountNeedsAnalysis({ difference, tolerance }: { difference?: number; tolerance?: number }) {
  return difference !== undefined && Math.abs(difference) > (tolerance ?? 0);
}
