import type { StandardListItem } from '../types/standard';
import type { StandardPageFilters } from '../types/standardPageSession';
import { columnUnit, compactStandardTorque } from '../../server/shared/standard-torque.ts';
import { monthDay, standardWinterPeriod } from './standardWinterPeriod';

export function commonStandardFilters(filters: StandardPageFilters): StandardPageFilters {
  const { search, serialNo, customer, model, customerPartNo, vehicleModel, typeStatus, updatedAt } = filters;
  return { search, serialNo, customer, model, customerPartNo, vehicleModel, typeStatus: typeStatus ?? '', updatedAt: updatedAt ?? '' };
}

const normalize = (value: string) => value.toLowerCase().replace(/\s/g, '').replace(/[–—~～]/g, '-');

function fieldText(row: StandardListItem, key: string) {
  const fields = row.fields;
  const raw = fields[key] || '';
  if (key === 'part_type' && !raw && (fields.lid_standard || fields.seat_standard)) return '旧版盖＋座';
  const torque = key === 'test_standard' || key === 'torque_standard';
  const unit = columnUnit(row.categoryKey);
  const values = [raw];
  if (torque) values.push(compactStandardTorque(raw, unit));
  const winter = key === 'test_standard' ? fields.winter_test_standard
    : key === 'spring' && row.categoryKey === 'air_pull_cord' ? fields.winter_spring : '';
  if (winter) {
    values.push('冬季', winter);
    if (torque) values.push(compactStandardTorque(winter, unit));
    values.push(standardWinterPeriod(fields)?.map(monthDay).join('-') ?? '');
  }
  return values.map(normalize).join('\n');
}

export function specificationFilter(filters: StandardPageFilters) {
  const terms = Object.entries(filters).filter(([key, value]) => key.startsWith('spec.') && value.trim())
    .map(([key, value]) => ({ key: key.slice(5), value: normalize(value) }));
  return (row: StandardListItem) => terms.every(term => fieldText(row, term.key).includes(term.value));
}
