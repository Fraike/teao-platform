import { STANDARD_CATEGORY_NAMES } from './product-classification.ts';

export const CATEGORY_SEED = [
  {
    key: "gear_damper",
    name: STANDARD_CATEGORY_NAMES.gear_damper,
    fields: [
      { key: "torque_standard", label: "扭矩标准" },
      { key: "test_standard", label: "夏季／常规测试标准gf.cm" },
      { key: "winter_test_standard", label: "冬季测试标准" },
      { key: "marking", label: "打点颜色/喷码" },
      { key: "gear_spec", label: "齿轮规格" },
      { key: "remark", label: "备注" },
      { key: "import_note", label: "附加说明" },
    ],
  },
  {
    key: "barrel_damper",
    name: STANDARD_CATEGORY_NAMES.barrel_damper,
    fields: [
      { key: "torque_standard", label: "扭矩标准" },
      { key: "test_standard", label: "夏季／常规测试标准" },
      { key: "winter_test_standard", label: "冬季测试标准" },
      { key: "marking", label: "打点颜色/喷码" },
      { key: "rib_return", label: "筋条是否归位" },
      { key: "remark", label: "备注" },
      { key: "import_note", label: "附加说明" },
    ],
  },
  {
    key: "rack_damper",
    name: STANDARD_CATEGORY_NAMES.rack_damper,
    fields: [
      { key: "torque_standard", label: "扭矩标准" },
      { key: "test_standard", label: "夏季／常规测试标准" },
      { key: "winter_test_standard", label: "冬季测试标准" },
      { key: "marking", label: "打码" },
      { key: "torque_direction", label: "扭矩方向" },
      { key: "lock_direction", label: "装锁方向" },
      { key: "remark", label: "备注" },
      { key: "import_note", label: "附加说明" },
    ],
  },
  {
    key: "lock_sync",
    name: STANDARD_CATEGORY_NAMES.lock_sync,
    fields: [
      { key: "torque_standard", label: "扭矩标准" },
      { key: "test_standard", label: "夏季／常规测试标准" },
      { key: "winter_test_standard", label: "冬季测试标准" },
      { key: "marking", label: "打点颜色" },
      { key: "spring", label: "弹簧" },
      { key: "remark", label: "备注" },
      { key: "import_note", label: "附加说明" },
    ],
  },
  {
    key: "air_pull_cord",
    name: STANDARD_CATEGORY_NAMES.air_pull_cord,
    fields: [
      { key: "torque_standard", label: "扭矩标准" },
      { key: "test_standard", label: "夏季／常规测试标准" },
      { key: "winter_test_standard", label: "冬季测试标准" },
      { key: "marking", label: "喷码" },
      { key: "clip", label: "扣件" },
      { key: "seat", label: "下座" },
      { key: "axis_core", label: "轴芯" },
      { key: "spring", label: "弹簧" },
      { key: "pull_cord", label: "拉绳" },
      { key: "remark", label: "备注" },
      { key: "import_note", label: "附加说明" },
    ],
  },
  {
    key: "air_pull_handle",
    name: STANDARD_CATEGORY_NAMES.air_pull_handle,
    fields: [
      { key: "torque_standard", label: "扭矩标准" },
      { key: "test_standard", label: "夏季／常规测试标准" },
      { key: "winter_test_standard", label: "冬季测试标准" },
      { key: "marking", label: "喷码" },
      { key: "material", label: "物料" },
      { key: "remark", label: "备注" },
      { key: "import_note", label: "附加说明" },
    ],
  },
  {
    key: "sanitary_damper",
    name: STANDARD_CATEGORY_NAMES.sanitary_damper,
    fields: [
      { key: "customer_model", label: "客户型号", group: "基本信息" },
      { key: "part_type", label: "产品部位", group: "基本信息", variant: "component" },
      ...[
        ["product_standard", "产品标准"], ["actual_torque", "实际扭矩（kg，原表）"],
        ["oil_no", "使用油号"], ["fall_time", "下落时间"], ["step", "下座台阶"],
        ["length", "产品长度"], ["marking", "印字"],
      ].map(([key, label]) => ({ key, label, group: "产品参数", variant: "component" })),
      ...[ ["lid", "盖", "盖标准"], ["seat", "座垫", "座垫标准"] ].flatMap(([prefix, name, group]) => [
        { key: `${prefix}_standard`, label: `${name}·标准`, variant: "paired", group },
        { key: `${prefix}_torque`, label: `${name}·实际扭矩（kg，原表）`, variant: "paired", group },
        { key: `${prefix}_oil`, label: `${name}·使用油号`, variant: "paired", group },
        { key: `${prefix}_fall_time`, label: `${name}·下落时间`, variant: "paired", group },
        { key: `${prefix}_step`, label: `${name}·下座台阶`, variant: "paired", group },
        { key: `${prefix}_length`, label: `${name}·产品长度`, variant: "paired", group },
        { key: `${prefix}_marking`, label: `${name}·印字`, variant: "paired", group },
      ]),
      { key: "remark", label: "公共备注", group: "公共说明" },
      { key: "import_note", label: "来源附加说明", group: "公共说明" },
    ],
  },
];

export const sampleCategories = CATEGORY_SEED.map(category => ({
  ...category,
  fields: category.fields.filter(f => !('variant' in f && f.variant === 'paired') &&
    !['remark', 'import_note', 'actual_torque', 'oil_no', 'customer_model', 'torque_standard'].includes(f.key)),
}));
