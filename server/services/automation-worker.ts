import { mkdirSync } from 'node:fs';
import cron from 'node-cron';
import { createAutomationStore } from './automation-data.ts';
import { backupAutomationDatabase } from './automation-backup.ts';
import { automationConfig, automationStorage, minimumFreeBytes } from './automation-runtime.ts';
import { startAutomationSync } from './automation-sync.ts';

const { devices, directory, filename, enabled } = automationConfig();
if (enabled) {
  const volume = automationStorage(filename);
  if (volume.freeBytes < minimumFreeBytes) {
    console.error('[automation-data] 磁盘空间不足，采集进程等待重启');
    process.exitCode = 1;
  } else {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    startAutomationSync(cron, createAutomationStore(filename), devices.filter(device => device.password), filename);
    const destination = process.env.AUTOMATION_BACKUP_S3_URI?.trim();
    if (destination) {
      cron.schedule('15 3 * * *', async () => {
        const started = performance.now();
        try {
          const result = await backupAutomationDatabase(filename, destination);
          console.info(JSON.stringify({ event: 'automation_backup', success: true, ...result, durationMs: Math.round(performance.now() - started) }));
        } catch {
          console.error(JSON.stringify({ event: 'automation_backup', success: false }));
        }
      }, { timezone: 'Asia/Shanghai', noOverlap: true });
    }
  }
}
process.on('disconnect', () => process.exit());
