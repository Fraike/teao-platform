import { splitWinterPeriod, type WinterPeriod } from "../../server/shared/standard-torque.ts";
import type { StandardFields } from "../types/standard";

export { splitWinterPeriod, type WinterPeriod };
export const defaultWinterPeriod: WinterPeriod = ["11-01", "03-15"];

export function monthDay(date: string) {
  const [month, day] = date.split("-");
  return Number(month) + "月" + Number(day) + "日";
}

export function standardWinterPeriod(fields: StandardFields) {
  return splitWinterPeriod(fields.winter_test_standard).dates ?? splitWinterPeriod(fields.winter_spring).dates;
}

// Preserve the existing text format for exports, printing and older clients.
export function applyWinterPeriod(fields: StandardFields, dates: WinterPeriod | undefined, original: StandardFields) {
  if (!dates?.[0] || !dates[1]) return;
  const key = fields.winter_test_standard?.trim() ? "winter_test_standard" : "winter_spring";
  if (!fields[key]?.trim()) return;
  const current = splitWinterPeriod(fields[key]);
  if (current.error) return;
  const prior = splitWinterPeriod(original[key]);
  const suffix = prior.dates?.join() === dates.join() ? prior.suffix : undefined;
  fields[key] = current.text.trimEnd() + (suffix ?? "（时效" + dates.map(monthDay).join("-") + "）");
}

export function isWinterDate([start, end]: WinterPeriod, now = Date.now()) {
  const today = new Date(now + 8 * 3600000).toISOString().slice(5, 10);
  return start <= end ? today >= start && today <= end : today >= start || today <= end;
}
