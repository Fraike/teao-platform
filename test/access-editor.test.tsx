import assert from "node:assert/strict";
import { test } from "node:test";
import "./standard-frontend-dom.ts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { AdminPage } from "../src/pages/AdminPage.tsx";
import { useAuthStore } from "../src/lib/authStore.ts";

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
const button = (label: string) =>
  Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === label)!;
test("select two users, preview a single changed permission, then commit", async (t) => {
  const root = createRoot(document.getElementById("root")!);
  useAuthStore.setState({
    user: { id: "owner", role: "admin", status: "active", username: "owner", name: "owner", permissions: [] },
  });
  const users = ["甲", "乙"].map((id) => ({
    id,
    name: id,
    username: id,
    role: "user",
    status: "active",
    permissions: ["tools"],
    department: "业务部",
  }));
  const writes: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url === "/api/admin/users") return Response.json(users);
    if (!options.method || options.method === "GET") return Response.json({ users, groups: [], revision: "one" });
    writes.push([url, options.method, JSON.parse(String(options.body))]);
    return Response.json({
      impact: users.map(({ id, name }) => ({
        id,
        name,
        taken: [],
        added: ["inventory_query"],
        removed: [],
        kept: ["tools"],
      })),
    });
  });
  try {
    await act(async () => root.render(<AdminPage />));
    await settle();
    assert.ok(document.body.textContent?.includes("业务部"), document.body.textContent!);
    await act(() => document.querySelector<HTMLInputElement>("thead input[type=checkbox]")!.click());
    await act(() => button("批量设置权限").click());
    await settle();
    await act(() =>
      Array.from(document.querySelectorAll("nav button"))
        .find((b) => b.textContent?.startsWith("库存管理"))!
        .click(),
    );
    const radio = document.querySelector<HTMLInputElement>('[aria-label="库存查询"] input[value="allow"]')!;
    await act(() => radio.click());
    await act(async () => button("预览变更").click());
    await settle();
    assert.equal(writes.length, 1);
    assert.match(document.body.textContent!, /新增 · 库存查询/);
    await act(async () => button("确认保存").click());
    const body = {
      edit: { kind: "personal", ids: ["甲", "乙"], changes: { inventory_query: "allow" } },
      revision: "one",
    };
    assert.deepEqual(writes, [
      ["/api/admin/access/preview", "POST", body],
      ["/api/admin/access", "PUT", body],
    ]);
  } finally {
    await act(() => root.unmount());
  }
});

test("two-state page controls hide routine actions and gate sensitive checkboxes", async () => {
  const root = createRoot(document.getElementById("root")!);
  const { AccessEditor } = await import("../src/components/admin/AccessEditor.tsx");
  try {
    await act(async () =>
      root.render(
        <AccessEditor
          state={{ users: [], groups: [], revision: "one" }}
          edit={{ kind: "group", name: "业务员", permissions: [] }}
          close={() => {}}
          saved={() => {}}
        />,
      ),
    );
    await settle();
    assert.doesNotMatch(document.body.textContent!, /继承|不变|导出国内 PDF|导出国际 PDF/);
    await act(async () => button("允许全部普通页面").click());
    const selected = (label: string) =>
      document.querySelector<HTMLInputElement>('[aria-label="' + label + '"] input[value="allow"]')!.checked;
    assert.ok(selected("国内报价") && selected("国际报价") && selected("报价管理") && !selected("成本计算"));
    const sensitive = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    assert.equal(sensitive.length, 2);
    assert.ok(sensitive.every((box) => !box.checked));
    assert.equal(sensitive.filter((box) => box.disabled).length, 1);
    await act(() =>
      document.querySelector<HTMLInputElement>('[aria-label="报价管理"] input[value="deny"]')!.click(),
    );
    assert.ok(sensitive.every((box) => box.disabled));
  } finally {
    await act(() => root.unmount());
  }
});

test("open department roster and preview defaults only for selected ordinary accounts", async (t) => {
  const root = createRoot(document.getElementById("root")!);
  const users = ["owner", "sales", "quality"].map((id, i) => ({
    id,
    name: id,
    username: id,
    role: i === 0 ? "admin" : "user",
    status: "active",
    permissions: ["tools"],
    department: i === 2 ? "品质部" : "业务部",
  }));
  useAuthStore.setState({ user: users[0] });
  const groups = [{ id: "department-sales", department: "业务部", name: "业务部", permissions: ["domestic"] }];
  const writes: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (url === "/api/admin/users") return Response.json(users);
    if (!options.method || options.method === "GET") return Response.json({ users, groups, revision: "one" });
    writes.push([url, JSON.parse(String(options.body))]);
    return Response.json({ impact: [] });
  });
  try {
    await act(async () => root.render(<AdminPage />));
    await settle();
    await act(() => button("权限组管理").click());
    await settle();
    await act(() => button("2 人").click());
    await settle();
    assert.doesNotMatch(document.querySelector("tbody")!.textContent!, /quality/);
    await act(() => document.querySelector<HTMLInputElement>("thead input[type=checkbox]")!.click());
    await act(() => button("应用业务部默认权限").click());
    await settle();
    await act(async () => button("预览变更").click());
    assert.deepEqual(writes, [
      [
        "/api/admin/access/preview",
        { edit: { kind: "applyDepartment", ids: ["sales"], groupId: "department-sales" }, revision: "one" },
      ],
    ]);
  } finally {
    await act(() => root.unmount());
  }
});

test("return from permission configuration and clear department, search, group and selection", async (t) => {
  const root = createRoot(document.getElementById("root")!);
  const users = ["sales", "quality"].map((id, i) => ({
    id,
    name: id,
    username: id,
    role: "user",
    status: "active",
    permissions: ["tools"],
    department: i ? "品质部" : "业务部",
    access: { groups: i ? ["custom"] : [], allow: ["tools"], deny: [] },
  }));
  useAuthStore.setState({
    user: { id: "owner", role: "admin", status: "active", username: "owner", name: "owner", permissions: [] },
  });
  const groups = [
    { id: "department-sales", department: "业务部", name: "业务部", permissions: ["domestic"] },
    { id: "custom", name: "复核小组", permissions: ["tools"] },
  ];
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (options.method && options.method !== "GET") writes.push(url);
    return Response.json(url === "/api/admin/users" ? users : { users, groups, revision: "one" });
  });
  const click = async (label: string) => {
    assert.ok(button(label), label);
    await act(() => button(label).click());
    await settle();
  };
  const list = () => document.querySelector("tbody")!.textContent!;
  try {
    await act(async () => root.render(<AdminPage />));
    await settle();
    await click("权限组管理");
    await click("编辑默认");
    await click("返回上一步");
    await click("业务部");
    assert.doesNotMatch(list(), /quality/);
    await click("如何添加成员");
    assert.match(document.body.textContent!, /核对企微通讯录与平台账号/);
    await click("如何添加成员");
    const input = document.querySelector<HTMLInputElement>('input[placeholder="姓名或用户名"]')!;
    await act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, "sales");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(() => document.querySelector<HTMLInputElement>("thead input[type=checkbox]")!.click());
    await click("批量设置权限");
    await click("返回上一步");
    assert.doesNotMatch(list(), /quality/);
    assert.ok(!button("批量设置权限").disabled);
    await click("返回全部用户");
    assert.equal(input.value, "");
    assert.ok(button("批量设置权限").disabled);
    assert.match(list(), /quality/);
    await click("权限组管理");
    await click("复核小组");
    assert.doesNotMatch(list(), /sales/);
    await click("权限组管理");
    await click("返回用户管理");
    assert.match(list(), /sales/);
    assert.match(list(), /quality/);
    assert.deepEqual(writes, []);
  } finally {
    await act(() => root.unmount());
  }
});

test("only super admins see role settings, promotion requires a second confirmation", async (t) => {
  const root = createRoot(document.getElementById("root")!);
  const users = ["owner", "manager", "worker"].map((id, i) => ({
    id,
    username: id,
    name: id,
    status: "active" as const,
    role: i === 0 ? ("admin" as const) : ("user" as const),
    permissions: i === 1 ? ["access_manage"] : [],
  }));
  const writes: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (options.method === "PUT") {
      writes.push([url, JSON.parse(String(options.body))]);
      return Response.json({ ok: true });
    }
    return Response.json(
      url === "/api/admin/users" ? users : { users: users.slice(1), groups: [], revision: "one" },
    );
  });
  useAuthStore.setState({ user: users[1] });
  try {
    await act(async () => root.render(<AdminPage />));
    await settle();
    assert.equal(button("设置角色"), undefined);
    assert.match(document.body.textContent!, /超级管理员/);
    assert.doesNotMatch(document.body.textContent!, /权限管理员/);
    assert.equal(
      Array.from(document.querySelectorAll("button")).filter((b) => b.textContent === "重置密码").length,
      1,
    );
    await act(() => button("权限组管理").click());
    await settle();
    assert.ok(button("新建权限组"));
    await act(() => button("返回用户管理").click());
    await act(() => {
      useAuthStore.setState({ user: users[0] });
    });
    await settle();
    const settings = Array.from(document.querySelectorAll("button")).filter((b) => b.textContent === "设置角色");
    assert.equal(settings.length, 2);
    await act(() => settings[1].click());
    await settle();
    await act(() => document.querySelector<HTMLInputElement>('input[value="super_admin"]')!.click());
    await act(() => button("下一步").click());
    assert.equal(writes.length, 0);
    assert.match(document.body.textContent!, /确认授予超级管理员权限/);
    await act(async () => button("确认授予全部权限").click());
    await settle();
    assert.deepEqual(writes, [
      ["/api/admin/users/worker/role", { expectedRole: "user", role: "super_admin", confirmSuper: true }],
    ]);
  } finally {
    await act(() => root.unmount());
  }
});
