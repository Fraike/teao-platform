import {hasAccess} from '../../server/shared/access.ts';
import { ENGINEERING_CHANGE_PERMISSION } from '../../server/shared/engineering-change-content.ts';
import { INVENTORY_COUNT_PATH, STOCK_PATH, STOCK_PERMISSION, INVENTORY_COUNT_PERMISSION } from "../../server/shared/inventory-count-access.ts";
import { SAMPLE_ACCESS, SAMPLE_PATH } from '../../server/shared/sample-access.ts';
import { CUSTOMER_ACCOUNT_PATH, CUSTOMER_ACCOUNT_PERMISSION, CUSTOMER_ACCOUNT_TITLE } from "./customerSystemAccount.ts";
import type { User } from "../types/auth";

export const assemblySchedulingAvailable = import.meta.env?.DEV === true;

export type NavigationIcon = "app" | "shop" | "file" | "global" | "calculator" | "chart" | "tool" | "team" | "read" | "database" | "setting";

export interface NavigationItem {
  key: string;
  title: string;
  description: string;
  category: string;
  group: string;
  permission?: string;
  adminOnly?: boolean;
  icon: NavigationIcon;
  color: string;
  menu: boolean;
  dashboard: boolean;
  match?: RegExp;
}

export interface NavigationGroup {
  key: string;
  title: string;
}

export const NAVIGATION_GROUPS: NavigationGroup[] = [
  { key: "business", title: "业务部" },
  { key: "production", title: "装配部" },
  { key: "injection", title: "注塑部" },
  { key: "production-control", title: "生管部" },
  { key: "hr", title: "人事" },
  { key: "tools", title: "公共工具" },
  { key: "basic-data", title: "基础资料" },
  { key: "engineering", title: "工程部" },
  { key: "system", title: "系统管理" },
];

export const NAVIGATION_ITEMS: NavigationItem[] = [
  { key: "/system-settings", title: "系统设置", description: "系统推送开关与时间设置", category: "系统管理", group: "system", adminOnly: true, icon: "setting", color: "#595959", menu: false, dashboard: true },
  { key: "/", title: "首页", description: "系统功能总览", category: "首页", group: "home", icon: "app", color: "#1677ff", menu: true, dashboard: false },
  { key: "/quotation", title: "国内报价", description: "生成国内客户报价单并导出 PDF", category: "业务系统", group: "business", permission: "domestic", icon: "file", color: "#1677ff", menu: true, dashboard: true },
  { key: "/quotation-intl", title: "国际报价", description: "海外客户英文报价与贸易条款", category: "业务系统", group: "business", permission: "international", icon: "global", color: "#722ed1", menu: true, dashboard: true },
  { key: "/quotation-management", title: "报价管理", description: "查看、复制和管理历史报价", category: "业务系统", group: "business", permission: "quotes", icon: "file", color: "#13c2c2", menu: true, dashboard: true },
  { key: "/cost", title: "成本计算", description: "材料、工序、包装与利润分析", category: "业务系统", group: "business", permission: "cost", icon: "calculator", color: "#52c41a", menu: true, dashboard: true },
  ...(assemblySchedulingAvailable ? ([{ key: "/assembly-scheduling", title: "装配排单", description: "订单与库存、次日计划和发布", category: "生产管理", group: "production", permission: "schedule", icon: "tool", color: "#1677ff", menu: true, dashboard: true }] satisfies NavigationItem[]) : []),
  { key: "/production-report", title: "生产日报汇总", description: "装配部、注塑部生产数据汇总", category: "生产管理", group: "production", permission: "reports", icon: "chart", color: "#13c2c2", menu: true, dashboard: true },
  { key: "/production-entry", title: "装配部生产日报", description: "装配部生产日报录入与导入", category: "生产管理", group: "production", permission: "assembly", icon: "tool", color: "#1677ff", menu: true, dashboard: true },
  { key: "/automation-data", title: "自动化数据", description: "查询设备测试记录和产量统计", category: "生产管理", group: "production", permission: "automation", icon: "chart", color: "#1677ff", menu: true, dashboard: false },
  { key: "/production-entry-injection", title: "注塑部生产日报", description: "注塑部生产日报录入与导入", category: "生产管理", group: "injection", permission: "injection", icon: "tool", color: "#722ed1", menu: true, dashboard: true },
  { key: STOCK_PATH, title: "库存查询", description: "金蝶成品、半成品实存和分仓明细", category: "生管部", group: "production-control", permission: STOCK_PERMISSION, icon: "database", color: "#1677ff", menu: true, dashboard: true },
  { key: INVENTORY_COUNT_PATH, title: "库存盘点", description: "月度抽盘、金蝶对账与差异分析", category: "生管部", group: "production-control", permission: INVENTORY_COUNT_PERMISSION, icon: "database", color: "#1677ff", menu: true, dashboard: true },
  { key: "/organization", title: "组织架构", description: "部门、在职员工与负责人", category: "人事管理", group: "hr", icon: "team", color: "#1677ff", menu: true, dashboard: true },
  { key: "/employees", title: "员工管理", description: "员工档案与合同管理", category: "人事管理", group: "hr", permission: "employee_view", icon: "team", color: "#eb2f96", menu: true, dashboard: true },
  { key: CUSTOMER_ACCOUNT_PATH, title: CUSTOMER_ACCOUNT_TITLE, description: "打开第三方网站、查看登录账号和密码", category: "工具", group: "tools", permission: CUSTOMER_ACCOUNT_PERMISSION, icon: "tool", color: "#fa8c16", menu: true, dashboard: true },
  { key: "/process", title: "流程查询", description: "查看已录入的 12 个关键流程", category: "工具", group: "tools", permission: "tools", icon: "read", color: "#fa8c16", menu: true, dashboard: true },
  { key: "/materials", title: "商品资料", description: "商品工程资料与生产图纸", category: "基础资料", group: "basic-data", permission: "materials", icon: "database", color: "#2f54eb", menu: true, dashboard: true },
  { key: "/materials/:id", title: "商品详情", description: "商品资料详情", category: "基础资料", group: "basic-data", permission: "materials", icon: "database", color: "#2f54eb", menu: false, dashboard: false, match: /^\/materials\/[^/]+$/ },
  { key: "/customers", title: "客户资料", description: "客户信息查询", category: "基础资料", group: "basic-data", permission: "customers", icon: "database", color: "#531dab", menu: true, dashboard: true },
  { key: "/suppliers", title: "供应商资料", description: "供应商信息查询", category: "基础资料", group: "basic-data", permission: "suppliers", icon: "database", color: "#08979c", menu: true, dashboard: true },
  { key: "/customer-products", title: "客户商品资料", description: "客户与商品对应资料", category: "基础资料", group: "basic-data", permission: "customer_products", icon: "database", color: "#597ef7", menu: true, dashboard: true },
  { key: "/product-standards", title: "产品标准", description: "产品生产标准的发布与审核", category: "工程管理", group: "engineering", permission: "standards", icon: "read", color: "#fa541c", menu: true, dashboard: true },
  { key: "/engineering-changes", title: "工程变更", description: "工程变更申请、会签与报废复核", category: "工程管理", group: "engineering", permission: ENGINEERING_CHANGE_PERMISSION, icon: "file", color: "#1677ff", menu: true, dashboard: true },
  { key: SAMPLE_PATH, title: "样品管理", description: "样品需求、制作、审核与寄送", category: "工程管理", group: "engineering", permission: SAMPLE_ACCESS, icon: "file", color: "#1677ff", menu: true, dashboard: true },
  { key: "/admin", title: "用户管理", description: "账号审核、权限和密码管理", category: "系统管理", group: "system", permission: "access_manage", icon: "setting", color: "#faad14", menu: false, dashboard: true },
];

export function canAccessNavigationItem(item: NavigationItem, user: User | null): boolean { return !!user && (!item.adminOnly || user.role === "admin") && (!item.permission || user.role === "admin" || hasAccess(user,item.permission)); }
export function getNavigationItem(pathname: string): NavigationItem | undefined { return NAVIGATION_ITEMS.find((item) => item.key === pathname || item.match?.test(pathname)); }
export function getVisibleNavigationItems(user: User | null): NavigationItem[] { return NAVIGATION_ITEMS.filter((item) => item.dashboard && canAccessNavigationItem(item, user)); }
export function getVisibleMenuItems(user: User | null): NavigationItem[] { return NAVIGATION_ITEMS.filter((item) => item.menu && canAccessNavigationItem(item, user)); }
