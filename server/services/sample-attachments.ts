import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { fail } from './engineering-change-rules.ts';
import { evidenceMaxBytes, readEvidenceUpload } from './evidence-file.ts';
import type { SampleAttachment } from '../../src/types/samples.ts';

export function createSampleAttachments(db: Database.Database) {
  db.exec('CREATE TABLE IF NOT EXISTS sample_attachments (id TEXT PRIMARY KEY, sample_id TEXT NOT NULL, bytes BLOB NOT NULL)');
  const insert = db.prepare('INSERT INTO sample_attachments (id, sample_id, bytes) VALUES (?, ?, ?)');
  const read = db.prepare('SELECT bytes FROM sample_attachments WHERE sample_id=? AND id=?');
  return {
    add(sampleId: string, round: number, input: unknown): SampleAttachment[] {
      const files = input ?? [];
      if (!Array.isArray(files) || files.length > 6) fail(400, '制作附件最多 6 份');
      let total = 0;
      return files.map(item => {
        const { name, mime, bytes } = readEvidenceUpload(item, evidenceMaxBytes - total);
        total += bytes.length;
        const id = randomUUID();
        insert.run(id, sampleId, bytes);
        return { id, name, mime, size: bytes.length, round };
      });
    },
    get(sampleId: string, id: string) {
      const result = read.get(sampleId, id) as { bytes: Buffer } | undefined;
      if (!result) fail(404, '附件不存在');
      return result.bytes;
    },
  };
}
