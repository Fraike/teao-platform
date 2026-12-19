export const randomTorque = '随机扭矩';

export function isRandomTorque(value?: string) {
  return /^(?:选品阶段)?(?:需求)?(?:扭[矩力][:：]?随机|随机扭[矩力]|随机)(?:k?gf[·.]cm)?$/i.test((value ?? '').replace(/\s/g, ''));
}

export function demandTorque(value?: string) {
  return isRandomTorque(value) ? randomTorque : value;
}

export function validMeasurement(value?: string) {
  return /^\d+(?:\.\d+)? (?:kgf|gf)·cm$/.test(value?.trim() ?? '');
}
