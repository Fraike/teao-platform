import { readAutomationTrend } from './automation-trend.ts';
import type { AutomationTrendQuery } from '../../src/types/automationData.ts';

process.once('message', ({ filename, device, query }: { filename: string; device: string; query: AutomationTrendQuery }) => {
  try {
    process.send?.(readAutomationTrend(filename, device, query), () => process.disconnect?.());
  } catch {
    process.exitCode = 1;
    process.disconnect?.();
  }
});
