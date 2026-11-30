import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { automationConfig } from './automation-runtime.ts';

export function startAutomationWorker() {
  if (!automationConfig().enabled) return;
  const entry = fileURLToPath(new URL('./automation-worker.ts', import.meta.url));
  function start() {
    const worker = fork(entry, [], { execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    worker.once('error', () => console.error('[automation-data] 采集进程启动失败'));
    worker.once('close', () => {
      console.warn('[automation-data] 采集进程退出，60 秒后重试');
      setTimeout(start, 60000).unref();
    });
  }
  start();
}
