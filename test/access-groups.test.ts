import assert from "node:assert/strict";
import { test, beforeEach, after } from "node:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { accountRole, hasAccess } from "../server/shared/access.ts";
import type { AccessEdit } from "../server/shared/access.ts";

const directory = mkdtempSync(join(tmpdir(), "teao-access-"));
process.env.DATA_DIR = directory;
process.env.JWT_SECRET = randomUUID();
const { approveUser, setAccountRole, permissionSnapshot, editPermissions, getTokenSessionUser, disableUser } =
  await import("../server/services/users.js");
const path = join(directory, "users.json");
const ids = Array.from({ length: 20 }, (_, i) => "employee-" + i);
const session = { id: ids[0], iat: Date.now() / 1000, passwordVersion: 0 };
const active = (key: string) => hasAccess(getTokenSessionUser(session), key);
const save = (edit: AccessEdit, actor = "owner", revision = permissionSnapshot().revision) =>
  editPermissions(actor, { edit, revision }, true);
const group = async (name: string, permissions: string[]) => {
  assert.ok((await save({ kind: "group", name, permissions })).impact);
  return permissionSnapshot().groups.find((g) => g.name === name)!.id;
};
beforeEach(() => {
  const users = ["owner", ...ids].map((id) => ({
    id,
    username: id,
    name: id,
    role: id === "owner" ? "admin" : "user",
    status: "active",
    permissions: ["business", "tools"],
    passwordVersion: 0,
    wecomUserid: "",
  }));
  writeFileSync(path, JSON.stringify({ users }));
});
after(() => rmSync(directory, { recursive: true, force: true }));

test("approval separates blind counts from lookup and denies unmatched defaults", async () => {
  const data = JSON.parse(readFileSync(path, "utf8"));
  for (const user of data.users.slice(1, 5)) user.status = "pending";
  const old = permissionSnapshot().groups.find(g => g.id === "department-planning")!;
  data.groups = [{ id: old.id, name: old.name, permissions: [...old.permissions, "inventory_query"] }];
  writeFileSync(path, JSON.stringify(data));
  const roster = new Map([[ids[0], "生管部"], [ids[1], "总经办"], [ids[2], "未配置"]]);
  for (const id of ids.slice(0, 4)) {
    assert.ok((await approveUser(id, undefined, () => roster, "owner")).ok);
    const user = permissionSnapshot().users.find(u => u.id === id)!;
    assert.equal(hasAccess(user, "inventory_count"), id === ids[0] || id === ids[1]);
    assert.equal(hasAccess(user, "inventory_query"), false);
    if (id === ids[2] || id === ids[3]) assert.deepEqual(user.permissions, ["access_v2"]);
  }
  await save({ kind: "personal", ids: [ids[0]], changes: { inventory_query: "allow" } });
  assert.ok(active("inventory_query") && active("inventory_count"));
});

test("20 users: preview is read-only, overlaps transfer once and old sessions lose grants on exit", async () => {
  const groupId = await group("业务员", ["domestic", "inventory_query"]);
  const edit: AccessEdit = { kind: "join", ids, groupId };
  const before = readFileSync(path, "utf8");
  const result = await editPermissions("owner", { edit, revision: permissionSnapshot().revision }, false);
  assert.equal(result.impact.length, 20);
  assert.deepEqual(result.impact[0].taken.sort(), ["domestic"]);
  assert.deepEqual(result.impact[0].added, ["inventory_query"]);
  assert.equal(readFileSync(path, "utf8"), before);
  await save(edit);
  assert.ok(active("inventory_query"));
  assert.ok(active("cost"));
  assert.ok(permissionSnapshot().users.every((u) => u.permissions.includes("inventory_query")));
  await save({ kind: "leave", ids, groupId });
  assert.ok(!active("inventory_query") && !active("domestic"));
  assert.ok(active("cost") && active("international") && active("tools"));
});

test("shared access, personal ban, restore, group revocation, unrelated account write", async () => {
  const one = await group("甲", ["inventory_query"]);
  const two = await group("乙", ["inventory_query"]);
  for (const groupId of [one, two]) await save({ kind: "join", groupId, ids });
  await save({ kind: "leave", groupId: one, ids });
  assert.ok(active("inventory_query"));
  await save({ kind: "personal", ids, changes: { inventory_query: "deny", international: "deny" } });
  assert.ok(!active("inventory_query") && !active("international"));
  await save({ kind: "personal", ids, changes: { inventory_query: "inherit" } });
  assert.ok(active("inventory_query"));
  await disableUser("owner", ids[1]);
  assert.equal(permissionSnapshot().groups.length, 11);
  await save({ kind: "group", groupId: two, name: "乙", permissions: [] });
  assert.ok(!active("inventory_query"));
  assert.ok(!getTokenSessionUser({ ...session, id: ids[1] }));
});

test("delegation, protected accounts, stale revision and invalid inputs reject the entire batch", async () => {
  const edit: AccessEdit = {
    kind: "personal",
    ids: [ids[0]],
    changes: { access_view: "allow", access_manage: "allow" },
  };
  const rev = permissionSnapshot().revision;
  assert.ok((await save(edit, ids[1])).error);
  assert.ok((await save(edit)).error);
  assert.ok((await setAccountRole("owner", ids[0], { role: "manager", expectedRole: "user" })).ok);
  assert.ok((await save({ ...edit, changes: { tools: "allow" } }, "owner", rev)).error);
  const prior = readFileSync(path, "utf8");
  for (const target of [ids[0], "owner", "unknown"]) {
    assert.ok(
      (await save({ kind: "personal", ids: [ids[2], target], changes: { domestic: "deny" } }, ids[0])).error,
    );
  }
  assert.ok((await save({ ...edit, ids: [ids[2]] }, ids[0])).error);
  assert.ok((await save({ kind: "group", name: "越权", permissions: ["access_manage"] })).error);
  assert.ok((await save({ ...edit, changes: { admin: "allow" } })).error);
  assert.equal(readFileSync(path, "utf8"), prior);
  assert.ok((await save({ kind: "personal", ids: [ids[1]], changes: { quote_delete: "deny" } }, ids[0])).impact);
  const user = permissionSnapshot().users.find((u) => u.id === ids[1]);
  assert.ok(hasAccess(user, "domestic") && !hasAccess(user, "quote_delete"));
});

test("HTTP: list and preview require delegated access and group edits affect live guards", async (t) => {
  const { createRequire } = await import("node:module");
  const require = createRequire(new URL("../server/package.json", import.meta.url));
  const express = require("express"),
    jwt = require("jsonwebtoken");
  const { registerAdminRoutes } = await import("../server/routes/admin.js");
  const { jwtAuth, requirePermission } = await import("../server/middleware/jwt-auth.js");
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app);
  app.get("/stock", jwtAuth, requirePermission("inventory_query"), (_req, res) => res.sendStatus(204));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const token = jwt.sign({ id: ids[0] }, process.env.JWT_SECRET);
  const request = (path: string, auth = token) =>
    fetch("http://127.0.0.1:" + server.address().port + path, { headers: { authorization: "Bearer " + auth } });
  assert.equal((await request("/api/admin/access")).status, 403);
  assert.ok((await save({ kind: "personal", ids: [ids[0]], changes: { access_view: "allow" } })).error);
  assert.equal((await request("/api/admin/access")).status, 403);
  const admin = jwt.sign({ id: "owner" }, process.env.JWT_SECRET);
  const response = await request("/api/admin/access", admin);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).users.length, 20);
  const groupId = await group("库存", ["inventory_query"]);
  const body = JSON.stringify({ edit: { kind: "join", ids, groupId }, revision: permissionSnapshot().revision });
  const submit = (auth: string, preview: boolean) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/admin/access" + (preview ? "/preview" : ""), {
      method: preview ? "POST" : "PUT",
      headers: { authorization: "Bearer " + auth, "Content-Type": "application/json" },
      body,
    });
  assert.equal((await submit(token, true)).status, 403);
  assert.equal((await submit(token, false)).status, 403);
  assert.equal((await submit(admin, true)).status, 200);
  assert.equal((await request("/stock")).status, 403);
  assert.equal((await submit(admin, false)).status, 200);
  assert.equal((await request("/stock")).status, 204);
  await save({ kind: "group", name: "库存", groupId, permissions: [] });
  assert.equal((await request("/stock")).status, 403);
});

test("department presets are stable, do not enroll anyone and keep sales out of HR and administration", async () => {
  const state = permissionSnapshot();
  assert.equal(state.groups.length, 9);
  assert.equal(
    state.users.some((u) => u.access?.groups.length),
    false,
  );
  const sales = state.groups.find((g) => g.name === "业务部")!;
  for (const key of [
    "domestic",
    "international",
    "quotes",
    "quote_delete",
    "cost",
    "cost_export",
    "customer_password",
    "kingdee_detail",
    "samples_sales",
    "standards",
  ])
    assert.ok(sales.permissions.includes(key), key);
  for (const key of [
    "employee_view",
    "access_manage",
    "engineering_submit",
    "production_schedule",
    "report_send",
    "product_drawing_manage",
  ])
    assert.ok(!sales.permissions.includes(key), key);
  await save({ kind: "group", groupId: sales.id, name: "业务团队", permissions: ["domestic"] });
  const next = permissionSnapshot();
  assert.equal(next.groups.length, 9);
  assert.deepEqual(next.groups.find((g) => g.id === sales.id)?.permissions, ["domestic"]);
  assert.ok(!next.groups.some((g) => g.name === "业务部"));
});
test("report actions remain scoped to one page even with both pages enabled", async () => {
  await save({
    kind: "personal",
    ids,
    changes: { assembly: "allow", injection: "allow", assembly_import: "allow", injection_export: "allow" },
  });
  assert.ok(active("assembly_import") && !active("injection_import"));
  assert.ok(!active("assembly_export") && active("injection_export"));
  const { hasProductionImportAccess } = await import("../server/services/users.js");
  assert.equal(hasProductionImportAccess(ids[0], "assembly"), true);
  assert.equal(hasProductionImportAccess(ids[0], "injection"), false);
  await save({ kind: "personal", ids, changes: { assembly: "deny" } });
  assert.equal(hasProductionImportAccess(ids[0], "assembly"), false);
});

test("roster membership is read-only, respects links and excludes ambiguous or inactive matches", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(new URL("../server/package.json", import.meta.url));
  const db = new (require("better-sqlite3"))(":memory:");
  const { createOrganizationStore } = await import("../server/services/organization.ts");
  const staff = ["owner", ids[0], ids[1], ids[1], "linked", ids[3], ids[4]].map((name, i) => ({
    id: String(i),
    employeeNo: String(i),
    name,
    department: i === 5 ? "其他" : "公司/业务部",
    status: i === 6 ? "resigned" : "active",
    position: "",
  }));
  const org = createOrganizationStore(
    db,
    () => staff,
    () => [],
    () => [],
  );
  db.prepare("INSERT INTO organization_employee_links VALUES (?,?,?)").run("4", "linked", ids[2]);
  const original = readFileSync(path, "utf8");
  const state = permissionSnapshot(org.accountDepartments);
  assert.deepEqual(
    state.users.filter((u) => u.department === "业务部").map((u) => u.id),
    ["owner", ids[0], ids[2]],
  );
  assert.deepEqual(
    state.users.map((u) => u.permissions),
    JSON.parse(original).users.map((u) => u.permissions),
  );
  staff[1].department = "工程部";
  const next = permissionSnapshot(org.accountDepartments);
  assert.equal(next.users.find((u) => u.id === ids[0])?.department, "工程部");
  assert.notEqual(next.revision, state.revision);
  assert.equal(readFileSync(path, "utf8"), original);
  db.close();
});

test("department application checks the current roster, preserves exceptions and freezes the approved grant", async () => {
  const roster = new Map([
    [ids[0], "业务部"],
    [ids[1], "业务部"],
  ]);
  const departments = () => roster;
  const snapshot = () => permissionSnapshot(departments);
  await save({ kind: "personal", ids: [ids[0]], changes: { customer_password: "deny", reports: "allow" } });
  const groupId = "department-sales";
  const edit = { kind: "applyDepartment", ids: ids.slice(0, 2), groupId };
  const body = { edit, revision: snapshot().revision };
  const original = readFileSync(path, "utf8");
  const preview = await editPermissions("owner", body, false, departments);
  assert.equal(preview.impact.length, 2);
  assert.ok(preview.impact[0].added.includes("inventory_query"));
  assert.ok(!preview.impact[0].added.includes("customer_password"));
  roster.set(ids[1], "工程部");
  assert.ok((await editPermissions("owner", body, true, departments)).error);
  assert.ok((await editPermissions("owner", { edit, revision: snapshot().revision }, true, departments)).error);
  assert.equal(readFileSync(path, "utf8"), original);
  roster.set(ids[1], "业务部");
  assert.ok((await editPermissions("owner", body, true, departments)).impact);
  assert.ok(active("inventory_query") && active("reports") && !active("customer_password"));
  const before = snapshot().users[0].permissions;
  roster.set(ids[0], "工程部");
  await save({ kind: "group", groupId, name: "业务部", permissions: [] });
  assert.deepEqual(snapshot().users[0].permissions, before);
  await save({ kind: "personal", ids: [ids[0]], changes: { reports: "deny" } });
  assert.ok(active("inventory_query") && !active("reports"));
});

test("only another super admin can change roles, preserving legacy grants and invalidating old sessions", async () => {
  const change = (actor: string, role: string, expectedRole: string, confirmSuper = false) =>
    setAccountRole(actor, ids[0], { role, expectedRole, confirmSuper });
  assert.equal(
    (await setAccountRole("owner", "owner", { role: "user", expectedRole: "super_admin" })).status,
    403,
  );
  assert.equal((await change(ids[1], "manager", "user")).status, 403);
  assert.equal((await change("owner", "super_admin", "user")).status, 400);
  assert.ok((await change("owner", "manager", "user")).ok);
  assert.equal(getTokenSessionUser(session), null);
  const read = () => JSON.parse(readFileSync(path, "utf8")).users[1];
  assert.equal(accountRole(read()), "manager");
  assert.deepEqual(read().permissions, ["business", "tools", "access_manage"]);
  assert.equal((await change(ids[0], "super_admin", "manager", true)).status, 403);
  assert.equal((await change("owner", "super_admin", "user", true)).status, 409);
  assert.ok((await change("owner", "super_admin", "manager", true)).ok);
  assert.equal(accountRole(read()), "super_admin");
  assert.ok((await change("owner", "user", "super_admin")).ok);
  assert.equal(accountRole(read()), "user");
  assert.deepEqual(read().permissions, ["business", "tools"]);
  assert.equal(hasAccess(read(), "access_manage"), false);
  assert.equal(hasAccess({ role: "user", permissions: ["access_view"] }, "access_view"), false);
});

test("legacy managers can configure groups but cannot affect managers via group changes", async () => {
  const data = JSON.parse(readFileSync(path, "utf8"));
  data.users[1].permissions = ["access_manage", "tools"];
  data.users[2].permissions = ["access_manage", "tools"];
  writeFileSync(path, JSON.stringify(data));
  assert.ok(!active("domestic") && active("access_manage"));
  const edit: AccessEdit = { kind: "group", name: "测试", permissions: ["inventory_query"] };
  assert.ok((await save(edit, ids[0])).impact);
  const groupId = permissionSnapshot().groups.find((g) => g.name === "测试")!.id;
  assert.ok((await save({ kind: "join", groupId, ids: [ids[2]] }, ids[0])).impact);
  assert.ok((await save({ ...edit, groupId, permissions: ["tools"] }, ids[0])).impact);
  for (const id of [ids[0], ids[1]]) {
    assert.ok((await save({ kind: "join", groupId, ids: [id] })).impact);
    assert.ok((await save({ ...edit, groupId, permissions: ["domestic"] }, ids[0])).error);
    assert.ok((await save({ kind: "leave", groupId, ids: [id] })).impact);
  }
  assert.ok(!active("domestic") && active("access_manage"));
});

test("manager HTTP routes allow ordinary account operations and protect peer and core settings", async (t) => {
  const { createRequire } = await import("node:module");
  const require = createRequire(new URL("../server/package.json", import.meta.url));
  const express = require("express"),
    jwt = require("jsonwebtoken");
  const { registerAdminRoutes } = await import("../server/routes/admin.js");
  const data = JSON.parse(readFileSync(path, "utf8"));
  for (const i of [1, 2]) data.users[i].permissions = ["access_manage", "tools"];
  data.users[4].status = "pending";
  data.users[5].status = "pending";
  writeFileSync(path, JSON.stringify(data));
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const request = async (url: string, method = "GET", body?: unknown, id = ids[0]) => {
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/admin/" + url, {
      method,
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + jwt.sign({ id }, process.env.JWT_SECRET),
      },
    });
    return response.status;
  };
  assert.equal(await request("users"), 200);
  assert.equal(await request("access"), 200);
  assert.equal(await request("users", "GET", undefined, ids[2]), 403);
  assert.equal(await request("wecom-directory/preview", "POST", {}), 403);
  assert.equal(await request("users/" + ids[2] + "/role", "PUT", { role: "manager", expectedRole: "user" }), 403);
  for (const id of ["owner", ids[0], ids[1]]) {
    for (const action of ["reset-password", "disable", "reject", "approve"]) {
      assert.equal(await request("users/" + id + "/" + action, "POST", { newPassword: "Password2026" }), 403);
    }
  }
  assert.equal(await request("users/" + ids[2] + "/reject", "POST", {}), 400);
  assert.equal(await request("users/" + ids[3] + "/approve", "POST", {}), 200);
  assert.equal(await request("users/" + ids[4] + "/reject", "POST", {}), 200);
  assert.equal(await request("users/" + ids[2] + "/reset-password", "POST", { newPassword: "Password2026" }), 200);
  assert.equal(await request("users/" + ids[2] + "/disable", "POST", {}), 200);
  assert.equal(
    await request("users/" + ids[3] + "/role", "PUT", { role: "manager", expectedRole: "user" }, "owner"),
    200,
  );
});
