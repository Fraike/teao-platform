import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { AutomationTrend, AutomationTrendQuery } from '../../src/types/automationData.ts';

const entry = fileURLToPath(new URL('./automation-trend-worker.ts', import.meta.url));
let tail = Promise.resolve();
let pending = 0;

function run(filename: string, device: string, query: AutomationTrendQuery, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<AutomationTrend>((resolve, reject) => {
    const child = fork(entry, [], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    let result: AutomationTrend | undefined;
    const stop = () => { child.kill(); };
    const timeout = setTimeout(stop, 15000);
    signal.addEventListener('abort', stop, { once: true });
    child.once('message', value => { result = value as AutomationTrend; });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
      if (code === 0 && result && !signal.aborted) resolve(result);
      else reject(new Error('趋势查询未完成'));
    });
    child.send({ filename, device, query }, error => { if (error) stop(); });
  });
}

export function enqueueAutomationTrend(filename: string, device: string, query: AutomationTrendQuery, signal: AbortSignal) {
  if (pending >= 5) return null;
  pending++;
  const job = tail.then(() => run(filename, device, query, signal)).finally(() => { pending--; });
  tail = job.then(() => {}, () => {});
  return job;
}
