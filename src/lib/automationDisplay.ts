import type { AutomationMachineState } from '../types/automationData';

export const automationStates: Record<AutomationMachineState, { label: string; color: string }> = {
  testing: { label: '测试中', color: 'green' },
  standby: { label: '待机', color: 'blue' },
  running: { label: '运行中', color: 'green' },
  stopped: { label: '停机', color: 'default' },
  emergency: { label: '急停', color: 'red' },
  stale: { label: '状态已过期', color: 'orange' },
  unknown: { label: '状态未知', color: 'default' },
};

export const automationTimeLabel = (time: string) =>
  time.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1-$2-$3 $4:$5:$6');

const shanghaiDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function trendTimeLabel(time: number) {
  return shanghaiDateTime.format(new Date(time));
}
