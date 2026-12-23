import { Button, Dropdown, Space } from 'antd';
import { DownOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import { SAMPLE_ACTION } from '../../../server/shared/sample-access.ts';
import type { SampleAction, SampleDetail, SampleListRow } from '../../types/samples';
import { SampleReviewConfirm } from './SampleReviewConfirm';

const primaryActions: SampleAction[] = ['assign', 'finishProduction', 'approve', 'ship', 'editRegistration', 'editShipment', 'followUp'];
const secondaryActions: SampleAction[] = ['delegateProduction', 'returnReview', 'reassignReview', 'editRequest', 'scrap', 'cancel', 'setSchedule', 'reassign', 'editShipment', 'complete'];

interface Props {
  row: SampleListRow;
  mobile: boolean;
  busy: boolean;
  loading: boolean;
  onAction: (action: SampleAction) => Promise<void>;
  onApprove: (detail: SampleDetail) => Promise<void>;
  onResend: () => void;
  onOpen: () => void;
}

export function SampleRowActions({ row, mobile, busy, loading, onAction, onApprove, onResend, onOpen }: Props) {
  if (row.historical) return null;
  const actions = row.actions ?? [];
  const direct = primaryActions.filter(action => actions.includes(action));
  if (actions.includes('returnReview')) direct.push('returnReview');
  if (actions.includes('editRequest') && ['pending_intake', 'pending_production', 'in_production'].includes(row.status)) {
    direct.push('editRequest');
  }
  const visible = direct.slice(0, mobile ? 2 : direct.length);
  const canResend = row.status === 'shipped' || row.status === 'completed';
  const moreResend = canResend && mobile && visible.length >= 2;
  const menu: NonNullable<MenuProps['items']> = secondaryActions.filter(action => actions.includes(action) && !visible.includes(action))
    .map(action => ({ key: action, label: SAMPLE_ACTION[action], danger: action === 'cancel' || action === 'scrap',
      onClick: () => void onAction(action) }));
  if (moreResend) menu.unshift({ key: 'resend', label: '复寄', onClick: onResend });
  return <Space size={4} wrap>
    {visible.map((action, index) => {
      const button = <Button key={action} variant={index ? 'link' : 'filled'}
        color={action === 'returnReview' ? 'danger' : 'primary'} size="small" disabled={busy}
        loading={loading && index === 0} onClick={action === 'approve' ? undefined : () => void onAction(action)}>
        {action === 'assign' ? '接单制作' : action === 'editRegistration' ? '修改寄样信息' : SAMPLE_ACTION[action]}
      </Button>;
      return action === 'approve' ? <SampleReviewConfirm key={action} id={row.id} busy={busy}
        onConfirm={onApprove} onOpenDetail={onOpen}>{button}</SampleReviewConfirm> : button;
    })}
    {!visible.length && !canResend && !row.actions && row.myTask &&
      <Button type="link" size="small" onClick={onOpen}>去处理</Button>}
    {canResend && !moreResend && <Button type="link" size="small" aria-label={'复寄 ' + row.number}
      disabled={busy || loading} onClick={() => void onResend()}>复寄</Button>}
    {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}>
      <Button type="text" size="small" disabled={busy} loading={loading && !visible.length} aria-label={'更多操作 ' + row.number}>
        更多 <DownOutlined />
      </Button>
    </Dropdown>}
  </Space>;
}
