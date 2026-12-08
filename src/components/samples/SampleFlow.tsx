import { Card, Typography } from 'antd';
import { SAMPLE_PRIMARY_REVIEWER_NAME, SAMPLE_STAGE_LABELS, SAMPLE_STAGES } from '../../../server/shared/sample-access.ts';
import type { SampleStatus } from '../../types/samples';
import styles from './Samples.module.css';

const steps = [
  { key: 'draft', title: '填写需求', text: '发起人核对产品、扭矩和数量。' },
  { key: 'making', title: SAMPLE_STAGE_LABELS.making, text: '工程分派，制作人核对商品和数量后完工签字。' },
  { key: 'confirming', title: SAMPLE_STAGE_LABELS.confirming, text: '检验人先签字，合格后由' + SAMPLE_PRIMARY_REVIEWER_NAME + '或改派审核人签字。' },
  { key: 'sending', title: SAMPLE_STAGE_LABELS.sending, text: '审核通过后，跟单负责人或管理员登记顺丰单号。' },
  { key: 'sent', title: SAMPLE_STAGE_LABELS.sent, text: '整单已寄出，在详情中记录业务跟进。' },
];

function FlowSteps({ status }: { status?: SampleStatus }) {
  const current = steps.findIndex(step => step.key === (status ? SAMPLE_STAGES[status] : 'draft'));
  return <>
    <ol className={styles.flowSteps}>
      {steps.map((step, index) => <li key={step.key} aria-current={index === current ? 'step' : undefined}
        data-state={index === current ? 'current' : index < current ? 'done' : 'pending'}>
        <strong>{step.title}</strong><span>{step.text}</span>
      </li>)}
    </ol>
    <Typography.Text type="secondary" className={styles.flowNote}>
      检验不合格、审核退回或寄出前发生技术变更，回到待制作并重新签字。
    </Typography.Text>
  </>;
}

export function SampleFlow({ status }: { status?: SampleStatus }) {
  return <>
    <Card title="样品流程" size="small" className={styles.flowCard}><FlowSteps status={status} /></Card>
    <details className={styles.mobileFlow}>
      <summary>查看样品流程</summary><FlowSteps status={status} />
    </details>
  </>;
}
