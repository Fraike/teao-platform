import { upgradeActions } from "../shared/access.ts";
import type { AccessGroup } from "../shared/access.ts";

const common = ["materials", "standards", "tools"];
const production = ["assembly", "injection", "reports", "schedule"];
const sales = [
  "domestic",
  "international",
  "quotes",
  "cost",
  "customers",
  "customer_products",
  "inventory_query",
  "samples_access",
  "customer_accounts_view",
];
const departments: [string, string, string[]][] = [
  [
    "sales",
    "业务部",
    [
      ...common,
      ...sales,
      "suppliers",
      "quote_delete",
      "cost_export",
      "customer_password",
      "kingdee_detail",
      "samples_sales",
    ],
  ],
  ["engineering", "工程部", [...common, "engineering_change", "samples_access", "inventory_query"]],
  ["quality", "品质部", [...common, "engineering_change", "inventory_query"]],
  ["planning", "生管部", [...common, ...production, "inventory_count"]],
  ["assembly", "装配部", [...common, "assembly", "reports"]],
  ["injection", "注塑部", [...common, "injection", "reports"]],
  ["administration", "行政部", ["employee_view", "tools", "materials"]],
  ["finance", "财务部", ["quotes", "customers", "suppliers", "materials", "inventory_query", "reports", "tools"]],
  [
    "office",
    "总经办",
    [
      ...common,
      ...sales.filter((key) => key !== "inventory_query"),
      ...production,
      "suppliers",
      "inventory_count",
      "engineering_change",
      "automation",
      "employee_view",
    ],
  ],
];

// A custom group with the same display name is never an automatic authorization source.
export function departmentName(id: string) {
  return departments.find(([slug]) => id === "department-" + slug)?.[1];
}

export function departmentPreset(groups: AccessGroup[], name?: string) {
  return name ? groups.find((group) => departmentName(group.id) === name) : undefined;
}

// Upgrade only the previous built-in defaults. Preserve custom templates and existing user grants.
export function withDepartmentGroups(groups: AccessGroup[]) {
  const result = groups.map((g) => ({ ...g, permissions: upgradeActions(g.permissions) }));
  for (const [slug, name, permissions] of departments) {
    const id = "department-" + slug;
    const saved = result.find((g) => g.id === id);
    if (saved && !saved.presetVersion && saved.name === name && permissions.includes("inventory_count")
      && saved.permissions.includes("inventory_query") && saved.permissions.length === permissions.length + 1
      && permissions.every((key) => saved.permissions.includes(key))) {
      saved.permissions = [...permissions];
    }
    if (saved) saved.presetVersion ??= 2;
    else if (!result.some((g) => g.name.trim() === name))
      result.push({ id, name, permissions: [...permissions], presetVersion: 2 });
  }
  return result;
}
