export const INVENTORY_COUNT_API = '/api/inventory-counts';
export const inventoryCountState = { counting: '待盘点', analysis: '待分析', completed: '已完成' } as const;
export const inventoryCountError = (value: unknown) => value instanceof Error ? value.message : '操作失败，请重试';
export const inventoryCountTime = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
