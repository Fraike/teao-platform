import {hasAccess} from '../shared/access.ts';
import { formatShanghaiDate } from '../config.js';
import { engineeringChanges } from '../routes/engineering-changes.ts';
import { canAccessEngineeringChanges } from '../shared/engineering-change-content.ts';
import { listEmployees } from './employees.js';
import { getDashboardQuotationCounts } from './quotation-store.js';
import { getRecentAssemblySummary, getRecentInjectionSummary } from './report.js';
import { getDashboardStandardCounts } from './standard-query.js';
import type { Employee } from '../../src/types/employee.ts';
import type { User } from '../../src/types/auth.ts';
import type { DashboardSummary } from '../../src/types/dashboard.ts';

type Viewer = Pick<User, 'id' | 'username' | 'role' | 'permissions'>;

function readCard<T>(name: string, read: () => T): T | 'unavailable' {
  try {
    return read();
  } catch (error) {
    console.error(`[dashboard] ${name} summary failed`, error instanceof Error ? error.name : 'Error');
    return 'unavailable';
  }
}

function employeeCounts(from: string, to: string) {
  const employees: Pick<Employee, 'status' | 'entryDate' | 'resignDate'>[] = listEmployees(undefined, { strict: true });
  const thisMonth = (date?: string) => Boolean(date && date >= from && date <= to);
  return {
    active: employees.filter(employee => employee.status === 'active').length,
    joined: employees.filter(employee => thisMonth(employee.entryDate)).length,
    resigned: employees.filter(employee => thisMonth(employee.resignDate)).length,
  };
}

export function getDashboardSummary(user: Viewer, now = new Date()): DashboardSummary {
  const to = formatShanghaiDate(now);
  const from = to.slice(0, 8) + '01';
  const nextDay = new Date(Date.parse(`${to}T00:00:00+08:00`) + 86_400_000).toISOString();
  const bounds = { start: new Date(`${from}T00:00:00+08:00`).toISOString(), end: nextDay };
  const admin = user.role === 'admin';
  const can = (permission: string) => hasAccess(user,permission);

  const cards: DashboardSummary['cards'] = {
    ...(can('standards') ? {standards: readCard('standards', () => getDashboardStandardCounts(bounds))} : {}),
  };
  if (canAccessEngineeringChanges(user)) {
    cards.engineeringChanges = readCard('engineering changes', () => engineeringChanges().dashboardSummary(user));
  }
  if (can('employee_view')) cards.hr = readCard('hr', () => employeeCounts(from, to));
  if (can('assembly')) {
    cards.assembly = readCard('assembly', () => getRecentAssemblySummary(to));
  }
  if (can('injection')) {
    cards.injection = readCard('injection', () => getRecentInjectionSummary(to));
  }
  if (can('quotes')) {
    cards.quotations = readCard('quotations', () => getDashboardQuotationCounts(bounds, admin ? null : user.username));
  }
  return { period: { from, to }, cards };
}
