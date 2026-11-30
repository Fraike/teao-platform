import { existsSync, statfsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GiB = 1024 ** 3;
export const minimumFreeBytes = GiB / 2;

export interface AutomationDeviceConfig {
  id: string;
  serial: string;
  label: string;
  password: string;
}

function additionalDevices(env: NodeJS.ProcessEnv): AutomationDeviceConfig[] {
  if (!env.YUNPLC_ADDITIONAL_DEVICES) return [];
  let inputs: unknown;
  try {
    inputs = JSON.parse(env.YUNPLC_ADDITIONAL_DEVICES);
  } catch {
    console.warn('[automation-data] 其他设备配置格式无效');
    return [];
  }
  if (!Array.isArray(inputs)) return [];
  const devices: AutomationDeviceConfig[] = [];
  for (const input of inputs as unknown[]) {
    if (!input || typeof input !== 'object') continue;
    const { serial, label, passwordEnv } = input as Record<string, unknown>;
    if (typeof serial !== 'string' || !/^\d{11}$/.test(serial)
      || typeof label !== 'string' || !label.trim()
      || typeof passwordEnv !== 'string' || !/^YUNPLC_[A-Z0-9_]+_PASSWORD$/.test(passwordEnv)) continue;
    devices.push({ id: serial, serial, label: label.trim(), password: env[passwordEnv] || '' });
  }
  return devices;
}

export function automationConfig(env = process.env) {
  const configuredSerial = env.YUNPLC_DEVICE_SERIAL?.trim() || '';
  const serial = /^\d{11}$/.test(configuredSerial) ? configuredSerial : '';
  const password = env.YUNPLC_DEVICE_PASSWORD || '';
  const primary = { id: serial || '013', serial, label: '自动化013测试机', password: serial ? password : '' };
  const devices: AutomationDeviceConfig[] = serial ? [primary] : [];
  for (const device of additionalDevices(env)) {
    if (!devices.some(item => item.id === device.id)) devices.push(device);
  }
  if (!devices.length) devices.push(primary);

  const directory = env.AUTOMATION_DATA_DIR || (env.NODE_ENV === 'production'
    ? '/var/lib/teao-platform/automation'
    : env.DATA_DIR || fileURLToPath(new URL('../../data', import.meta.url)));
  const workerAllowed = env.AUTOMATION_WORKER_ENABLED === 'true'
    || (env.NODE_ENV === 'development' && env.AUTOMATION_WORKER_ENABLED !== 'false');
  const enabled = workerAllowed && devices.some(device => device.password);
  return { devices, directory, filename: path.join(directory, 'automation-data.db'), enabled };
}

function fileBytes(filename: string) {
  try {
    return statSync(filename).size;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw error;
  }
}

export function automationStorage(filename: string) {
  let directory = path.dirname(path.resolve(filename));
  while (!existsSync(directory)) directory = path.dirname(directory);
  const filesystem = statfsSync(directory);
  const freeBytes = filesystem.bavail * filesystem.bsize;
  const databaseBytes = fileBytes(filename);
  const walBytes = fileBytes(filename + '-wal');
  return {
    freeBytes, databaseBytes, walBytes,
    diskWarning: freeBytes < 8 * GiB,
    budgetWarning: databaseBytes + walBytes >= 2 * GiB,
    databaseExists: existsSync(filename),
  };
}
