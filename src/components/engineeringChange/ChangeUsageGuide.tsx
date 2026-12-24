import { Drawer, Typography } from 'antd';
import styles from './EngineeringChange.module.css';

const steps = [
  { role: '申请人', title: '提交工程变更', text: '选择变更类型和生效方式，说明变更内容。可批量粘贴内部料号，核对匹配结果后添加附件和抄送人。选择会签部门并调整顺序，检查右侧流程图后提交 PMC 评估。' },
  { role: 'PMC', title: '评估库存和处置', text: '先判断库存和在制品是否受影响。受影响但无需报废时可统一选择处置方式，限定客户时注明适用范围。需报废时按批次登记数量和处置计划。有待报废量时选择不良品所在部门。涉及多个部门时，指定一个实际涉及的主责部门统一开单。无需报废时直接提交会签。' },
  { role: '开单部门主管', title: '开具报废申请单', text: '在待办中核对拟报废明细，上传已开具的报废申请单，再提交会签。' },
  { role: '部门主管', title: '按顺序会签', text: '核实本部门的现场物料和在制品。旧料用完再切换时选「继续自然消耗」，无需填写明细。需报废时关联 PMC 已列明细，有新增或数量不符时退回 PMC 汇总，再按新方案会签。' },
  { role: '仓库', title: '登记报废并复核', text: '无需报废的单据完成会签后结案。有报废时，仓库在详情底部点击「登记报废」，逐批填写本次实际数量。实际有报废时，上传带报废标识的现场照片及金蝶报废记录截图或 PDF。数量有差异时填写原因并退回 PMC 重评。已进入旧报废流程的单据按原节点办理。' },
];

export function ChangeUsageGuide({ onClose }: { onClose: () => void }) {
  return <Drawer open title="工程变更使用指南" onClose={onClose} size="default">
    <ol className={styles.guideSteps}>
      {steps.map(step => <li key={step.role}>
        <Typography.Text type="secondary">{step.role}</Typography.Text>
        <Typography.Title level={5}>{step.title}</Typography.Title>
        <Typography.Paragraph>{step.text}</Typography.Paragraph>
      </li>)}
    </ol>
    <Typography.Paragraph>管理员和申请人可以从当前节点催办。在流程图下方展开「企微投递记录」，可查看提醒是否送达。</Typography.Paragraph>
  </Drawer>;
}
