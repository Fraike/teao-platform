import type { NotificationWindow } from './notification-window.ts';
import type Database from 'better-sqlite3';
import { formatShanghaiDate } from '../config.js';
import { INVENTORY_COUNT_PATH, INVENTORY_COUNT_PERMISSION } from '../shared/inventory-count-access.ts';
import { fail, field, obj } from './engineering-change-rules.ts';
import { inventoryCountPeriod, quantityMicros, reconcileInventory, selectInventoryItems } from './inventory-count-rules.ts';
import { inventoryCountNeedsAnalysis } from '../shared/inventory-count-tolerance.ts';
import type { StockSnapshot } from './assembly-scheduling-sync.ts';
import type { InventoryCountConfig, InventoryCountItem, InventoryCountState, InventoryCountTask } from '../../src/types/inventoryCount.ts';

export interface CountActor { id: string; name?: string; username?: string; status: string; role: string; permissions?: string[]; wecomUserid?: string }
export const inventoryCountEligible = (user?: CountActor | null) => user?.status === 'active' &&
  (user.role === 'admin' || user.permissions?.includes(INVENTORY_COUNT_PERMISSION));
interface Notice { month: string; kind: string }
const countPersonName = (actor: CountActor) => actor.name?.trim() || actor.username || actor.id;

// Older records only stored a label. Leave ambiguous labels and system events untouched.
export function countDisplayHistory(task: InventoryCountTask, accounts: CountActor[]) {
  const labels = new Map<string, string | null>();
  for (const user of accounts) {
    const name = countPersonName(user);
    for (const label of [user.id, user.username, name]) {
      if (label) labels.set(label, labels.has(label) && labels.get(label) !== name ? null : name);
    }
  }
  return { ...task, history: task.history.map(row => row.actor === '系统' || row.actorId ? row :
    { ...row, actor: labels.get(row.actor) || row.actor }) };
}

interface CountOptions {
  readStock: (mode: "sample" | "compare") => Promise<StockSnapshot>;
  lookup: (id: string) => CountActor | null | undefined;
  assignee: () => CountActor | undefined;
  restDay: (day: string) => boolean;
  now?: () => Date;
}

export function createInventoryCountStore(db: Database.Database, { readStock, lookup, assignee, restDay, now = () => new Date() }: CountOptions) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_count_tasks (month TEXT PRIMARY KEY, version INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inventory_count_settings (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inventory_count_attempts (month TEXT PRIMARY KEY, at TEXT NOT NULL, error TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inventory_count_notices (month TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(month,kind));
  `);
  if (!(db.pragma('table_info(inventory_count_notices)') as { name: string }[]).some(column => column.name === 'claimedAt')) {
    db.exec('ALTER TABLE inventory_count_notices ADD COLUMN claimedAt TEXT');
  }
  const read = db.prepare('SELECT body FROM inventory_count_tasks WHERE month=?');
  const all = db.prepare('SELECT body FROM inventory_count_tasks ORDER BY month DESC');
  const put = db.prepare('UPDATE inventory_count_tasks SET body=?,version=? WHERE month=? AND version=?');
  const notice = db.prepare('INSERT OR IGNORE INTO inventory_count_notices (month,kind,status) VALUES (?,?,?)');
  const parse = ({ body }: { body: string }) => JSON.parse(body) as InventoryCountTask;
  const get = (month: string) => { const row = read.get(month) as { body: string } | undefined; return row && parse(row); };
  const rows = () => (all.all() as { body: string }[]).map(parse);
  const monthNow = () => formatShanghaiDate(now()).slice(0, 7);
  const settings = () => {
    const row = db.prepare('SELECT body FROM inventory_count_settings WHERE id=1').get() as { body: string } | undefined;
    return row ? JSON.parse(row.body) as InventoryCountConfig : null;
  };
  const defaultAssignee = (config = settings()) => config?.assigneeId ? lookup(config.assigneeId) : assignee();
  const attempt = () => db.prepare('SELECT at,error FROM inventory_count_attempts WHERE month=?').get(monthNow()) as
    { at: string; error: string } | undefined;
  const addEvent = (task: InventoryCountTask, actor: CountActor, action: string) => {
    const name = lookup(actor.id)?.name?.trim() || countPersonName(actor);
    task.history.push({ at: now().toISOString(), actorId: actor.id, actor: name, action });
  };

  function configure(actor: CountActor, input: unknown) {
    if (actor.role !== 'admin') fail(403, '无权配置库存盘点');
    const body = obj(input);
    const finishedWarehouseId = field(body.finishedWarehouseId, '成品仓', 120);
    const semiWarehouseId = field(body.semiWarehouseId, '半成品仓', 120);
    if (finishedWarehouseId === semiWarehouseId || typeof body.enabled !== 'boolean') fail(400, '请选择两个不同的金蝶仓库');
    const assigneeId = body.assigneeId === undefined ? settings()?.assigneeId : field(body.assigneeId, '默认盘点人', 120);
    const candidate = assigneeId ? lookup(assigneeId) : assignee();
    if (assigneeId && !inventoryCountEligible(candidate) && (body.enabled || assigneeId !== settings()?.assigneeId)) {
      fail(409, '请选择在职且有库存盘点权限的账号');
    }
    if (body.enabled && (!inventoryCountEligible(candidate) || !candidate?.wecomUserid)) {
      fail(409, '请先确认默认盘点人的库存盘点权限和企业微信绑定');
    }
    const config = { finishedWarehouseId, semiWarehouseId, enabled: body.enabled, assigneeId };
    db.prepare('INSERT OR REPLACE INTO inventory_count_settings VALUES (1,?)').run(JSON.stringify(config));
    return config;
  }

  function detail(actor: CountActor, month: string) {
    const task = get(month);
    if (!task || !inventoryCountEligible(actor) || (actor.role !== 'admin' && actor.id !== task.assigneeId)) fail(404, '找不到库存盘点任务');
    return task;
  }

  function list(actor: CountActor, filters: { month?: string; state?: string; code?: string; page: number }) {
    if (!inventoryCountEligible(actor)) fail(403, '无权查看库存盘点');
    const keyword = filters.code?.toLowerCase();
    const matched = rows().filter(task => (actor.role === 'admin' || task.assigneeId === actor.id) &&
      (!filters.month || task.month === filters.month) && (!filters.state || task.state === filters.state) &&
      (!keyword || task.items.some(item => item.code.toLowerCase().includes(keyword))));
    return { total: matched.length, rows: matched.slice((filters.page - 1) * 30, filters.page * 30).map(task => {
      const { month, dueOn, createdAt, assigneeName, state, matched, tolerated, surplus, shortage } = task;
      return { month, dueOn, createdAt, assigneeName, state, matched, tolerated, surplus, shortage };
    }) };
  }

  function writable(actor: CountActor, month: string, version: unknown, state: InventoryCountState) {
    const task = detail(actor, month);
    if (task.assigneeId !== actor.id) fail(403, '请由当前盘点负责人本人操作');
    if (task.state !== state || task.version !== version) fail(409, '任务已更新，请刷新后重试');
    return task;
  }

  function save(task: InventoryCountTask, actor: CountActor, action: string) {
    addEvent(task, actor, action);
    const previous = task.version++;
    if (put.run(JSON.stringify(task), task.version, task.month, previous).changes !== 1) fail(409, '任务已更新，请刷新后重试');
    return task;
  }

  function updateDraft(actor: CountActor, month: string, input: unknown) {
    const body = obj(input);
    const task = writable(actor, month, body.version, 'counting');
    const values = obj(body.counts);
    if (Object.keys(values).some(id => !task.items.some(item => item.id === id))) fail(400, '存在不属于该盘点单的料号');
    for (const item of task.items) {
      if (!Object.hasOwn(values, item.id)) continue;
      const value = values[item.id];
      if (value !== null && (typeof value !== 'number' || value < 0)) fail(400, '实盘数量必须为非负数');
      if (value !== null) quantityMicros(value as number);
      if (item.counted !== (value ?? undefined)) {
        item.counted = (value ?? undefined) as number | undefined;
        item.countedAt = value === null ? undefined : now().toISOString();
      }
    }
    return save(task, actor, '保存实盘草稿');
  }

  const activeSubmissions = new Set<string>();
  async function submit(actor: CountActor, month: string, input: unknown) {
    const { version } = obj(input);
    const task = writable(actor, month, version, 'counting');
    if (task.items.some(item => item.counted === undefined)) fail(400, '请填写所有明细的实盘数量');
    if (activeSubmissions.has(month)) fail(409, '正在读取金蝶实存，请稍候');
    activeSubmissions.add(month);
    try {
      let snapshot: StockSnapshot;
      try { snapshot = await readStock('compare'); } catch { fail(502, '金蝶库存读取失败，实盘草稿已保留，请重试'); }
      const live = lookup(actor.id);
      if (!inventoryCountEligible(live)) fail(403, '库存盘点权限已失效');
      const current = writable(live!, month, version, 'counting');
      current.items = reconcileInventory(current.items, snapshot);
      current.bookAt = snapshot.at;
      current.submittedAt = now().toISOString();
      current.matched = current.items.filter(item => item.difference === 0).length;
      const exceptions = current.items.filter(inventoryCountNeedsAnalysis);
      current.surplus = exceptions.filter(item => item.difference! > 0).length;
      current.shortage = exceptions.length - current.surplus;
      current.tolerated = current.items.length - current.matched - exceptions.length;
      current.state = exceptions.length ? 'analysis' : 'completed';
      return save(current, live!, '提交实盘并对账');
    } finally { activeSubmissions.delete(month); }
  }

  function analysis(actor: CountActor, month: string, input: unknown) {
    const body = obj(input);
    const task = writable(actor, month, body.version, 'analysis');
    const values = obj(body.entries);
    for (const item of task.items.filter(inventoryCountNeedsAnalysis)) {
      const entry = obj(values[item.id]);
      item.reason = field(entry.reason, '差异原因', 500);
      item.resolution = field(entry.resolution, '处理说明', 1000);
    }
    task.state = 'completed';
    return save(task, actor, '保存差异分析并结案');
  }

  const reassign = db.transaction((actor: CountActor, month: string, input: unknown) => {
    if (actor.role !== 'admin') fail(403, '无权改派盘点任务');
    const task = detail(actor, month), body = obj(input);
    if (task.state === 'completed' || task.version !== body.version) fail(409, '任务已完成或已更新，请刷新后重试');
    const id = field(body.assigneeId, '新盘点人', 120);
    const reason = field(body.reason, '改派原因', 500);
    const target = lookup(id);
    if (!target || !inventoryCountEligible(target) || id === task.assigneeId) fail(400, '请选择另一位有库存盘点权限的在职人员');
    const previous = task.assigneeName;
    task.assigneeId = id;
    task.assigneeName = countPersonName(target);
    task.assignmentRevision = (task.assignmentRevision ?? 0) + 1;
    const updated = save(task, actor, '改派盘点人：' + previous + ' → ' + task.assigneeName + '。原因：' + reason);
    db.prepare("UPDATE inventory_count_notices SET status='cancelled' WHERE month=? AND status IN ('pending','claimed')").run(month);
    notice.run(month, 'reassigned:' + task.assignmentRevision, 'pending');
    return updated;
  }).immediate;

  const insert = db.transaction((task: InventoryCountTask) => {
    const inserted = db.prepare('INSERT OR IGNORE INTO inventory_count_tasks VALUES (?,?,?)')
      .run(task.month, task.version, JSON.stringify(task)).changes;
    if (inserted) notice.run(task.month, 'assigned', 'pending');
    return get(task.month)!;
  }).immediate;
  let generating: Promise<InventoryCountTask> | undefined;
  async function build(month: string) {
    try {
      const config = settings(), person = defaultAssignee(config);
      if (!config?.enabled) fail(409, '请先确认盘点仓库并启用月度调度');
      if (!inventoryCountEligible(person) || !person) fail(409, '默认盘点人账号尚未开通或暂不可用');
      const { dueOn } = inventoryCountPeriod(month, restDay);
      if (!dueOn) fail(409, '本月没有可用的截止工作日');
      let snapshot: StockSnapshot;
      try { snapshot = await readStock('sample'); } catch { fail(502, '金蝶库存读取失败，请重试生成'); }
      if (month !== monthNow() || JSON.stringify(settings()) !== JSON.stringify(config) || defaultAssignee()?.id !== person.id ||
        !inventoryCountEligible(lookup(person.id))) fail(409, '盘点设置或负责人已变化，请重新生成');
      const items = selectInventoryItems(snapshot, config) satisfies InventoryCountItem[];
      const at = now().toISOString();
      const task = insert({ month, dueOn, createdAt: at, assigneeId: person.id, assigneeName: countPersonName(person),
        state: 'counting', version: 1, items, matched: 0, surplus: 0, shortage: 0,
        history: [{ at, actor: '系统', action: '生成月度盘点任务' }] });
      db.prepare('DELETE FROM inventory_count_attempts WHERE month=?').run(month);
      return task;
    } catch (error) {
      const message = error instanceof Error && 'status' in error ? error.message : '任务生成失败，请重试';
      db.prepare('INSERT OR REPLACE INTO inventory_count_attempts VALUES (?,?,?)').run(month, now().toISOString(), message);
      if (error instanceof Error && 'status' in error) throw error;
      fail(500, message);
    }
  }

  async function generate() {
    const month = monthNow();
    const existing = get(month);
    if (existing) return existing;
    if (!generating) generating = build(month).finally(() => { generating = undefined; });
    return generating;
  }

  function queueDue(today: string) {
    for (const task of rows()) {
      if (task.dueOn === today && task.state !== 'completed' && formatShanghaiDate(new Date(task.createdAt)) < today) {
        notice.run(task.month, task.assignmentRevision ? 'due:' + task.assignmentRevision : 'due', 'pending');
      }
    }
  }
  const takeNotice = db.transaction(() => {
    const row = db.prepare("SELECT month,kind FROM inventory_count_notices WHERE status='pending' ORDER BY month,kind LIMIT 1")
      .get() as Notice | undefined;
    if (row) db.prepare("UPDATE inventory_count_notices SET status='claimed', claimedAt=? WHERE month=? AND kind=?")
      .run(now().toISOString(), row.month, row.kind);
    return row;
  }).immediate;

  function pending(actor: CountActor, view?: NotificationWindow) {
    const today = formatShanghaiDate(now());
    const tasks = inventoryCountEligible(actor) ? rows().filter(task => task.assigneeId === actor.id && task.state !== 'completed') : [];
    return { total: tasks.length, data: tasks.slice(0, view ? undefined : 20).map(task => ({
      ...(task.dueOn < today ? { overdue: true } : {}),
      id: 'inventory-count-' + task.month, type: 'inventory_count', time: task.createdAt,
      title: task.state === 'analysis' ? '库存盘点待分析' : '库存盘点待办',
      description: task.month + ' · 截止 ' + task.dueOn, link: INVENTORY_COUNT_PATH + '?task=' + task.month,
    })) };
  }

  function recoverNotices(before: string) {
    return db.prepare(`UPDATE inventory_count_notices SET status='uncertain'
      WHERE status='claimed' AND (claimedAt IS NULL OR claimedAt < ?) RETURNING month,kind`).all(before) as Notice[];
  }

  function noticeIsCurrent({ month, kind }: Notice) {
    const task = get(month);
    const revision = Number(kind.split(':')[1] ?? 0);
    return Boolean(task && task.state !== 'completed' && (task.assignmentRevision ?? 0) === revision);
  }

  return { configure, settings, defaultAssignee, attempt, detail, list, updateDraft, submit, analysis, reassign, generate, get,
    queueDue, takeNotice, recoverNotices, pending, noticeIsCurrent,
    delivery({ month, kind }: Notice) {
      return db.prepare('SELECT status FROM inventory_count_notices WHERE month=? AND kind=?').get(month, kind) as { status: string } | undefined;
    },
    retryDelivery: db.transaction((notice: Notice, status: string) => noticeIsCurrent(notice) && db.prepare(
      "UPDATE inventory_count_notices SET status='pending' WHERE month=? AND kind=? AND status=?")
      .run(notice.month, notice.kind, status).changes === 1).immediate,
    finishNotice: ({ month, kind }: Notice, status: string) => db.prepare(
      "UPDATE inventory_count_notices SET status=? WHERE month=? AND kind=? AND status='claimed'").run(status, month, kind) };
}
