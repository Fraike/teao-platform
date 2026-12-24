import { notificationWindow, type NotificationWindow } from './notification-window.ts';
import type Database from 'better-sqlite3';
import { formatShanghaiDate } from '../config.js';
import { sampleLink, SAMPLE_STATUS } from '../shared/sample-access.ts';
import type { Sample, SampleActor } from './sample-workflow.ts';
import { sampleAdmin, sampleEngineer, sampleSales, sampleTask } from './sample-workflow.ts';

interface Task {
  sampleId: string;
  number: string;
  key: keyof typeof SAMPLE_STATUS;
  userId: string;
  generation: string;
  at: string;
  dueOn: string | null;
}
export interface SampleMessage extends Task { id: string; kind: 'new' | 'overdue' }

export const taskAllowed = (key: Task['key'], user?: SampleActor | null) =>
  key === 'pending_shipment' || key === 'shipped' ? sampleSales(user) : sampleEngineer(user) || sampleAdmin(user);
const pendingTitle = (key: Task['key']) =>
  key === 'shipped' ? '样品待跟进' : key === 'pending_production' ? '样品制作待办' : '样品' + SAMPLE_STATUS[key];

export function sampleMessageTitle(message: Pick<SampleMessage, 'key' | 'kind'>) {
  return message.kind === 'overdue' ? pendingTitle(message.key) + '（已逾期）' : pendingTitle(message.key);
}

export function createSampleTasks(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sample_tasks (
      sampleId TEXT PRIMARY KEY, number TEXT NOT NULL, key TEXT NOT NULL, userId TEXT NOT NULL,
      generation TEXT NOT NULL, at TEXT NOT NULL, dueOn TEXT
    );
    CREATE INDEX IF NOT EXISTS sample_tasks_user ON sample_tasks(userId, at);
    CREATE INDEX IF NOT EXISTS sample_tasks_due ON sample_tasks(dueOn);
    CREATE TABLE IF NOT EXISTS sample_messages (
      id TEXT PRIMARY KEY, sampleId TEXT NOT NULL, number TEXT NOT NULL, key TEXT NOT NULL,
      userId TEXT NOT NULL, generation TEXT NOT NULL, at TEXT NOT NULL, dueOn TEXT,
      kind TEXT NOT NULL, status TEXT NOT NULL, attemptedAt TEXT
    );
    CREATE INDEX IF NOT EXISTS sample_messages_queue ON sample_messages(status, at);
    CREATE INDEX IF NOT EXISTS sample_messages_deadline ON sample_messages(sampleId, kind, dueOn);
    CREATE TABLE IF NOT EXISTS sample_review_summaries (
      day TEXT NOT NULL, userId TEXT NOT NULL, status TEXT NOT NULL, attemptedAt TEXT NOT NULL,
      PRIMARY KEY (day, userId)
    );
  `);
  const load = db.prepare('SELECT * FROM sample_tasks WHERE sampleId=?');
  const enqueue = db.prepare(`INSERT OR IGNORE INTO sample_messages
    (id, sampleId, number, key, userId, generation, at, dueOn, kind, status)
    VALUES (@id, @sampleId, @number, @key, @userId, @generation, @at, @dueOn, @kind, 'queued')`);
  const queue = (task: Task, kind: SampleMessage['kind']) => {
    enqueue.run({ ...task, kind, id: JSON.stringify([task.sampleId, task.key, task.userId, task.generation,
      kind, kind === 'overdue' ? task.dueOn : null]) });
  };
  const sync = (sample: Sample, at: string) => {
    const task = sampleTask(sample);
    const previous = load.get(sample.id) as Task | undefined;
    if (!task) {
      db.prepare('DELETE FROM sample_tasks WHERE sampleId=?').run(sample.id);
      return;
    }
    const sameTask = previous?.key === task.key && previous.userId === task.userId &&
      previous.generation.split(':')[0] === String(sample.round);
    const row: Task = {
      sampleId: sample.id, number: sample.number, key: task.key, userId: task.userId,
      generation: sameTask ? previous.generation : sample.round + ':' + sample.version,
      at: sameTask ? previous.at : at, dueOn: task.dueOn ?? null,
    };
    db.prepare('INSERT OR REPLACE INTO sample_tasks VALUES (@sampleId,@number,@key,@userId,@generation,@at,@dueOn)').run(row);
    if (!sameTask) queue(row, 'new');
  };
  const claim = db.transaction((at: string, overdueSlot: boolean) => {
    const row = db.prepare("SELECT * FROM sample_messages WHERE status='queued' AND (kind='new' OR ?=1) ORDER BY rowid LIMIT 1")
      .get(Number(overdueSlot)) as SampleMessage | undefined;
    if (row) db.prepare("UPDATE sample_messages SET status='sending', attemptedAt=? WHERE id=?").run(at, row.id);
    return row;
  }).immediate;

  function pending(actor: SampleActor, now: Date, view?: NotificationWindow) {
    const keys = Object.keys(SAMPLE_STATUS).filter(key => taskAllowed(key as Task['key'], actor));
    const where = "userId=@userId AND key IN (SELECT value FROM json_each(@keys))";
    const args = { userId: actor.id, keys: JSON.stringify(keys) };
    const { total } = db.prepare('SELECT count(*) AS total FROM sample_tasks WHERE ' + where).get(args) as { total: number };
    const titles = Object.fromEntries(keys.map(key => [key, pendingTitle(key as Task['key'])]));
    const query = notificationWindow(`SELECT sampleId AS id, number, at AS time,
      json_extract(@titles,'$.' || key) || CASE WHEN dueOn <> '' AND dueOn < @today THEN '（已逾期）' ELSE '' END AS title
      FROM sample_tasks WHERE ${where}`, view);
    const rows = db.prepare(query.sql).all({ ...args, titles: JSON.stringify(titles), today: formatShanghaiDate(now), ...query.params }) as
      { id: string; title: string; time: string; number: string; groupSize?: number }[];
    return { total, data: rows.map(row => ({
      id: 'sample:' + row.id, type: 'sample', time: row.time, link: sampleLink(row.id),
      description: row.number, title: row.title, ...(row.groupSize ? { groupSize: row.groupSize } : {}),
    })) };
  }

  const claimReviewSummary = db.transaction((day: string, at: string, cutoff: string) => {
    const reviewer = db.prepare(`SELECT t.userId FROM sample_tasks t WHERE t.key='pending_review' AND t.at<? AND NOT EXISTS (
      SELECT 1 FROM sample_review_summaries s WHERE s.day=? AND s.userId=t.userId
    ) ORDER BY t.at, t.userId LIMIT 1`).get(cutoff, day) as { userId: string } | undefined;
    if (reviewer) db.prepare("INSERT INTO sample_review_summaries VALUES (?, ?, 'sending', ?)").run(day, reviewer.userId, at);
    return reviewer;
  }).immediate;

  function reviewTasks(userId: string, cutoff: string) {
    return db.prepare(`SELECT * FROM sample_tasks WHERE key='pending_review' AND userId=? AND at<?
      ORDER BY dueOn IS NULL, dueOn, at, sampleId`).all(userId, cutoff) as Task[];
  }

  return {
    sync, pending, claim, claimReviewSummary, reviewTasks,
    delivery(id: string) {
      return db.prepare('SELECT * FROM sample_messages WHERE id=?').get(id) as (SampleMessage & { status: string }) | undefined;
    },
    retryDelivery(message: SampleMessage & { status: string }) {
      return db.transaction(() => this.current(message) && db.prepare(
        "UPDATE sample_messages SET status='queued' WHERE id=? AND status=?").run(message.id, message.status).changes === 1).immediate();
    },
    finishReviewSummary(day: string, userId: string, status: string) {
      if (status === 'cancelled') db.prepare("DELETE FROM sample_review_summaries WHERE day=? AND userId=? AND status='sending'").run(day, userId);
      else db.prepare("UPDATE sample_review_summaries SET status=? WHERE day=? AND userId=? AND status='sending'").run(status, day, userId);
    },
    recoverReviewSummaries(before: string) {
      return db.prepare(`UPDATE sample_review_summaries SET status='uncertain'
        WHERE status='sending' AND attemptedAt<? RETURNING day,userId`).all(before) as { day: string; userId: string }[];
    },
    queueOverdue: db.transaction((today: string) => {
      const rows = db.prepare(`SELECT t.* FROM sample_tasks t WHERE t.dueOn < ? AND NOT EXISTS (
        SELECT 1 FROM sample_messages m WHERE m.sampleId=t.sampleId AND m.kind='overdue'
          AND m.dueOn=t.dueOn AND (m.key='shipped')=(t.key='shipped') AND m.status<>'cancelled'
      )`).all(today) as Task[];
      for (const row of rows) queue(row, 'overdue');
    }).immediate,
    current(message: SampleMessage) {
      const row = load.get(message.sampleId) as Task | undefined;
      return row?.generation === message.generation && row.key === message.key && row.userId === message.userId &&
        (message.kind === 'new' || row.dueOn === message.dueOn);
    },
    finish(id: string, status: string) {
      db.prepare("UPDATE sample_messages SET status=? WHERE id=? AND status='sending'").run(status, id);
    },
    recover(before: string) {
      return db.prepare("UPDATE sample_messages SET status='uncertain' WHERE status='sending' AND attemptedAt<? RETURNING *").all(before) as SampleMessage[];
    },
  };
}
