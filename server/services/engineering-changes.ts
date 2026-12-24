import { notificationWindow, type NotificationWindow } from './notification-window.ts';
import { canAccessEngineeringChanges, changeCcRecipients, hasDraftContent, hasExecutedScrap, scrapFilingTitle } from '../shared/engineering-change-content.ts';
import { createChangeAttachmentStore } from './engineering-change-attachments.ts';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ChangeAction, ChangeConfig, ChangeCounts, ChangeDelivery, ChangeListItem, ChangeReminderTarget, ChangeSummary, ChangeTask, EngineeringChange } from '../../src/types/engineeringChange.ts';
import { closureContent } from './change-closure.ts';
import { applyAction, readConfig, scrapDepartmentIssue, scrapMemberIds } from './engineering-change-actions.ts';
import type { LookupUser, ScrapDepartments } from './engineering-change-actions.ts';
import { actions, assigned, canSubmit, fail, field, latestRound, obj, readDraft, reassignableTasks, tasks } from './engineering-change-rules.ts';
import type { Actor } from './engineering-change-rules.ts';

interface ChangeMessage {
  key: string;
  changeId: string;
  userId: string;
  task: string;
  generation: string;
  event: string;
  actorId?: string;
  content: string;
}

export function changeLink(id: string) {
  return `/engineering-changes?changeId=${encodeURIComponent(id)}`;
}

const contentColumns = ['title', 'content', 'reason', 'before', 'after', 'effective', 'references'];
const legacyScrapFilingTitle = '待品质部开具报废申请单';
const outsideTrash = "json_extract(c.body,'$.trash') IS NULL";
const visibleChange = `${outsideTrash} AND (json_extract(c.body,'$.status') <> 'draft'
  OR json_extract(c.body,'$.assignment') IS NOT NULL
  OR json_extract(c.body,'$.submittedAt') IS NOT NULL
  OR coalesce(json_array_length(c.body,'$.draft.attachments'), 0) > 0
  OR ${contentColumns.map(key => `coalesce(trim(json_extract(c.body,'$.draft.${key}')), '') <> ''`).join(' OR ')})`;

export function createEngineeringChangeStore(db: Database.Database, lookup: LookupUser,
  effectiveConfig: (config: ChangeConfig | null) => ChangeConfig | null = config => config,
  routesManaged = () => false, scrapDepartments: ScrapDepartments = () => [], departmentOf: (id: string) => string | undefined = () => undefined) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS engineering_changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, body TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS engineering_changes_creator_status ON engineering_changes(
      json_extract(body,'$.creator'), json_extract(body,'$.status')
    );
    CREATE TABLE IF NOT EXISTS engineering_change_people (
      changeId TEXT NOT NULL, userId TEXT NOT NULL, PRIMARY KEY(changeId, userId)
    );
    CREATE INDEX IF NOT EXISTS engineering_change_people_user ON engineering_change_people(userId, changeId);
    CREATE TABLE IF NOT EXISTS engineering_change_tasks (
      changeId TEXT NOT NULL, task TEXT NOT NULL, userId TEXT NOT NULL, generation TEXT NOT NULL,
      title TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(changeId, task)
    );
    CREATE INDEX IF NOT EXISTS engineering_change_tasks_user ON engineering_change_tasks(userId, at);
    CREATE TABLE IF NOT EXISTS engineering_change_config (
      id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS engineering_change_messages (
      key TEXT PRIMARY KEY, changeId TEXT NOT NULL, userId TEXT NOT NULL, task TEXT NOT NULL,
      generation TEXT NOT NULL, event TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL,
      at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS engineering_change_messages_status ON engineering_change_messages(status, at);
    CREATE INDEX IF NOT EXISTS engineering_change_messages_change ON engineering_change_messages(changeId, at);
  `);

  const messageColumns = new Set((db.pragma('table_info(engineering_change_messages)') as { name: string }[]).map(column => column.name));
  if (!messageColumns.has('actorId')) db.exec('ALTER TABLE engineering_change_messages ADD COLUMN actorId TEXT');
  if (!messageColumns.has('failureReason')) db.exec('ALTER TABLE engineering_change_messages ADD COLUMN failureReason TEXT');


  const attachments = createChangeAttachmentStore(db);

  function load(id: string, includeTrash = false) {
    const row = db.prepare('SELECT body FROM engineering_changes WHERE id=?').get(id) as { body: string } | undefined;
    const change = row ? JSON.parse(row.body) as EngineeringChange : null;
    return !includeTrash && change?.trash ? null : change;
  }

  function get(actor: Actor, id: string) {
    const change = load(id);
    if (!change || (actor.role !== 'admin' && !assigned(change, actor.id))) fail(404, '工程变更不存在');
    return change;
  }

  function config() {
    const row = db.prepare('SELECT body FROM engineering_change_config WHERE id=1').get() as { body: string } | undefined;
    return row ? JSON.parse(row.body) as ChangeConfig : null;
  }

  const routingConfig = () => effectiveConfig(config());
  const scrapDepartmentOptions = () => scrapDepartments().map(row => ({
    name: row.name, supervisorName: row.supervisorName, unavailableReason: scrapDepartmentIssue(row, lookup),
  }));

  function configure(actor: Actor, input: unknown) {
    if (actor.role !== 'admin') fail(403, '仅管理员可配置处理人');
    const next = readConfig(input, lookup, routesManaged() ? config()?.departments ?? [] : undefined);
    db.prepare('INSERT OR REPLACE INTO engineering_change_config(id, body) VALUES(1, ?)').run(JSON.stringify(next));
    return next;
  }

  function save(change: EngineeringChange) {
    db.prepare('UPDATE engineering_changes SET body=?, updatedAt=? WHERE id=?').run(JSON.stringify(change), change.updatedAt, change.id);
    const people = new Set([change.creator, change.assignment?.pmc, change.assignment?.warehouse, ...changeCcRecipients(change).map(row => row.userId),
      ...change.rounds.flatMap(round => [round.qualityUserId, round.scrapRequest?.userId, ...round.reviewers.map(row => row.userId)]),
      ...change.history.map(row => row.actor)]);
    db.prepare('DELETE FROM engineering_change_people WHERE changeId=?').run(change.id);
    for (const id of people) {
      if (id && assigned(change, id)) db.prepare('INSERT INTO engineering_change_people VALUES(?, ?)').run(change.id, id);
    }
  }

  function openDraft(actor: Actor) {
    if (!canSubmit(actor)) fail(403, '仅有工程提交权限的人员可发起');
    return draftByCreator(actor.id);
  }

  function draftByCreator(creator: string) {
    const row = db.prepare(`SELECT c.id, json_extract(c.body,'$.number') AS number, json_extract(c.body,'$.title') AS title
      FROM engineering_changes c WHERE json_extract(c.body,'$.creator')=? AND json_extract(c.body,'$.status')='draft'
        AND ${visibleChange} ORDER BY c.seq DESC LIMIT 1`).get(creator);
    return (row as Pick<ChangeSummary, 'id' | 'number' | 'title'> | undefined) ?? null;
  }

  function actorName(actor: Actor) {
    const account = lookup(actor.id);
    return account?.name?.trim() || actor.name?.trim() || account?.username || actor.username || actor.id;
  }

  function historyName(saved: string | undefined, id: string, account: ReturnType<LookupUser> | undefined) {
    if (saved?.trim() && saved !== id && saved !== account?.username) return saved;
    return account?.name?.trim() || account?.username || saved || id;
  }

  // Only translate the structured assignment prefix. The operator's reason stays verbatim.
  function assignmentNote(note: string, name: (id: string) => string) {
    return note.replace(/^([^｜]+｜)([^｜]+?) → ([^｜]+)｜/, (_, title: string, from: string, to: string) =>
      title + name(from) + ' → ' + name(to) + '｜');
  }

  const createTransaction = db.transaction((actor: Actor, input: unknown) => {
    if (!canSubmit(actor)) fail(403, '仅有工程提交权限的人员可发起');
    const body = obj(input);
    const draft = readDraft(body.draft);
    if (openDraft(actor)) fail(409, '已有未处理的草稿，请先继续编辑或放弃');
    const id = randomUUID();
    const now = new Date().toISOString();
    const seq = db.prepare('INSERT INTO engineering_changes(id, body, updatedAt) VALUES(?, ?, ?)').run(id, '{}', now).lastInsertRowid;
    const change: EngineeringChange = {
      id, number: `EC-${String(seq).padStart(6, '0')}`, title: draft.title, draft,
      creator: actor.id, status: 'draft', version: 1, updatedAt: now, rounds: [], records: [],
      history: [{ action: 'create', actor: actor.id, name: actorName(actor), note: '', at: now }],
    };
    change.draft.attachments = attachments.update(change, body);
    if (!hasDraftContent(change.draft)) fail(400, '请填写申请事项、申请内容或添加附件再保存');
    save(change);
    return body.submit === true ? act(actor, change.id, { action: 'submit', version: change.version }) : change;
  });

  const create = createTransaction.immediate;

  function queueFilingPause(change: EngineeringChange, userId: string, actorId: string) {
    const generation = String(change.rounds.length);
    const key = JSON.stringify([change.id, generation, 'pauseFiling', userId]);
    const content = `【工程变更评估已撤回】\n${change.number} · ${change.title}\n该工程变更已由 PMC 撤回重新评估，请暂停开单。`;
    db.prepare(`INSERT INTO engineering_change_messages (key,changeId,userId,task,generation,event,content,status,at,actorId)
      VALUES(?, ?, ?, 'pauseFiling', ?, 'withdrawAssessment', ?, 'queued', ?, ?)`)
      .run(key, change.id, userId, generation, content, change.updatedAt, actorId);
  }

  function syncTasks(change: EngineeringChange, event: string, note: string, actorId: string) {
    const previous = db.prepare('SELECT task AS key, userId FROM engineering_change_tasks WHERE changeId=?').all(change.id) as ChangeTask[];
    const next = tasks(change);
    for (const old of previous) {
      if (!next.some(task => task.key === old.key && task.userId === old.userId)) {
        if (event === 'withdrawAssessment' && old.key === 'quality') queueFilingPause(change, old.userId, actorId);
        db.prepare('DELETE FROM engineering_change_tasks WHERE changeId=? AND task=?').run(change.id, old.key);
      }
    }
    for (const task of next) {
      if (previous.some(old => old.key === task.key && old.userId === task.userId)) continue;
      const generation = String(change.version);
      const key = JSON.stringify([change.id, generation, task.key, task.userId]);
      const reason = ['return', 'difference', 'correct', 'reassign', 'recordAndVerify'].includes(event) && note ? `\n原因：${note.slice(0, 300)}` : '';
      const content = `【${task.title}】\n${change.number} · ${change.title}${reason}`;
      db.prepare('INSERT INTO engineering_change_tasks VALUES(?, ?, ?, ?, ?, ?)').run(change.id, task.key, task.userId, generation, task.title, change.updatedAt);
      if ((event === 'withdraw' || event === 'restore') && task.key === 'draft') continue;
      db.prepare("INSERT INTO engineering_change_messages (key,changeId,userId,task,generation,event,content,status,at,actorId) VALUES(?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)")
        .run(key, change.id, task.userId, task.key, generation, event, content, change.updatedAt, actorId);
    }
  }

  function queueCopyMessages(change: EngineeringChange, now: string) {
    const recipients = changeCcRecipients(change);
    const content = `【工程变更抄送】\n${change.number} · ${change.title}\n此单据供你查阅。`;
    for (const { userId, generation } of recipients) {
      const key = JSON.stringify([change.id, generation, 'cc', userId]);
      db.prepare("INSERT OR IGNORE INTO engineering_change_messages (key,changeId,userId,task,generation,event,content,status,at,actorId) VALUES(?, ?, ?, 'cc', ?, 'cc', ?, 'queued', ?, ?)")
        .run(key, change.id, userId, generation, content, now, change.creator);
    }
  }

  const actionTransaction = db.transaction((actor: Actor, id: string, input: unknown) => {
    const change = get(actor, id);
    const body = obj(input);
    if (body.version !== change.version) fail(409, '单据已更新，请刷新后再处理');
    if (!actions(change, actor).includes(body.action as ChangeAction)) fail(403, '当前人员或节点不能执行此操作');
    if (body.action === 'save' && !change.assignment && !hasDraftContent(change.draft) && openDraft(actor)) {
      fail(409, '已有未处理的草稿，请先继续编辑或放弃');
    }
    const now = new Date().toISOString();
    const files = body.action === 'save' ? attachments.update(change, body) : undefined;
    const wasClosed = change.status === 'closed';
    const note = applyAction(change, actor, body, now, lookup, routingConfig, scrapDepartments);
    if (body.action === 'fileScrapRequest') {
      const round = latestRound(change);
      round.scrapRequest = { file: attachments.scrapRequest(change.id, body.scrapRequest), userId: actor.id, at: now, round: round.number };
    }
    if (body.action === 'recordAndVerify') {
      const record = change.records.at(-1)!;
      if (record.lines.some(row => Number(row.quantity) > 0)) {
        record.verificationPhoto = attachments.verificationPhoto(change.id, body.verificationPhoto);
        record.kingdeeScrapEvidence = attachments.kingdeeScrapEvidence(change.id, body.kingdeeScrapEvidence);
      }
    }
    if (body.action === 'confirm' && hasExecutedScrap(change)) {
      change.scrapVerificationPhoto = attachments.verificationPhoto(change.id, body.verificationPhoto);
      change.kingdeeScrapEvidence = attachments.kingdeeScrapEvidence(change.id, body.kingdeeScrapEvidence);
      change.kingdeeScrapBillNo = field(body.kingdeeScrapBillNo, '金蝶单号', 120, true) || undefined;
    }
    if (files) {
      change.draft.attachments = files;
      if (!change.assignment && !hasDraftContent(change.draft)) fail(400, '请填写申请事项、申请内容或添加附件再保存');
    }
    const action = String(body.action);
    change.history.push({ action, actor: actor.id, name: actorName(actor), note, at: now });
    change.version++;
    change.updatedAt = now;
    save(change);
    const messageNote = action === 'reassign' ? assignmentNote(note, id => actorName({ id })) : note;
    syncTasks(change, action, messageNote, actor.id);
    if (action === 'submit') queueCopyMessages(change, now);
    if (!wasClosed && change.status === 'closed') {
      const author = historyName(change.history.find(event => event.actor === change.creator)?.name,
        change.creator, lookup(change.creator));
      let department: string | undefined;
      try { department = departmentOf(change.creator); }
      catch { console.warn('[engineering-change] 结案时无法读取发起部门'); }
      const content = closureContent(change, author, department);
      db.prepare(`INSERT OR IGNORE INTO engineering_change_messages
        (key,changeId,userId,task,generation,event,content,status,at)
        VALUES (?, ?, '特澳内部群', 'closure', '1', 'closure', ?, 'queued', ?)`)
        .run('closure:' + id, id, content, now);
    }
    return change;
  });

  const act = actionTransaction.immediate;

  const recycle = db.transaction((actor: Actor, id: string, input: unknown, restore: boolean) => {
    if (actor.role !== 'admin') fail(403, '仅管理员可管理回收站');
    const change = load(id, true);
    if (!change) fail(404, '工程变更不存在');
    if (obj(input).version !== change.version || Boolean(change.trash) !== restore) {
      fail(409, '单据已更新，请刷新后再处理');
    }
    if (!['draft', 'discarded', 'closed'].includes(change.status)) fail(409, '流转中的单据不能移入回收站');
    const at = new Date().toISOString();
    const name = actorName(actor);
    change.version++;
    if (restore) {
      if (change.status === 'draft' && draftByCreator(change.creator)) {
        fail(409, '申请人已有其他草稿，请先处理该草稿再恢复');
      }
      delete change.trash;
      syncTasks(change, 'restore', '', actor.id);
    } else {
      change.trash = { at, name };
      db.prepare('DELETE FROM engineering_change_tasks WHERE changeId=?').run(id);
      db.prepare("UPDATE engineering_change_messages SET status='cancelled' WHERE changeId=? AND status='queued'").run(id);
    }
    change.history.push({ action: restore ? 'restore' : 'trash', actor: actor.id, name, at, note: '' });
    // Keep the business timestamp (also used as the closure date) and participant index intact.
    db.prepare('UPDATE engineering_changes SET body=? WHERE id=?').run(JSON.stringify(change), id);
    return { id, version: change.version };
  }).immediate;

  const conditions: Record<string, string> = {
    mine: "json_extract(c.body,'$.creator')=?",
    pending: 'EXISTS (SELECT 1 FROM engineering_change_tasks t WHERE t.changeId=c.id AND t.userId=?)',
    all: 'EXISTS (SELECT 1 FROM engineering_change_people p WHERE p.changeId=c.id AND p.userId=?)',
  };

  function listCounts(actor: Actor) {
    const admin = actor.role === 'admin';
    return db.prepare(`SELECT
      count(*) FILTER (WHERE ${conditions.pending}) AS pending,
      count(*) FILTER (WHERE ${conditions.mine}) AS mine,
      count(*) FILTER (WHERE ${admin ? '1' : conditions.all}) AS "all"
      FROM engineering_changes c WHERE ${visibleChange}`)
      .get(actor.id, actor.id, ...(admin ? [] : [actor.id])) as ChangeCounts;
  }

  function readVisibleChanges(actor: Actor, scope: string, select: string, limit: number, offset: number) {
    const unrestricted = scope === 'all' && actor.role === 'admin';
    const params = unrestricted ? [] : [actor.id];
    return db.prepare(`SELECT ${select} FROM engineering_changes c
      WHERE ${unrestricted ? '1' : conditions[scope] ?? conditions.all} AND ${visibleChange}
      ORDER BY c.updatedAt DESC, c.seq DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
  }

  function list(actor: Actor, scope: string, page: number) {
    if (scope === 'trash' && actor.role !== 'admin') fail(403, '仅管理员可查看回收站');
    const offset = (page - 1) * 30;
    const rows = (scope === 'trash'
      ? db.prepare(`SELECT c.body FROM engineering_changes c WHERE NOT (${outsideTrash})
          ORDER BY json_extract(c.body,'$.trash.at') DESC, c.seq DESC LIMIT 31 OFFSET ?`).all(offset)
      : readVisibleChanges(actor, scope, 'c.body', 31, offset)) as { body: string }[];
    return rows.map(({ body }): ChangeListItem => {
      const change = JSON.parse(body) as EngineeringChange;
      const { id, number, title, status, creator, updatedAt } = change;
      const materials = change.draft.materials ?? [];
      return {
        id, number, title, status, creator, updatedAt, version: change.version, trash: change.trash,
        creatorName: change.history.find(row => row.action === 'create')?.name,
        submittedAt: change.submittedAt ?? change.history.findLast(row => row.action === 'submit')?.at,
        materials: materials.slice(0, 2),
        materialCount: materials.length,
        tasks: change.trash ? [] : tasks(change),
      };
    });
  }

  function canRemind(actor: Actor, change: EngineeringChange) {
    return (actor.role === 'admin' || actor.id === change.creator) &&
      Boolean(change.submittedAt || change.history.some(row => row.action === 'submit'));
  }

  function reminderTargets(id: string): ChangeReminderTarget[] {
    const targets = db.prepare('SELECT task AS key, userId, title, generation FROM engineering_change_tasks WHERE changeId=? ORDER BY rowid')
      .all(id) as ChangeReminderTarget[];
    return targets.filter(row => canAccessEngineeringChanges(lookup(row.userId))).map(row =>
      row.title === legacyScrapFilingTitle ? { ...row, title: scrapFilingTitle(undefined, true) } : row);
  }

  const remind = db.transaction((actor: Actor, id: string, input: unknown) => {
    const change = get(actor, id);
    if (!canRemind(actor, change)) fail(403, '仅管理员或变更申请人可以催办已提交的单据');
    const body = obj(input);
    const target = reminderTargets(id).find(row =>
      row.key === body.task && row.userId === body.userId && row.generation === body.generation);
    if (!target) fail(409, '待办已变化，请刷新后再催办');

    const now = Date.now();
    const recent = db.prepare(`
      SELECT 1 FROM engineering_change_messages WHERE changeId=? AND task=? AND userId=? AND generation=?
      AND (status IN ('queued', 'sending') OR (event='remind' AND at>?))
    `).get(id, target.key, target.userId, target.generation, new Date(now - 5 * 60_000).toISOString());
    if (recent) fail(429, '该待办已有通知正在处理，或最近 5 分钟内已催办');
    const key = JSON.stringify([id, target.generation, target.key, target.userId, 'remind', randomUUID()]);
    const content = `【工程变更催办】\n${change.number} · ${change.title}\n当前节点：${target.title}\n待处理人：${actorName({ id: target.userId })}\n催办人：${actorName(actor)}`;
    db.prepare("INSERT INTO engineering_change_messages (key,changeId,userId,task,generation,event,content,status,at,actorId) VALUES(?, ?, ?, ?, ?, 'remind', ?, 'queued', ?, ?)")
      .run(key, id, target.userId, target.key, target.generation, content, new Date(now).toISOString(), actor.id);
  }).immediate;

  function detail(actor: Actor, id: string) {
    const change = get(actor, id);
    const reassignments = actor.role === 'admin' ? reassignableTasks(change) : [];
    const scrapDepartment = change.rounds.at(-1)?.scrapDepartment;
    const scrapReassignmentIds = scrapDepartment && reassignments.some(row => row.key === 'quality')
      ? scrapMemberIds(scrapDepartment, scrapDepartments, lookup) : undefined;
    const deliveries = db.prepare('SELECT userId, generation, event, status, at, failureReason FROM engineering_change_messages WHERE changeId=? ORDER BY rowid DESC')
      .all(id) as ChangeDelivery[];
    const ids = new Set([change.creator, change.assignment?.pmc, change.assignment?.warehouse,
      ...deliveries.filter(row => row.event !== 'closure').map(row => row.userId),
      ...change.records.map(row => row.userId), ...changeCcRecipients(change).map(row => row.userId),
      ...(change.assignment?.departments ?? []).map(row => row.userId),
      ...change.rounds.flatMap(round => [round.qualityUserId, round.scrapRequest?.userId, ...round.reviewers.map(row => row.userId)]),
      ...change.history.map(row => row.actor), ...reassignments.map(task => task.userId)]);
    const accounts = new Map([...ids].filter((id): id is string => Boolean(id)).map(id => [id, lookup(id)]));
    const people = Object.fromEntries([...accounts].map(([id, user]) => [id, historyName(undefined, id, user)]));
    // Resolve legacy login names for display only, without rewriting signed records.
    change.history = change.history.map(row => ({
      ...row, name: historyName(row.name, row.actor, accounts.get(row.actor)),
      note: row.action === 'reassign' ? assignmentNote(row.note, id => people[id] ?? actorName({ id })) : row.note,
    }));
    const since = db.prepare('SELECT task, at FROM engineering_change_tasks WHERE changeId=?').all(id) as { task: string; at: string }[];
    return { change, actions: actions(change, actor), deliveries, people, tasks: tasks(change),
      taskSince: Object.fromEntries(since.map(row => [row.task, row.at])),
      reassignments, scrapReassignmentIds, reminderTargets: canRemind(actor, change) ? reminderTargets(id) : [] };
  }

  function pendingCount(actor: Actor) {
    const result = db.prepare('SELECT count(*) AS total FROM engineering_change_tasks WHERE userId=?').get(actor.id) as { total: number };
    return result.total;
  }

  function dashboardSummary(actor: Actor) {
    const recent = readVisibleChanges(actor, 'all', `c.id,
      json_extract(c.body,'$.number') AS number, json_extract(c.body,'$.title') AS title,
      json_extract(c.body,'$.status') AS status`, 3, 0) as Pick<ChangeListItem, 'id' | 'number' | 'title' | 'status'>[];
    return { pending: pendingCount(actor), recent };
  }

  function pending(actor: Actor, view?: NotificationWindow) {
    const total = pendingCount(actor);
    const query = notificationWindow(`SELECT t.changeId, t.task, t.changeId || ':' || t.task AS id,
      CASE WHEN t.title=@legacy THEN @current ELSE t.title END AS title, t.at AS time
      FROM engineering_change_tasks t WHERE t.userId=@userId`, view);
    const rows = db.prepare(`SELECT q.*, json_extract(c.body,'$.number') AS number,
      json_extract(c.body,'$.title') AS subject FROM (${query.sql}) q
      JOIN engineering_changes c ON c.id=q.changeId ORDER BY q.time DESC, q.id`)
      .all({ userId: actor.id, legacy: legacyScrapFilingTitle, current: scrapFilingTitle(undefined, true), ...query.params }) as {
        changeId: string; task: string; title: string; time: string; number: string; subject: string; groupSize?: number;
      }[];
    const handler = rows.length ? actorName(actor) : undefined;
    return { total, data: rows.map(row => ({
      id: `engineering_change:${row.changeId}:${row.task}`, type: 'engineering_change',
      title: row.title, ...(row.groupSize ? { groupSize: row.groupSize } : {}),
      description: `${row.number} · ${row.subject} · 待处理人：${handler}`, time: row.time, link: changeLink(row.changeId),
    })) };
  }

  const claimTransaction = db.transaction(() => {
    const message = db.prepare("SELECT * FROM engineering_change_messages WHERE status='queued' ORDER BY rowid LIMIT 1").get() as ChangeMessage | undefined;
    if (message) db.prepare("UPDATE engineering_change_messages SET status='sending', at=? WHERE key=?").run(new Date().toISOString(), message.key);
    if (message?.task === 'quality') {
      message.content = message.content.replace(`【${legacyScrapFilingTitle}】`, `【${scrapFilingTitle(undefined, true)}】`);
    }
    return message;
  });

  const claimMessage = claimTransaction.immediate;

  function messageCurrent(message: ChangeMessage) {
    if (message.task === 'closure') return load(message.changeId)?.status === 'closed';
    if (message.task === 'pauseFiling') {
      const change = load(message.changeId);
      return change?.status === 'assessment' && String(change.rounds.length) === message.generation &&
        change.rounds.at(-1)?.qualityUserId === message.userId;
    }
    if (message.task === 'cc') {
      const change = load(message.changeId);
      return Boolean(change && change.status !== 'discarded' && changeCcRecipients(change).some(row =>
        row.userId === message.userId && row.generation === message.generation));
    }
    return Boolean(db.prepare('SELECT 1 FROM engineering_change_tasks WHERE changeId=? AND task=? AND userId=? AND generation=?')
      .get(message.changeId, message.task, message.userId, message.generation));
  }

  const retryClosure = db.transaction((actor: Actor, id: string, input: unknown) => {
    if (actor.role !== 'admin') fail(403, '仅管理员可补发结案公告');
    if (get(actor, id).status !== 'closed') fail(409, '单据尚未结案');
    const body = obj(input);
    const row = db.prepare("SELECT * FROM engineering_change_messages WHERE changeId=? AND event='closure' ORDER BY rowid DESC LIMIT 1")
      .get(id) as (ChangeMessage & { status: string }) | undefined;
    if (!row || row.generation !== body.generation || !['uncertain', 'cancelled', 'failed', 'group_unverified', 'link_unconfigured', 'disabled'].includes(row.status)) {
      fail(409, '投递记录已更新或无需补发，请刷新');
    }
    if (['uncertain', 'cancelled'].includes(row.status) && body.verified !== true) fail(400, '请先核实特澳内部群未收到公告');
    const generation = String(Number(row.generation) + 1);
    db.prepare(`INSERT INTO engineering_change_messages
      (key,changeId,userId,task,generation,event,content,status,at,actorId)
      VALUES (?, ?, ?, 'closure', ?, 'closure', ?, 'queued', ?, ?)`)
      .run('closure:' + id + ':' + generation, id, row.userId, generation, row.content, new Date().toISOString(), actor.id);
  }).immediate;

  function delivery(key: string) {
    return db.prepare('SELECT * FROM engineering_change_messages WHERE key=?').get(key) as (ChangeMessage & { status: string }) | undefined;
  }

  const retryDelivery = db.transaction((message: ChangeMessage & { status: string }) => {
    if (!messageCurrent(message) || message.task === 'closure') return false;
    return db.prepare(`UPDATE engineering_change_messages SET status='queued', failureReason=NULL WHERE key=? AND status=?
      AND NOT EXISTS (SELECT 1 FROM engineering_change_messages newer WHERE newer.changeId=? AND newer.task=?
        AND newer.userId=? AND newer.generation=? AND newer.rowid > (SELECT rowid FROM engineering_change_messages WHERE key=?))`)
      .run(message.key, message.status, message.changeId, message.task, message.userId, message.generation, message.key).changes === 1;
  }).immediate;

  function finishMessage(key: string, status: string, failureReason?: string) {
    db.prepare("UPDATE engineering_change_messages SET status=?, failureReason=? WHERE key=? AND status='sending'").run(status, failureReason ?? null, key);
  }

  function recoverMessages() {
    const stale = new Date(Date.now() - 5 * 60_000).toISOString();
    return db.prepare("UPDATE engineering_change_messages SET status='uncertain' WHERE status='sending' AND at<? RETURNING *").all(stale) as ChangeMessage[];
  }

  const attachment = (actor: Actor, id: string, fileId: string) => attachments.content(get(actor, id), fileId);

  return { delivery, retryDelivery, recycle, retryClosure, create, openDraft, get, detail, attachment, act, remind, list, listCounts, pending, dashboardSummary, config, configure, claimMessage, messageCurrent, finishMessage, recoverMessages, routingConfig, scrapDepartmentOptions };
}
