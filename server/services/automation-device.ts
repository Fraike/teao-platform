import type { AutomationDeviceSnapshot, AutomationMachineState } from '../../src/types/automationData.ts';
import { shanghaiTimestamp } from './yunplc.ts';

export function machineState(snapshot: AutomationDeviceSnapshot | null, enabled: boolean, now = new Date()): AutomationMachineState {
  if (!snapshot) return 'unknown';
  if (!enabled || snapshot.time < shanghaiTimestamp(new Date(now.getTime() - 10 * 60000))) return 'stale';
  if (snapshot.emergency === true) return 'emergency';
  if (snapshot.started === true) return 'running';
  if (snapshot.testing === true && snapshot.standby === true) return 'unknown';
  if (snapshot.testing === true) return 'testing';
  if (snapshot.standby === true) return 'standby';
  if (snapshot.started === false && snapshot.emergency === false && snapshot.testing === false && snapshot.standby === false) return 'stopped';
  return 'unknown';
}
