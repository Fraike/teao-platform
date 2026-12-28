import { Card, Typography } from 'antd';
import { SAMPLE_STAGE_LABELS, SAMPLE_STAGES } from '../../../server/shared/sample-access.ts';
import type { SampleStatus } from '../../types/samples';
import styles from './Samples.module.css';

const steps = [
  { key: 'draft', title: '填写需求', text: '发起人核对产品、扭矩和数量。' },
  { key: 'making', title: SAMPLE_STAGE_LABELS.making, text: '接单／制作人按需求型号和数量完成样品后签字。' },
  { key: 'confirming', title: SAMPLE_STAGE_LABELS.confirming, text: '制作签字后，由审核人核对样品并签字。' },
  { key: 'sending', title: SAMPLE_STAGE_LABELS.sending, text: '审核通过后，工程人员、管理员或跟单负责人登记快递公司和单号。' },
  { key: 'sent', title: SAMPLE_STAGE_LABELS.sent, text: '整单已寄出，在详情中记录业务跟进。' },
];

function FlowSteps({ status }: { status?: SampleStatus }) {
  if (status === 'cancelled') return <strong>已取消，流程已终止</strong>;
  const current = steps.findIndex(step => step.key === (status ? SAMPLE_STAGES[status] : 'draft'));
  return <>
    <ol className={styles.flowSteps}>
      {steps.map((step, index) => <li key={step.key} aria-current={index === current ? 'step' : undefined}
        data-state={index === current ? 'current' : index < current ? 'done' : 'pending'}>
        <strong>{step.title}</strong><span>{step.text}</span>
      </li>)}
    </ol>
    <Typography.Text type="secondary" className={styles.flowNote}>
      审核退回后，样品单回到待制作，制作人处理后重新签字。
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
