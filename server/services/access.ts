import { createHash, randomUUID } from "node:crypto";
import {
  accountRole,
  canManageAccount,
  accessRows,
  effective,
  expanded,
  personal,
  personalChanges,
} from "../shared/access.ts";
import type { AccessAccount, AccessEdit, AccessGroup } from "../shared/access.ts";
import { departmentName, departmentPreset } from "./department-groups.ts";

const keys = new Set(accessRows.map((row) => row.key));
function check(ok: unknown, message = "无效的权限配置"): asserts ok {
  if (!ok) throw new Error(message);
}
function visible(user: AccessAccount) {
  const { id, name, username, role, status, permissions, access } = user;
  return { id, name, username, role, status, permissions, access };
}
export function accessState(
  accounts: AccessAccount[],
  definitions: AccessGroup[],
  departments = new Map<string, string>(),
) {
  const groups = definitions.map((g) => ({ ...g, department: departmentName(g.id) }));
  const users = accounts
    .filter((u) => u.status === "active" && (u.role === "user" || departments.has(u.id)))
    .map((u) => ({ ...visible(u), department: departments.get(u.id) }));
  const revision = createHash("sha256")
    .update(JSON.stringify([users, groups]))
    .digest("hex");
  return { users, groups, revision };
}
function configure(groups: AccessGroup[], edit: Extract<AccessEdit, { kind: "group" }>) {
  check(typeof edit.name === "string" && edit.name.trim() && edit.name.length <= 50, "请输入 1 至 50 字的组名");
  check(Array.isArray(edit.permissions) && edit.permissions.every((k) => keys.has(k) && !k.startsWith("access_")));
  const name = edit.name.trim();
  check(!groups.some((g) => g.id !== edit.groupId && g.name === name), "组名已存在");
  const group = { name, permissions: [...new Set(edit.permissions)] };
  if (edit.groupId === undefined) groups.push({ id: randomUUID(), ...group });
  else {
    const current = groups.find((g) => g.id === edit.groupId);
    check(current, "权限组不存在");
    Object.assign(current, group);
  }
}
// Copy defaults once. Roster changes and later template edits must never change this grant.
export function initializeDepartment(user: AccessAccount, groups: AccessGroup[], department?: string) {
  const group = departmentPreset(groups, department);
  if (user.role !== "user" || user.access) return;
  user.access = { allow: [], deny: [], groups: [], departmentPermissions: group ? [...group.permissions] : [] };
  user.permissions = ["access_v2", ...effective(user.access, groups)];
}

function adjust(user: AccessAccount, edit: AccessEdit, groups: AccessGroup[]) {
  const access = edit.kind === "personal" ? personalChanges(user, edit.changes) : personal(user);
  const taken: string[] = [];
  if (edit.kind === "join" || edit.kind === "leave") {
    const group = groups.find((g) => g.id === edit.groupId);
    check(group, "权限组不存在");
    if (edit.kind === "join" && !access.groups.includes(group.id)) {
      access.groups.push(group.id);
      taken.push(...access.allow.filter((k) => group.permissions.includes(k)));
      access.allow = access.allow.filter((k) => !taken.includes(k));
    }
    if (edit.kind === "leave") access.groups = access.groups.filter((id) => id !== group.id);
  }
  if (edit.kind === "applyDepartment") {
    const group = groups.find((g) => g.id === edit.groupId);
    check(group && departmentName(group.id), "请选择部门默认权限");
    access.departmentPermissions = [...group.permissions];
  }
  const before = expanded(user.permissions);
  const after = effective(access, groups).filter((key) => key !== "access_manage" && key !== "access_view");
  if (accountRole(user) === "manager") after.push("access_manage");
  user.access = access;
  user.permissions = ["access_v2", ...after];
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    taken,
    added: after.filter((k) => !before.includes(k)),
    removed: before.filter((k) => !after.includes(k)),
    kept: before.filter((k) => after.includes(k)),
  };
}

// Work only on a fresh file snapshot. The caller persists once, after all checks pass.
export function changeAccess(
  accounts: AccessAccount[],
  groups: AccessGroup[],
  actorId: string,
  edit: AccessEdit,
  revision: string,
  departments = new Map<string, string>(),
) {
  const actor = accounts.find((u) => u.id === actorId && u.status === "active");
  check(actor && accountRole(actor) !== "user", "没有权限管理权限");
  check(revision === accessState(accounts, groups, departments).revision, "配置已变化，请刷新后重新预览");
  check(edit && ["group", "join", "leave", "personal", "applyDepartment"].includes(edit.kind));
  let targets: AccessAccount[];
  if (edit.kind === "group") {
    configure(groups, edit);
    targets = accounts.filter((u) => edit.groupId && u.access?.groups.includes(edit.groupId));
  } else {
    check(Array.isArray(edit.ids) && edit.ids.length && edit.ids.every((id) => typeof id === "string"));
    const ids = new Set(edit.ids);
    targets = accounts.filter((u) => ids.has(u.id) && u.status === "active");
    check(targets.length === ids.size, "存在失效账号，请刷新");
    if (edit.kind === "applyDepartment") {
      const department = departmentName(edit.groupId);
      check(department && targets.every((u) => departments.get(u.id) === department), "请选择本部门成员");
    }
    if (edit.kind === "personal") {
      check(edit.changes && typeof edit.changes === "object" && Object.keys(edit.changes).length);
      for (const [key, value] of Object.entries(edit.changes)) {
        check(keys.has(key) && ["allow", "deny", "inherit"].includes(value));
        check(!key.startsWith("access_"), "请通过设置角色调整管理员");
      }
    }
  }
  check(
    targets.every((u) => u.role === "user" && canManageAccount(actor, u)),
    "不能调整自己或受保护的管理员账号，请检查所选人员和组成员",
  );
  return targets.map((user) => adjust(user, edit, groups));
}
