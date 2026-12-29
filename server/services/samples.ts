import type { NotificationWindow } from './notification-window.ts';
import { editShippedSample } from './sample-shipment-edit.ts';
import { installSampleSearch } from './sample-search.ts';
import { isRandomTorque, validMeasurement } from '../shared/sample-torque.ts';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { formatShanghaiDate } from '../config.js';
import { SAMPLE_STAGE_LABELS, SAMPLE_STAGES, SAMPLE_STATUS } from '../shared/sample-access.ts';
import { sampleLots } from './sample-workflow.ts';
import type { SampleAction, SampleBusiness, SampleConfig, SampleDetail, SampleDraft, SampleFollowUp, SampleFollowUpRecord, SampleHistory, SampleListRow, SampleOptions, SampleRecipient, SampleRequest, SampleStatus, SampleView } from '../../src/types/samples.ts';
import { fail, obj } from './engineering-change-rules.ts';
import { optional, resolveSampleItems, sampleDate, sampleItems, sampleRecipient, sampleSchedule, sampleShippedOn, sampleTracking } from './sample-fields.ts';
import type { SampleProductLookup } from './sample-fields.ts';
import { createSampleAttachments } from './sample-attachments.ts';
import { createSampleTasks, taskAllowed } from './sample-tasks.ts';
import { actionsFor, applySampleAction, assignSampleReviewer, canReadSampleBusiness, canTakeOverSampleReview, eligibleEngineer, personName, reassignableSampleRoles, sampleAccess, sampleAdmin, sampleEngineer, sampleSales, selectSampleReviewer } from './sample-workflow.ts';
import type { Sample, SampleActor, SampleLookup } from './sample-workflow.ts';

interface SampleQuery {
  view: SampleView; page: number; pageSize?: number; origin?: string; customer?: string; project?: string; model?: string; owner?: string;
  status?: string; date?: string; from?: string; to?: string; pending?: boolean;
}

const privateActions = new Set(['followUp', 'ship', 'correctShipment', 'complete']);
const engineeringActions = new Set(['assign', 'editTechnical', 'finishProduction', 'inspect', 'approve', 'returnReview', 'reassignReview', 'reassign', 'delegateProduction', 'engineeringRegister', 'editRegistration']);
const canRead = (user: SampleActor, sample: Sample) => sampleAccess(user) &&
  (user.role === 'admin' || sampleEngineer(user) || sampleSales(user) || sample.creatorId === user.id);
const engineeringView = (user: SampleActor) => user.role === 'admin' || sampleEngineer(user);

function sharedRecipient({ name, phone, address }: SampleRecipient): SampleRecipient {
  return { name, phone, address };
}

function copyResendParameters(sample: Sample, source: Sample, submitted: unknown) {
  // 按复寄表单保留的来源行核对型号，防止错误沿用制作参数。
  const rows = Array.isArray(submitted) ? submitted : undefined;
  const hasLinks = rows?.some(row => obj(row).sourceLine != null);
  const used = new Set<number>();
  sample.items = sample.items.map((item, i) => {
    const link = rows ? obj(rows[i]).sourceLine : String(i + 1);
    let index: number;
    if (link != null) {
      index = typeof link === 'string' ? Number(link) - 1 : -1;
      if (!Number.isInteger(index) || !source.items[index] || used.has(index)) {
        fail(400, '复寄来源明细无效或重复，请重新选择原单');
      }
    } else {
      if (hasLinks) return item;
      // 旧草稿没有行号，只有规格唯一匹配时才沿用。
      const matches = source.items.flatMap((old, n) =>
        old.model === item.model && old.requestedTorque === item.requestedTorque && old.spec === item.spec ? [n] : []);
      if (matches.length !== 1 || used.has(matches[0])) return item;
      index = matches[0];
    }
    used.add(index);
    const old = source.items[index];
    if (old.model !== item.model || (old.productId && item.productId && old.productId !== item.productId)) return item;
    const { categoryKey, categoryName, parameters, parameterLabels, oilType, oilAmount, weldDelay, weldTime, pressure, weldHeight } = old;
    return { ...item, categoryKey, categoryName, parameters, parameterLabels, oilType, oilAmount, weldDelay, weldTime, pressure, weldHeight };
  });
}

function sampleHistory(actor: SampleActor, history: SampleHistory[]) {
  const sales = canReadSampleBusiness(actor);
  return history.flatMap(entry => {
    if (!sales && entry.action === 'followUp') return [];
    if (!sales && entry.action === 'editShipment' && entry.changes?.after.business) {
      entry = { ...entry, note: undefined, fields: entry.fields?.filter(key => key !== 'business') };
    }
    if ((!sales && privateActions.has(entry.action)) || (!engineeringView(actor) && engineeringActions.has(entry.action))) {
      const { action, actorId, actorName, at, version, round, signature } = entry;
      return [{ action, actorId, actorName, at, version, round, signature }];
    }
    if (!engineeringView(actor) && entry.changes) {
      const clean = (values: Record<string, unknown>) => ({
        ...values, ...(!sales && values.business ? { business: undefined } : {}), ...(Array.isArray(values.items) && { items: sampleItems(values.items, false) }),
        ...(!sales && values.recipient ? { recipient: sharedRecipient(values.recipient as SampleRecipient) } : {}),
      });
      return [{ ...entry, changes: { before: clean(entry.changes.before), after: clean(entry.changes.after) } }];
    }
    if (!sales && entry.changes) {
      const redact = (values: Record<string, unknown>) => {
        const fields = { ...values };
        delete fields.business;
        if (fields.recipient) fields.recipient = sharedRecipient(fields.recipient as SampleRecipient);
        return fields;
      };
      return [{ ...entry, changes: { before: redact(entry.changes.before), after: redact(entry.changes.after) } }];
    }
    return [entry];
  });
}

function followUpRecords(history: SampleHistory[]): SampleFollowUpRecord[] {
  let latest: SampleFollowUp | undefined;
  return history.flatMap(entry => {
    if (entry.action !== 'followUp') return [];
    const legacy = entry.changes?.after.business as SampleBusiness | undefined;
    const fields = entry.followUp ?? legacy ?? latest;
    if (!fields) return [];
    const { followedOn, nextFollowUpOn, result, feedback, remark } = fields;
    latest = { followedOn, nextFollowUpOn, result, feedback, remark };
    if (!Object.values(latest).some(Boolean)) return [];
    return [{ ...latest, actorName: entry.actorName, at: entry.at, version: entry.version }];
  });
}

function historyChanges(before: Sample, after: Sample) {
  const old: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  const ignored = new Set(['history', 'version', 'round', 'id', 'number', 'creatorId', 'createdAt']);
  for (const key of Object.keys(after) as (keyof Sample)[]) {
    if (!ignored.has(key) && JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      old[key] = before[key] ?? null;
      next[key] = after[key] ?? null;
    }
  }
  return { before: old, after: next };
}

export function createSampleStore(db: Database.Database, lookup: SampleLookup, now = () => new Date(),
  productLookup: SampleProductLookup = () => undefined, staff: () => SampleActor[] = () => []) {
  installSampleSearch(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS samples (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS samples_creator ON samples(json_extract(body,'$.creatorId'));
    CREATE INDEX IF NOT EXISTS samples_status ON samples(json_extract(body,'$.status'));
    CREATE TABLE IF NOT EXISTS sample_config (id INTEGER PRIMARY KEY CHECK (id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sample_config_events (actor TEXT NOT NULL, at TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sample_request_drafts (owner TEXT PRIMARY KEY, id TEXT NOT NULL, body TEXT NOT NULL);
  `);
  const tasks = createSampleTasks(db, staff, now);
  const attachments = createSampleAttachments(db);
  const read = db.prepare('SELECT body FROM samples WHERE id=?');
  const write = db.prepare('UPDATE samples SET body=? WHERE id=?');

  function getDraft(actor: SampleActor): SampleDraft | null {
    if (!sampleAccess(actor)) fail(403, '无权查看样品草稿');
    const row = db.prepare('SELECT body FROM sample_request_drafts WHERE owner=?').get(actor.id) as { body: string } | undefined;
    return row ? JSON.parse(row.body) as SampleDraft : null;
  }

  const saveDraft = db.transaction((actor: SampleActor, input: unknown) => {
    const body = obj(input);
    const current = getDraft(actor);
    const expectedId = optional(body.expectedId, '草稿版本', 120);
    if (current?.id !== expectedId) fail(409, '草稿已在其他页面更新，请重新打开草稿后再保存');
    const request = obj(body.request);
    const { recipient, items, ...fields } = request;
    if (!Array.isArray(items) || items.length > 40) fail(400, '草稿最多可保存 40 项样品');
    const validTextFields = (values: Record<string, unknown>) => Object.values(values).every(value => value == null || typeof value === 'string');
    if (!validTextFields(fields) || !validTextFields(obj(recipient)) || items.some(item => {
      const { quantity, ...values } = obj(item);
      return (quantity != null && typeof quantity !== 'number') || !validTextFields(values);
    })) fail(400, '草稿字段格式无效');
    const draft: SampleDraft = {
      id: randomUUID(), request: request as unknown as SampleRequest,
      sourceNumber: optional(body.sourceNumber, '来源单号', 120), text: optional(body.text, '需求原文', 6000),
    };
    const stored = JSON.stringify(draft);
    if (Buffer.byteLength(stored) > 128 * 1024) fail(400, '草稿内容过长');
    db.prepare('INSERT OR REPLACE INTO sample_request_drafts VALUES (?, ?, ?)').run(actor.id, draft.id, stored);
    return draft;
  }).immediate;

  function load(user: SampleActor, id: string) {
    const record = read.get(id) as { body: string } | undefined;
    const sample = record && JSON.parse(record.body) as Sample;
    if (!sample || !canRead(user, sample)) fail(404, '样品单不存在');
    return sample;
  }

  function notificationActor(id: string, generation: string) {
    const record = read.get(id) as { body: string } | undefined;
    const sample = record && JSON.parse(record.body) as Sample;
    return sample?.history.find(entry => entry.version === Number(generation.split(':')[1]))?.actorId;
  }

  function configuration(): SampleConfig | null {
    const value = db.prepare('SELECT body FROM sample_config WHERE id=1').get() as { body: string } | undefined;
    return value ? JSON.parse(value.body) as SampleConfig : null;
  }

  const configure = db.transaction((actor: SampleActor, input: unknown) => {
    if (!sampleAccess(actor) || actor.role !== 'admin') fail(403, '仅管理员可配置样品流程');
    const body = obj(input);
    const intakeId = eligibleEngineer(lookup, body.intakeId, '默认接单人');
    const reviewerId = eligibleEngineer(lookup, body.reviewerId, '主审核人');
    if (!Array.isArray(body.backupIds) || body.backupIds.length > 20) fail(400, '请选择有效的备用审核人');
    const backupIds = [...new Set(body.backupIds.map(id => eligibleEngineer(lookup, id, '备用审核人')))];
    if (backupIds.includes(reviewerId)) fail(400, '主审核人不能同时列为备用审核人');
    if (intakeId === reviewerId && !backupIds.length) fail(400, '默认接单人与主审核人相同时，请选择至少一位备用审核人');
    const config = { intakeId, reviewerId, backupIds };
    db.prepare('INSERT OR REPLACE INTO sample_config VALUES (1, ?)').run(JSON.stringify(config));
    db.prepare('INSERT INTO sample_config_events VALUES (?, ?, ?)').run(actor.id, now().toISOString(), JSON.stringify(config));
    return config;
  }).immediate;

  // Move legacy inspection tasks and their pending reminders together.
  db.transaction(() => {
    const rows = db.prepare("SELECT body FROM samples WHERE json_extract(body,'$.status')='pending_inspection'")
      .all() as { body: string }[];
    if (!rows.length) return;
    const config = configuration();
    const at = now().toISOString();
    for (const { body } of rows) {
      const sample = JSON.parse(body) as Sample;
      const signed = sample.history.some(entry => entry.round === sample.round &&
        entry.signature === 'production' && entry.actorId === sample.makerId);
      sample.status = signed ? 'pending_review' : 'pending_production';
      sample.reviewerId = selectSampleReviewer(sample, config, lookup);
      sample.version++;
      write.run(JSON.stringify(sample), sample.id);
      tasks.sync(sample, at);
    }
  }).immediate();

  function insertSample(sample: Sample, actor: SampleActor, action: 'create' | 'engineeringRegister', note?: string) {
    const seq = db.prepare("INSERT INTO samples (id, body) VALUES (?, '{}')").run(sample.id).lastInsertRowid;
    sample.number = 'YP-' + formatShanghaiDate(new Date(sample.createdAt)).replaceAll('-', '') + '-' + String(seq).padStart(4, '0');
    sample.history.push({ action, actorId: actor.id, actorName: signatureName(actor),
      version: 1, round: 1, at: sample.createdAt, note });
    write.run(JSON.stringify(sample), sample.id);
  }

  function signatureName(actor: SampleActor) {
    return lookup(actor.id)?.name?.trim() || personName(actor) || actor.id;
  }

  function registrationNoteOf(sample: Sample) {
    return sample.history.some(h => h.action === 'editRegistration')
      ? sample.registrationNote : sample.history.find(h => h.action === 'engineeringRegister')?.note;
  }

  function registrationFields(body: Record<string, unknown>, today: string, previous?: Sample) {
    const shippedOn = sampleShippedOn(body.shippedOn, today, true);
    const tracking = sampleTracking(body, previous?.business, 'registration');
    const salesId = optional(body.salesId, '跟单负责人', 120);
    if (salesId && salesId !== previous?.salesId && !sampleSales(lookup(salesId))) fail(400, '请选择有样品业务权限的跟单负责人');
    const items = resolveSampleItems(sampleItems(body.items, false), productLookup);
    const rows = body.items as unknown[];
    items.forEach((item, index) => {
      const actual = optional(obj(rows[index]).actualTorque, '实际扭矩', 80);
      if (isRandomTorque(item.requestedTorque) && !validMeasurement(actual)) {
        fail(400, '第 ' + (index + 1) + ' 项为随机扭矩，请填写实际扭矩和单位');
      }
      if (actual) item.actualTorque = actual;
    });
    const recipient = sampleRecipient(body.recipient);
    if (previous) recipient.email = previous.recipient.email;
    return { shippedOn, salesId, items, customer: optional(body.customer, '客户名称'), recipient,
      registrationNote: optional(body.note, '工程备注', 2000), business: { ...previous?.business, ...tracking } };
  }

  const registerShipment = db.transaction((actor: SampleActor, input: unknown) => {
    if (!sampleEngineer(actor) && !sampleAdmin(actor)) fail(403, '仅样品工程人员和管理员可以登记工程寄样');
    const createdAt = now();
    const sample: Sample = {
      id: randomUUID(), number: '', version: 1, round: 1, status: 'completed', engineeringRegistration: true,
      createdAt: createdAt.toISOString(), creatorId: actor.id, history: [], attachments: [],
      ...registrationFields(obj(input), formatShanghaiDate(createdAt)),
    };
    insertSample(sample, actor, 'engineeringRegister', sample.registrationNote);
    return detail(actor, sample.id);
  }).immediate;

  const create = db.transaction((actor: SampleActor, input: unknown) => {
    if (!sampleAccess(actor)) fail(403, '无权发起样品');
    const config = configuration();
    if (!config) fail(409, '请管理员先选择默认接单人并保存样品流程设置');
    if (!sampleEngineer(lookup(config.intakeId))) fail(409, '样品接单／制作人暂不可用，请联系管理员');
    const body = obj(input);
    const draftId = optional(body.draftId, '草稿版本', 120);
    if (draftId && getDraft(actor)?.id !== draftId) fail(409, '草稿已更新或已提交，请重新打开草稿');
    const sourceId = optional(body.sourceId, '来源样品单', 120);
    const source = sourceId ? load(actor, sourceId) : undefined;
    if (source && source.status !== 'shipped' && source.status !== 'completed') fail(400, '请关联已出货的样品单');
    const originalOwner = source?.salesId && sampleSales(lookup(source.salesId)) ? source.salesId : undefined;
    const salesId = optional(body.salesId, '跟单负责人', 120) ?? originalOwner ?? (sampleSales(actor) ? actor.id : '');
    if (!sampleSales(lookup(salesId))) fail(400, '请选择有样品业务权限的跟单负责人');
    const sample: Sample = {
      id: randomUUID(), number: '', version: 1, round: 1, status: 'pending_production',
      createdAt: now().toISOString(), creatorId: actor.id, intakeId: config.intakeId, makerId: config.intakeId, salesId, sourceId,
      customer: optional(body.customer ?? source?.customer, '客户名称') ?? fail(400, '请填写客户名称'),
      project: optional(body.project ?? source?.project, '客户项目号', 120),
      reason: optional(body.reason ?? source?.reason, '送样原因', 500) ?? '客户送样', ...sampleSchedule(body, formatShanghaiDate(now())),
      recipient: sampleRecipient(source ? { ...source.recipient, ...obj(body.recipient ?? {}) } : body.recipient, true),
      items: resolveSampleItems(sampleItems(body.items ?? source?.items, false), productLookup),
      history: [], attachments: [], business: {},
    };
    assignSampleReviewer(sample, config, lookup);
    if (source) copyResendParameters(sample, source, body.items);
    insertSample(sample, actor, 'create');
    tasks.sync(sample, sample.createdAt);
    if (draftId) db.prepare('DELETE FROM sample_request_drafts WHERE owner=? AND id=?').run(actor.id, draftId);
    return detail(actor, sample.id);
  }).immediate;

  const act = db.transaction((actor: SampleActor, id: string, input: unknown) => {
    const sample = load(actor, id);
    const body = obj(input);
    if (sample.version !== body.version) fail(409, '样品单已更新，请刷新后再操作');
    const action = body.action as SampleAction;
    if (!actionsFor(sample, actor).includes(action)) fail(403, '当前人员或环节无权执行此操作');
    const at = now().toISOString();
    const today = formatShanghaiDate(new Date(at));
    if (action === 'editShipment' || action === 'editRegistration') {
      if (action === 'editRegistration') sample.registrationNote = registrationNoteOf(sample);
      const before = structuredClone(sample);
      let note: string | undefined;
      if (action === 'editShipment') note = editShippedSample(sample, actor, body, today, productLookup);
      else Object.assign(sample, registrationFields(body, today, sample));
      const changes = historyChanges(before, sample);
      const fields = Object.keys(changes.after);
      if (!fields.length) fail(400, '寄样信息没有变化');
      if (action === 'editShipment' && fields.includes('business')) {
        changes.before.business = { carrier: before.business.carrier, trackingNo: before.business.trackingNo };
        changes.after.business = { carrier: sample.business.carrier, trackingNo: sample.business.trackingNo };
      }
      sample.history.push({ action, actorId: actor.id, actorName: signatureName(actor), at,
        version: ++sample.version, round: sample.round, note, fields, changes });
      write.run(JSON.stringify(sample), id);
      return detail(actor, id);
    }
    const config = configuration();
    if (!config) fail(409, '样品流程尚未配置');
    const before = structuredClone(sample);
    const outcome = applySampleAction(sample, actor, action, body, config, lookup, productLookup, today);
    if (action === 'finishProduction') sample.attachments.push(...attachments.add(id, sample.round, body.uploads));
    const changes = historyChanges(before, sample);
    const version = ++sample.version;
    sample.history.push({ action, actorId: actor.id, actorName: signatureName(actor), at, version,
      round: outcome.round, note: outcome.note, signature: outcome.signature, followUp: outcome.followUp,
      fields: Object.keys(changes.after), changes });
    write.run(JSON.stringify(sample), id);
    tasks.sync(sample, at);
    return detail(actor, id);
  }).immediate;

  function detail(actor: SampleActor, id: string): SampleDetail {
    const sample = load(actor, id);
    const engineering = engineeringView(actor);
    const task = tasks.get(id);
    const { business, recipient, history, registrationNote, attachments: files, ...common } = sample;
    const accounts = new Map<string, ReturnType<SampleLookup>>();
    function account(userId: string) {
      if (!accounts.has(userId)) accounts.set(userId, lookup(userId));
      return accounts.get(userId);
    }
    const visibleHistory = sampleHistory(actor, history).map(entry => {
      const user = account(entry.actorId);
      const realName = user?.name?.trim();
      if (realName && (!entry.actorName || entry.actorName === entry.actorId || entry.actorName === user?.username)) {
        return { ...entry, actorName: realName };
      }
      return entry;
    });
    const actions = actionsFor(sample, actor);
    const reviewCandidates = actions.includes('reassignReview')
      ? staff().filter(user => canTakeOverSampleReview(sample, user))
        .map(user => ({ id: user.id, name: personName(user) ?? user.id }))
        .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
      : [];
    const people = [...new Set([sample.creatorId, sample.intakeId, sample.salesId, sample.makerId, sample.inspectorId, sample.reviewerId])]
      .flatMap(userId => userId ? [{ id: userId, name: personName(account(userId)) ?? userId }] : []);
    return {
      ...(sample.engineeringRegistration && (engineering || actions.includes('editRegistration')) && {
        registrationNote: registrationNote ?? registrationNoteOf(sample),
      }),
      ...(actions.includes('editRegistration') && { carrier: business.carrier, registrationTrackingNo: business.trackingNo }),
      ...(actions.includes('correctShipment') && { carrier: business.carrier, trackingNo: business.trackingNo }),
      ...common, lots: sampleLots(sample), items: engineering ? sample.items : sampleItems(sample.items, false).map((item, index) =>
        canReadSampleBusiness(actor) ? { ...item, actualTorque: sample.items[index].actualTorque } : item),
      recipient: canReadSampleBusiness(actor) ? recipient : sharedRecipient(recipient),
      ...(canReadSampleBusiness(actor) ? { business, followUps: followUpRecords(visibleHistory) } : {}),
      owner: task ? personName(account(task.userId)) ?? task.userId : undefined,
      overdue: Boolean(task?.dueOn && task.dueOn < formatShanghaiDate(now())),
      history: visibleHistory, attachments: engineering ? files : [],
      actions, people, reviewCandidates,
      ...(sampleAdmin(actor) ? { reassignTargets: reassignableSampleRoles(sample.status) } : {}),
    };
  }

  function list(actor: SampleActor, query: SampleQuery) {
    if (!sampleAccess(actor) || query.view === 'sales' && !canReadSampleBusiness(actor) ||
      query.view === 'engineering' && !engineeringView(actor)) fail(403, '无权查看该样品清单');
    const where = ['1=1'];
    const params: Record<string, string | number> = {};
    const filter = (sql: string, name: string, value?: string) => {
      if (value) { where.push(sql); params[name] = value; }
    };
    if (query.view === 'mine') filter("json_extract(s.body,'$.creatorId')=@actor", 'actor', actor.id);
    if (query.pending) {
      filter('t.userId=@pending', 'pending', actor.id);
      filter('t.key IN (SELECT value FROM json_each(@taskKeys))', 'taskKeys',
        JSON.stringify(Object.keys(SAMPLE_STATUS).filter(key => taskAllowed(key as SampleStatus, actor))));
    }
    const owner = query.view === 'sales' ? "json_extract(s.body,'$.salesId')" : 't.userId';
    filter(owner + '=@owner', 'owner', query.owner);
    if (query.origin === 'registration' || query.origin === 'request') {
      where.push("COALESCE(json_extract(s.body,'$.engineeringRegistration'),0)=@registration");
      params.registration = Number(query.origin === 'registration');
    }
    if (query.customer) {
      where.push('sample_matches(s.body,@customer,@sales,@engineering)');
      Object.assign(params, { customer: query.customer, sales: Number(canReadSampleBusiness(actor)),
        engineering: Number(engineeringView(actor)) });
    }
    filter("instr(lower(json_extract(s.body,'$.project')),lower(@project))>0", 'project', query.project);
    filter(`EXISTS (SELECT 1 FROM json_each(s.body,'$.items') i
      WHERE instr(lower(json_extract(i.value,'$.model')),lower(@model))>0
        OR instr(lower(json_extract(i.value,'$.productNumber')),lower(@model))>0
        ${query.view === 'engineering' ? "OR instr(lower(json_extract(i.value,'$.actualModel')),lower(@model))>0" : ''})`, 'model', query.model);
    if (query.status) {
      if (Object.hasOwn(SAMPLE_STAGE_LABELS, query.status)) {
        filter("json_extract(s.body,'$.status') IN (SELECT value FROM json_each(@stages))", 'stages',
          JSON.stringify(Object.keys(SAMPLE_STAGES).filter(key => SAMPLE_STAGES[key as SampleStatus] === query.status)));
      } else if (query.status === 'completed') {
        where.push("json_extract(s.body,'$.status')='completed' AND COALESCE(json_extract(s.body,'$.engineeringRegistration'),0)=0");
      } else if (query.status === 'shipped') {
        where.push("(json_extract(s.body,'$.status')='shipped' OR (json_extract(s.body,'$.status')='completed' AND json_extract(s.body,'$.engineeringRegistration')=1))");
      } else {
        if (!Object.hasOwn(SAMPLE_STATUS, query.status)) fail(400, '无效的样品状态');
        filter("json_extract(s.body,'$.status')=@status", 'status', query.status);
      }
    }
    const date = query.date === 'shipped' ? "json_extract(s.body,'$.shippedOn')" :
      query.date === 'due' ? "json_extract(s.body,'$.dueOn')" : "date(json_extract(s.body,'$.createdAt'),'+8 hours')";
    filter(date + '>=@from', 'from', sampleDate(query.from, '开始日期'));
    filter(date + '<=@to', 'to', sampleDate(query.to, '结束日期'));
    const from = ' FROM samples s LEFT JOIN sample_tasks t ON t.sampleId=s.id WHERE ' + where.join(' AND ');
    const { total } = db.prepare('SELECT count(*) AS total' + from).get(params) as { total: number };
    const limit = query.pageSize ?? 50;
    const rows = db.prepare(`SELECT s.body, ${owner} AS ownerId, t.dueOn AS taskDue, t.userId AS taskUserId, t.key AS taskKey
      ${from} ORDER BY s.seq DESC LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset: (query.page - 1) * limit }) as
      { body: string; ownerId: string | null; taskDue: string | null; taskUserId: string | null; taskKey: SampleStatus | null }[];
    const names = new Map<string, string>();
    const today = formatShanghaiDate(now());
    return { total, rows: rows.map(({ ownerId, taskDue, taskUserId, taskKey, body }): SampleListRow => {
      if (ownerId && !names.has(ownerId)) names.set(ownerId, personName(lookup(ownerId)) ?? ownerId);
      const sample = JSON.parse(body) as Sample;
      const { id, number, customer, project, status, createdAt, dueOn, shippedOn, engineeringRegistration } = sample;
      const showMeasurement = engineeringView(actor) || canReadSampleBusiness(actor);
      const itemSummaries = sample.items.map(({ model, requestedTorque, spec, quantity, actualTorque }) =>
        ({ model, requestedTorque, spec, quantity, ...(showMeasurement && actualTorque && { actualTorque }) }));
      return { id, number, customer, contact: sharedRecipient(sample.recipient ?? {}), project, status, createdAt, dueOn, shippedOn, engineeringRegistration,
        ...(showMeasurement && (status === 'shipped' || status === 'completed') && { carrier: sample.business?.carrier, trackingNo: sample.business?.trackingNo }),
        actions: actionsFor(sample, actor),
        myTask: Boolean(taskKey && taskUserId === actor.id && taskAllowed(taskKey, actor)),
        models: itemSummaries.map(item => item.model), itemSummaries, owner: ownerId ? names.get(ownerId) : undefined,
        overdue: Boolean(taskDue && taskDue < today) };
    }) };
  }

  function options(users: SampleActor[]): SampleOptions {
    const people = (predicate: (user: SampleActor) => boolean) => users.filter(predicate)
      .map(actor => ({ id: actor.id, name: personName(actor) ?? actor.id })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return { sales: people(sampleSales), engineers: people(user => sampleEngineer(user) || sampleAdmin(user)) };
  }

  return {
    transferProduction(actor: SampleActor, id: string, version: number, from: string, to: string, note: string) {
      const sample = load(actor, id);
      if (!sampleAdmin(actor) || !['pending_intake','pending_production','in_production'].includes(sample.status)
        || sample.version !== version || ![sample.intakeId,sample.makerId].includes(from)) fail(409,'接单或制作岗位已变化');
      eligibleEngineer(lookup, to, '接手人员');
      const before = structuredClone(sample);
      const at = now().toISOString();
      if (sample.intakeId === from) sample.intakeId = to;
      if (sample.makerId === from) {
        sample.makerId = to;
        const config = configuration();
        if (!config) fail(409,'请先配置样品流程');
        assignSampleReviewer(sample, config, lookup);
      }
      const fields = (['intakeId','makerId','reviewerId'] as const).filter(key=>before[key]!==sample[key]);
      sample.history.push({action:'reassign',actorId:actor.id,actorName:signatureName(actor),at,
        version:++sample.version,round:sample.round,note,fields,changes:historyChanges(before,sample)});
      write.run(JSON.stringify(sample),id);
      tasks.sync(sample,at);
    },
    transferFutureReviewer(actor: SampleActor, id: string, version: number, reviewerId: string, note: string) {
      const sample = load(actor, id);
      if (!sampleAdmin(actor) || !['pending_intake','pending_production','in_production'].includes(sample.status)
        || sample.version !== version || !canTakeOverSampleReview(sample, lookup(reviewerId))) fail(409, '预设审核人无法交接');
      const before = structuredClone(sample);
      sample.reviewerId = reviewerId;
      sample.history.push({ action: 'reassignReview', actorId: actor.id, actorName: signatureName(actor), at: now().toISOString(),
        version: ++sample.version, round: sample.round, note, fields: ['reviewerId'], changes: historyChanges(before, sample) });
      write.run(JSON.stringify(sample), id);
    },
    db, create, registerShipment, act, detail, list, options, configuration, configure, tasks, notificationActor, getDraft, saveDraft,
    pending: (actor: SampleActor, view?: NotificationWindow) => tasks.pending(actor, now(), view),
    attachment(actor: SampleActor, id: string, fileId: string) {
      const sample = load(actor, id);
      const file = engineeringView(actor) && sample.attachments.find(item => item.id === fileId);
      if (!file) fail(404, '附件不存在');
      return { file, bytes: attachments.get(id, fileId) };
    },
  };
}
