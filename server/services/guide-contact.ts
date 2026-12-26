import { listEmployees } from './employees.js';

export function guideContact(name: string) {
  if (!name) return undefined;
  const department = '工程部';
  const matches = listEmployees('active').filter((employee: { name?: string; department?: string }) =>
    employee.name?.trim() === name && employee.department?.trim() === department);
  if (matches.length !== 1) return undefined;
  const phone = String(matches[0].phone ?? '').trim();
  return { name, department, phone: /^1[3-9]\d{9}$/.test(phone) ? phone : undefined };
}
