import { Button, Dropdown } from 'antd';
import styles from './Samples.module.css';
import { DownOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import { SAMPLE_ACTION } from '../../../server/shared/sample-access.ts';
import type { SampleAction, SampleDetail, SampleListRow } from '../../types/samples';
import { SampleReviewConfirm } from './SampleReviewConfirm';

const primaryActions: SampleAction[] = ['assign', 'finishProduction', 'approve', 'ship', 'followUp'];
const secondaryActions: SampleAction[] = ['delegateProduction', 'returnReview', 'reassignReview', 'editRequest', 'cancel', 'setSchedule', 'reassign', 'editRegistration', 'editShipment', 'complete'];

const shortLabels: Partial<Record<SampleAction, string>> = {
  assign: '接单制作', finishProduction: '制作签字', approve: '审核签字', editRegistration: '修改寄样信息',
};

interface Props {
  row: SampleListRow;
  busy: boolean;
  loading: boolean;
  onAction: (action: SampleAction) => Promise<void>;
  onApprove: (detail: SampleDetail) => Promise<void>;
  onResend: () => void;
  onOpen: () => void;
}

export function SampleRowActions({ row, busy, loading, onAction, onApprove, onResend, onOpen }: Props) {
  if (row.historical) return null;
  const actions = row.actions ?? [];
  const primary = primaryActions.find(action => actions.includes(action));
  const canResend = row.status === 'shipped' || row.status === 'completed';
  const menu: NonNullable<MenuProps['items']> = secondaryActions.filter(action => actions.includes(action))
    .map(action => ({ key: action, label: shortLabels[action] ?? SAMPLE_ACTION[action], danger: action === 'cancel',
      onClick: () => void onAction(action) }));
  if (canResend) menu.push({ key: 'resend', label: '复寄', onClick: onResend });

  const button = primary && <Button type="primary" size="small" disabled={busy} loading={loading}
    onClick={primary === 'approve' ? undefined : () => void onAction(primary)}>
    {shortLabels[primary] ?? SAMPLE_ACTION[primary]}
  </Button>;
  return <div className={styles.rowActions}>
    {primary === 'approve' && button ? <SampleReviewConfirm id={row.id} busy={busy}
      onConfirm={onApprove} onOpenDetail={onOpen}>{button}</SampleReviewConfirm> : button}
    {!canResend && !row.actions && row.myTask &&
      <Button type="primary" size="small" disabled={busy} onClick={onOpen}>去处理</Button>}
    {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }} disabled={busy || loading}>
      <Button type="link" size="small" loading={loading && !primary} aria-label={'更多操作 ' + row.number}>
        更多 <DownOutlined />
      </Button>
    </Dropdown>}
  </div>;
}
