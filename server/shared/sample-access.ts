export const SAMPLE_PATH = '/samples';
export const sampleLink = (id: string) => SAMPLE_PATH + '?sampleId=' + encodeURIComponent(id);
export const SAMPLE_ACCESS = 'samples_access';
export const SAMPLE_SALES = 'samples_sales';
export const SAMPLE_ENGINEERING = 'samples_engineering';
export const SAMPLE_PERMISSIONS = [SAMPLE_ACCESS, SAMPLE_SALES, SAMPLE_ENGINEERING];
export const SAMPLE_PRIMARY_REVIEWER_NAME = '邓世艺';
export const SAMPLE_DEFAULT_SALES_NAME = '罗文雪';
export const SAMPLE_PHONE_PATTERN = /^\+?[\d ()-]+$/;
export const SAMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validSamplePhone(value: string) {
  const digits = value.replace(/\D/g, '');
  return SAMPLE_PHONE_PATTERN.test(value) && digits.length >= 6 && digits.length <= 15;
}
export function nextSampleDate(value: string) {
  const date = new Date(value + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : undefined;
}
export const SAMPLE_REASON_OPTIONS = ['客户送样', '新项目验证', '测试／试装', '规格调整／改样', '补寄／复样', '其他'] as const;
export const SAMPLE_CLOSURE_RESULTS = ['客户确认采用', '客户不采用', '另行改样或复寄', '停止跟进', '其他'] as const;
export const SAMPLE_STATUS = {
  pending_intake: '待接单', pending_production: '待制作', in_production: '制作中',
  pending_inspection: '待检验', pending_review: '待审核', pending_shipment: '待出货',
  shipped: '已出货', completed: '已完成', cancelled: '已取消',
} as const;
export const SAMPLE_STAGE_LABELS = { making: '待制作', confirming: '待审核', sending: '待寄出', sent: '已寄出', cancelled: '已取消' } as const;
export const SAMPLE_STAGES = {
  pending_intake: 'making', pending_production: 'making', in_production: 'making',
  pending_inspection: 'confirming', pending_review: 'confirming', pending_shipment: 'sending',
  shipped: 'sent', completed: 'sent', cancelled: 'cancelled',
} as const;
export function sampleStatusLabel(status: keyof typeof SAMPLE_STAGES, engineeringRegistration?: boolean) {
  return status === 'completed' && !engineeringRegistration ? '已结案' : SAMPLE_STAGE_LABELS[SAMPLE_STAGES[status]];
}
export const DEFAULT_SAMPLE_CARRIER = '顺丰速运';
export const SAMPLE_CARRIERS = [DEFAULT_SAMPLE_CARRIER, '跨越速运', '京东快递', '中通快递', '圆通速递', '申通快递', '韵达快递', '极兔速递', '德邦快递', '邮政 EMS'];
export const normalizeSampleTrackingNo = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
export const SAMPLE_TRACKING_PATTERN = /^(?:SF\d{13}|\d{12})$/;
export const SAMPLE_ACTION = {
  cancel: '取消样品单', scrap: '登记报废', create: '发起需求', engineeringRegister: '工程寄样登记', editRegistration: '编辑寄样', assign: '接单／分派', editRequest: '修改需求', editTechnical: '更新制作要求',
  setSchedule: '更新预计送样日期', start: '确认开工', finishProduction: '制作完成并签字',
  inspect: '检验并签字', approve: '审核并签字', returnReview: '审核退回',
  reassignReview: '改派审核人', reassign: '改派处理人', delegateProduction: '改派制作人', ship: '登记寄出', correctShipment: '更正寄出信息', editShipment: '修改寄样信息',
  followUp: '记录跟进', complete: '确认结案',
} as const;
export const hasSampleAccess = (user: { role?: string; permissions?: string[] }) =>
  user.role === 'admin' || user.permissions?.includes(SAMPLE_ACCESS) === true;
