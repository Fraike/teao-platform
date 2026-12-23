import type {
  AccountRole,
  AccessRow,
  AccessAccount,
  PersonalAccess,
  AccessGroup,
  Choice,
} from "../../src/types/access.ts";
export type {
  AccountRole,
  AccessRow,
  AccessAccount,
  PersonalAccess,
  AccessGroup,
  AccessEdit,
  AccessState,
  Choice,
} from "../../src/types/access.ts";

// Keep the original admin flag exclusive to accounts with the platform-wide bypass.
export function accountRole(user?: { role?: string; permissions?: readonly string[] } | null): AccountRole {
  if (user?.role === "admin") return "super_admin";
  return user?.role === "user" && user.permissions?.includes("access_manage") ? "manager" : "user";
}

export function canManageAccount(actor: AccessAccount | null | undefined, target: AccessAccount) {
  return (
    actor?.status === "active" &&
    actor.id !== target.id &&
    (actor.role === "admin" || (accountRole(actor) === "manager" && accountRole(target) === "user"))
  );
}

function section(module: string, rows: [string, string, string?, boolean?][]): AccessRow[] {
  return rows.map(([key, label, parent, sensitive = false]) => ({ module, key, label, parent, sensitive }));
}

export const accessRows = [
  ...section("报价与成本", [
    ["domestic", "国内报价"],
    ["international", "国际报价"],
    ["quotes", "报价管理"],
    ["quote_delete", "删除报价", "quotes", true],
    ["cost", "成本计算", undefined, true],
    ["cost_export", "导出成本数据", "cost", true],
  ]),
  ...section("生产管理", [
    ["assembly", "装配日报"],
    ["assembly_delete", "装配日报删除", "assembly", true],
    ["assembly_import", "装配日报覆盖导入", "assembly", true],
    ["assembly_export", "装配日报导出", "assembly", true],

    ["injection", "注塑日报"],
    ["injection_delete", "注塑日报删除", "injection", true],
    ["injection_import", "注塑日报覆盖导入", "injection", true],
    ["injection_export", "注塑日报导出", "injection", true],

    ["reports", "生产汇总"],
    ["report_send", "手动发送企微日报", "reports", true],
    ["schedule", "装配排单"],
    ["production_schedule", "调整与发布排单", "schedule", true],
    ["automation", "自动化数据"],
  ]),
  ...section("基础资料", [
    ["materials", "商品资料"],
    ["kingdee_detail", "金蝶经营详情", "materials", true],
    ["catalog_sync", "同步金蝶资料", "materials", true],
    ["product_drawing_manage", "管理商品图纸", "materials", true],
    ["customers", "客户资料"],
    ["suppliers", "供应商资料"],
    ["customer_products", "客户商品资料"],
  ]),
  ...section("库存管理", [
    ["inventory_query", "库存查询"],
    ["inventory_count", "库存盘点", undefined, true],
  ]),
  ...section("工程与样品", [
    ["standards", "产品标准"],
    ["engineering_submit", "新增与提交审核", "standards", true],
    ["engineering_publish", "直接发布", "engineering_submit", true],
    ["engineering_retire", "停用标准", "standards", true],
    ["engineering_review", "审核管理", "standards", true],
    ["engineering_change", "工程变更"],
    ["samples_access", "样品管理"],
    ["samples_sales", "样品业务清单", "samples_access", true],
    ["samples_engineering", "样品工程清单", "samples_access", true],
  ]),
  ...section("人事管理", [
    ["employee_view", "员工资料"],
    ["employee_edit", "维护员工档案", "employee_view", true],
    ["employee_resign", "办理离职", "employee_view", true],
    ["employee_export", "导出员工资料", "employee_view", true],
  ]),
  ...section("公共工具", [
    ["tools", "流程查询"],
    ["customer_accounts_view", "客户系统账号", undefined, true],
    ["customer_password", "查看与复制密码", "customer_accounts_view", true],
  ]),
];
const legacy = new Map<string, string[]>([
  ["production_import", ["assembly_import", "injection_import"]],
  ["report_delete", ["assembly_delete", "injection_delete"]],
  ["report_export", ["assembly_export", "injection_export"]],
  ["business", ["domestic", "international", "quotes", "quote_delete", "cost", "cost_export", "kingdee_detail"]],
  [
    "production",
    [
      "assembly",
      "injection",
      "reports",
      "automation",
      "schedule",
      "report_send",
      "assembly_delete",
      "injection_delete",
      "assembly_export",
      "injection_export",
      "kingdee_detail",
    ],
  ],
  ["basic_data", ["customers", "suppliers", "customer_products", "kingdee_detail", "catalog_sync"]],
  ["hr", ["employee_view", "employee_edit", "employee_resign", "employee_export"]],
]);
export function upgradeActions(keys: string[]) {
  return [
    ...new Set(
      keys.filter((k) => k !== "domestic_pdf" && k !== "international_pdf").flatMap((k) => legacy.get(k) ?? [k]),
    ),
  ];
}
export function expanded(keys: string[]) {
  const result = new Set(upgradeActions(keys));
  result.delete("access_view");
  if (!result.has("access_v2")) {
    result.add("materials");
    result.add("standards");
    if (result.has("customer_accounts_view")) result.add("customer_password");
    if (result.has("product_drawing_manage")) {
      result.add("kingdee_detail");
      result.add("catalog_sync");
    }
  }
  result.delete("access_v2");
  return [...result];
}
export function hasAccess(
  user: { role?: string; permissions?: readonly string[] } | null | undefined,
  key: string,
) {
  if (!user) return false;
  if (key === "access_manage" || key === "access_view") return accountRole(user) !== "user";
  if (user.role === "admin") return true;
  const keys = user.permissions ?? [];
  return keys.includes(key) || expanded([...keys]).includes(key);
}
export function personal(user: AccessAccount): PersonalAccess {
  if (!user.access) return { allow: expanded(user.permissions), deny: [], groups: [] };
  return {
    ...user.access,
    allow: expanded([...user.access.allow, "access_v2"]),
    deny: upgradeActions(user.access.deny),
  };
}
export function effective(access: PersonalAccess, groups: AccessGroup[]) {
  const keys = new Set([
    ...access.allow,
    ...(access.departmentPermissions ?? []),
    ...groups.filter((g) => access.groups.includes(g.id)).flatMap((g) => g.permissions),
  ]);
  access.deny.forEach((k) => keys.delete(k));
  for (const row of accessRows) if (row.parent && !keys.has(row.parent)) keys.delete(row.key);
  return [...keys];
}

export function personalChanges(user: AccessAccount, changes: Record<string, Choice>): PersonalAccess {
  const original = personal(user);
  const allow = original.allow.filter((key) => !changes[key]);
  const deny = original.deny.filter((key) => !changes[key]);
  for (const [key, value] of Object.entries(changes)) {
    if (value === "allow") allow.push(key);
    if (value === "deny") deny.push(key);
  }
  return { ...original, allow, deny };
}
