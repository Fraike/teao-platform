import { ENGINEERING_CHANGE_PERMISSION } from '../../server/shared/engineering-change-content.ts';
import { STOCK_PERMISSION, INVENTORY_COUNT_PERMISSION } from "../../server/shared/inventory-count-access.ts";
import { SAMPLE_ACCESS, SAMPLE_ENGINEERING, SAMPLE_SALES } from '../../server/shared/sample-access.ts';
import { CUSTOMER_ACCOUNT_PERMISSION, CUSTOMER_ACCOUNT_TITLE } from "./customerSystemAccount.ts";
import { assemblySchedulingAvailable } from "./navigation.ts";
import type { UserPermissionSection } from "../types/userPermissions";

export const USER_PERMISSION_SECTIONS: UserPermissionSection[] = [
  {
    key: "pages", title: "页面访问与使用", description: "开放模块入口及该模块的日常功能。",
    permissions: [
      { key: "business", label: "业务部", description: "国内 / 国际报价、报价管理、成本计算，包含报价维护。" },
      { key: "production", label: "生产管理", description: "装配与注塑日报录入、修改、导出及生产汇总。" },
      { key: "hr", label: "人事管理", description: "员工资料查看、录入与维护。" },
      { key: "tools", label: "公共工具", description: "技术资料与生产流程查阅。" },
      { key: CUSTOMER_ACCOUNT_PERMISSION, label: `查看${CUSTOMER_ACCOUNT_TITLE}`, description: "查看全部第三方账号、打开网站和复制当前密码。" },
      { key: ENGINEERING_CHANGE_PERMISSION, label: "工程变更", description: "开放工程变更入口及已授权单据，审批按单据分派。" },
      { key: STOCK_PERMISSION, label: "库存查询", description: "查看金蝶各仓库成品、半成品实存数量及批次库位。" },
      { key: INVENTORY_COUNT_PERMISSION, label: "库存盘点", description: "查看分派给自己的月度盘点，维护实盘和差异分析。" },
      { key: SAMPLE_ACCESS, label: "样品管理", description: "发起样品需求、查看本人发起的样品单。" },
      { key: "basic_data", label: "基础资料", description: "商品、客户、供应商与客户商品资料查询。" },
    ],
  },
  {
    key: "actions", title: "页面内操作", description: "单独授权需要额外开放的操作。",
    permissions: [
      { key: SAMPLE_SALES, label: "样品业务清单", description: "查看业务清单。作为跟单负责人时可登记出货及跟进。", requires: SAMPLE_ACCESS },
      { key: SAMPLE_ENGINEERING, label: "样品工程清单", description: "查看工程清单、接单制作、审核及登记寄出。同一张单的制作人与审核人须为不同人员。", requires: SAMPLE_ACCESS },
      ...(assemblySchedulingAvailable ? [{ key: "production_schedule", label: "PMC 装配排单", description: "读取订单与库存、调整并发布装配日计划。", requires: "production" }] : []),
      { key: "production_import", label: "生产日报导入", description: "导入 Excel 并全量覆盖日报数据，需先开通生产管理。", requires: "production" },
      { key: "product_drawing_manage", label: "商品图纸管理", description: "上传、确认后直接发布和停用商品图纸，无需审核。" },
      { key: "engineering_submit", label: "产品标准提交审核", description: "新增、复制、修改标准草稿，并选择审核人提交。" },
      { key: "engineering_publish", label: "产品标准直接发布", description: "新建标准、修改已发布标准及本人草稿时可保存并直接生效，保留版本记录并按配置发送公告。", requires: "engineering_submit" },
      { key: "engineering_retire", label: "直接停用产品标准", description: "直接停用已发布标准，并可被指定审核停用申请。" },
      { key: "engineering_review", label: "标准审核管理", description: "查看工作版本及审核旧待审记录。新申请仅由指定审核人处理。" },
    ],
  },
];

export function summarizeUserPermissions(permissions: string[]) {
  return USER_PERMISSION_SECTIONS.map(section => ({
    key: section.key,
    labels: section.permissions.filter(permission => permissions.includes(permission.key)).map(permission => permission.label),
  }));
}
