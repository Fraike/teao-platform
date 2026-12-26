import { accountRole } from "../shared/access.ts";
import { listWecomFailures } from "./wecom-delivery-alerts.ts";
import { initDB, listCategories, listPendingStandardNotifications } from "./standard-store.js";
import { listPasswordRecoveryRequests, listPendingRegistrations } from "./users.js";
import { standardNotificationIdentity } from "./standard-notification-identity.js";

initDB();

let listEngineeringPending = () => ({ total: 0, data: [] });
let listInventoryCountPending = () => ({ total: 0, data: [] });
export function registerInventoryCountPending(list) { listInventoryCountPending = list; }
let drawingPending = () => [];
export function registerDrawingPending(list) { drawingPending = list; }
let listSamplePending = () => ({ total: 0, data: [] });
export function registerEngineeringPending(list) {
  listEngineeringPending = list;
}
export function registerSamplePending(list) {
  listSamplePending = list;
}

const byTime = (a, b) => b.time.localeCompare(a.time) || a.id.localeCompare(b.id);

// 站内通知仅读取轻量 pending 索引，不加载标准详情或发送外部消息。
export function listNotificationsPage(user, view) {
  if (!user) return { total: 0, data: [] };
  const type = view?.type;
  const include = name => !type || type === name;
  const { total, items } = include('standard_review') || include('standard_retirement')
    ? listPendingStandardNotifications(user, view ? { view } : { limit: 20 }) : { total: 0, items: [] };
  const names = new Map(listCategories().map(category => [category.key, category.name]));
  const data = items.map((item) => {
    const identity = standardNotificationIdentity(item, { ...item, status: item.kind === 'retirement' ? 'published' : 'pending_review' }, names);
    return {
      id: item.kind === "retirement" ? `standard_retirement:${item.requestId}` : `standard_review:${item.id}`,
      type: item.kind === "retirement" ? "standard_retirement" : "standard_review",
      title: item.kind === "retirement" ? "申请停用待审核" : "产品标准待审核",
      ...(item.groupSize ? { groupSize: item.groupSize } : {}),
      description: identity.description,
      time: item.updatedAt || "",
      link: identity.link,
    };
  });
  const recoveries = include('password_recovery') && accountRole(user) !== "user" ? listPasswordRecoveryRequests(user).map(item => ({
    id: `password_recovery:${item.id}`, type: "password_recovery", title: "密码找回待审核",
    description: `${item.name} · ${item.username}`, time: item.requestedAt, link: "/admin",
  })) : [];
  const registrations = include('user_registration') && accountRole(user) !== "user" ? listPendingRegistrations().map(item => ({
    id: `user_registration:${item.id}`, type: "user_registration", title: "新用户待审核",
    description: `${item.name} · ${item.username}`, time: item.createdAt, link: "/admin",
  })) : [];
  const empty = { total: 0, data: [] };
  const changes = include('engineering_change') ? listEngineeringPending(user, view) : empty;
  const samples = include('sample') ? listSamplePending(user, view) : empty;
  const counts = include('inventory_count') ? listInventoryCountPending(user, view) : empty;
  const failures = include('wecom_delivery') ? listWecomFailures(user, undefined, view) : empty;
  const drawings = include("missing_drawing") ? drawingPending(user) : [];
  const local = [...drawings, ...registrations, ...recoveries, ...counts.data].sort(byTime);
  const rows = [...data, ...changes.data, ...samples.data, ...failures.data];
  if (type) {
    const page = local.filter(row => row.title === view.title).slice(view.offset, view.offset + 10);
    return { data: [...rows, ...page].filter(row => row.title === view.title) };
  }
  if (view === 'groups') {
    const groups = new Map();
    for (const row of local) {
      const key = JSON.stringify([row.type, row.title]);
      const group = groups.get(key);
      if (!group) groups.set(key, { ...row, groupSize: 1 });
      else {
        group.groupSize++;
        if (row.overdue) group.overdue = true;
      }
    }
    rows.push(...groups.values());
  } else rows.push(...local);
  return { total: total + drawings.length + recoveries.length + registrations.length + changes.total + samples.total + counts.total + failures.total,
    data: rows.sort(byTime).slice(0, view ? undefined : 20) };
}

// 保持旧调用方的数组返回值；同样限制为轻量首页。
export function listNotifications(user) {
  return listNotificationsPage(user).data;
}
