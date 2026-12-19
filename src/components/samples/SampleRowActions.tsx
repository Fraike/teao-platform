import { Button, Dropdown, Space } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import { SAMPLE_ACTION } from '../../../server/shared/sample-access.ts';
import type { SampleAction, SampleDetail, SampleListRow } from '../../types/samples';
import { SampleReviewConfirm } from './SampleReviewConfirm';

const primaryActions: SampleAction[] = ['editRegistration', 'assign', 'finishProduction', 'approve', 'ship', 'followUp'];
const secondaryActions: SampleAction[] = ['delegateProduction', 'returnReview', 'reassignReview', 'editRequest', 'scrap', 'cancel', 'setSchedule', 'reassign', 'correctShipment', 'complete'];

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
    .map(action => ({ key: action, label: SAMPLE_ACTION[action], onClick: () => void onAction(action) }));
  if (primary && primary !== 'editRegistration' && canResend) menu.push({ key: 'resend', label: '复寄', onClick: onResend });
  return <Space size={0}>
    {primary === 'approve' ? <SampleReviewConfirm id={row.id} busy={busy} onConfirm={onApprove} onOpenDetail={onOpen}>
      <Button type="link" size="small" disabled={busy} loading={loading}>{SAMPLE_ACTION.approve}</Button>
    </SampleReviewConfirm> : primary ? <Button type="link" size="small" disabled={busy} loading={loading}
      onClick={() => void onAction(primary)}>{primary === 'assign' ? '接单制作' : SAMPLE_ACTION[primary]}</Button>
      : !canResend && !row.actions && row.myTask ? <Button type="link" size="small" onClick={onOpen}>去处理</Button> : null}
    {canResend && (!primary || primary === 'editRegistration') && <Button type="link" size="small" aria-label={'复寄 ' + row.number}
      disabled={busy || loading} onClick={onResend}>复寄</Button>}
    {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}>
      <Button type="link" size="small" disabled={busy} loading={loading && !primary} aria-label={'更多操作 ' + row.number}>
        更多 <DownOutlined />
      </Button>
    </Dropdown>}
  </Space>;
}
