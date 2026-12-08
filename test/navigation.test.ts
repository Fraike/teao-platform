import assert from "node:assert/strict";
import { getNavigationItem, getVisibleMenuItems, getVisibleNavigationItems } from "../src/lib/navigation.ts";

const admin = { id: "admin", name: "管理员", username: "admin", role: "admin" as const, permissions: [] };
const productionUser = { id: "p1", name: "生产员", username: "production", role: "user" as const, permissions: ["production"] };

assert.equal(getNavigationItem("/assembly-scheduling"), undefined);
assert.equal(getNavigationItem("/production-entry")?.title, "装配部生产日报");
assert.equal(getNavigationItem("/production-entry-injection")?.title, "注塑部生产日报");
assert.equal(getNavigationItem("/materials/RD-01")?.title, "商品详情");
assert.equal(getNavigationItem("/samples")?.group, "engineering");
assert.equal(getNavigationItem("/not-a-page"), undefined);

const adminTitles = getVisibleNavigationItems(admin).map((item) => item.title);
assert.ok(adminTitles.includes("报价管理"));
assert.ok(adminTitles.includes("客户商品资料"));
assert.ok(adminTitles.includes("流程查询"));
assert.ok(adminTitles.includes("用户管理"));
assert.ok(adminTitles.includes("工程变更"));

const productionTitles = getVisibleNavigationItems(productionUser).map((item) => item.title);
assert.deepEqual(productionTitles, ["生产日报汇总", "装配部生产日报", "注塑部生产日报", "组织架构", "商品资料", "产品标准"]);

const authorizedTitles = getVisibleNavigationItems({ ...productionUser, permissions: ["production", "engineering_change"] })
  .map((item) => item.title);
assert.deepEqual(authorizedTitles, [...productionTitles, "工程变更"]);
assert.equal(getVisibleMenuItems(productionUser).some(item => item.key === "/samples"), false);
assert.equal(getVisibleMenuItems({ ...productionUser, permissions: ["business", "samples_access"] })
  .some(item => item.key === "/samples" && item.group === "engineering"), true);

console.log("Navigation tests passed.");
