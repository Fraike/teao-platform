import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, statfsSync } from 'node:fs';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { automationStorage, minimumFreeBytes } from './automation-runtime.ts';

const exec = promisify(execFile);

async function upload(file: string, destination: string) {
  await exec('aws', ['s3', 'cp', file, destination, '--only-show-errors', '--no-progress'], {
    timeout: 30 * 60000, maxBuffer: 64 * 1024,
  });
}

export async function backupAutomationDatabase(
  filename: string, target: string, uploadFile = upload, now = new Date(),
) {
  if (!/^s3:\/\/[a-z0-9][a-z0-9.-]+(?:\/[A-Za-z0-9._/-]*)?$/.test(target)) {
    throw new Error('异地备份目标格式无效');
  }
  const { databaseBytes, walBytes, freeBytes } = automationStorage(filename);
  const tempFilesystem = statfsSync(tmpdir());
  const required = minimumFreeBytes + (databaseBytes + walBytes) * 2;
  if (freeBytes < minimumFreeBytes || tempFilesystem.bavail * tempFilesystem.bsize < required) {
    throw new Error('备份临时空间不足');
  }

  const directory = await mkdtemp(path.join(tmpdir(), 'teao-automation-backup-'));
  try {
    const snapshot = path.join(directory, 'automation-data.db');
    const database = new Database(filename, { readonly: true, fileMustExist: true });
    try {
      await database.backup(snapshot);
    } finally {
      database.close();
    }

    const hash = createHash('sha256');
    for await (const chunk of createReadStream(snapshot)) hash.update(chunk);
    const manifest = path.join(directory, 'manifest.json');
    const createdAt = now.toISOString();
    const bytes = (await stat(snapshot)).size;
    await writeFile(manifest, JSON.stringify({ createdAt, bytes, sha256: hash.digest('hex') }), { mode: 0o600 });
    const prefix = target.replace(/\/+$/, '') + '/' + createdAt.replaceAll(':', '-');
    await uploadFile(snapshot, prefix + '/automation-data.db');
    await uploadFile(manifest, prefix + '/manifest.json');
    return { createdAt, bytes };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
