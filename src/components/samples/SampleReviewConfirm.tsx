import { demandTorque } from '../../../server/shared/sample-torque.ts';
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { Button, Popconfirm, Space, Typography } from 'antd';
import { sampleError, samplesApi } from '../../lib/samples';
import type { SampleDetail } from '../../types/samples';
import styles from './Samples.module.css';

interface Props {
  id: string;
  detail?: SampleDetail;
  busy: boolean;
  onConfirm: (snapshot: SampleDetail) => void | Promise<void>;
  onOpenDetail?: () => void;
  children: ReactElement;
}

export function SampleReviewConfirm({ id, detail, busy, onConfirm, onOpenDetail, children }: Props) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<SampleDetail>();
  const [error, setError] = useState('');
  const load = useRef<AbortController>(null);

  useEffect(() => () => load.current?.abort(), []);

  function changeOpen(next: boolean) {
    load.current?.abort();
    setOpen(next);
    setSnapshot(undefined);
    setError('');
    if (!next) return;
    if (detail) {
      setSnapshot(detail);
      return;
    }
    const controller = new AbortController();
    load.current = controller;
    void samplesApi.get(id, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      if ('version' in data && data.actions.includes('approve')) setSnapshot(data);
      else setError('这张单已无法审核，请关闭后刷新清单。');
    }).catch(reason => { if (!controller.signal.aborted) setError(sampleError(reason)); });
  }

  const production = snapshot?.history.find(entry => entry.round === snapshot.round && entry.signature === 'production');
  const attachments = snapshot?.attachments.filter(file => file.round === snapshot.round) ?? [];
  return <Popconfirm open={open} onOpenChange={changeOpen} placement="top" title="确认由本人审核签字？"
    okText="确认签字" cancelText="取消" okButtonProps={{ disabled: !snapshot || busy, loading: busy }}
    onConfirm={async () => {
      if (!snapshot) return;
      await onConfirm(snapshot);
      changeOpen(false);
    }}
    description={snapshot ? <div className={styles.approvalContent}>
      <Space orientation="vertical" size={4}>
        <Typography.Text strong>{snapshot.number} · 第 {snapshot.round} 轮</Typography.Text>
        {snapshot.items.map((item, index) => <Typography.Text key={index}>
          {item.model} · {item.quantity ?? '—'} 个 · 需求扭矩 {demandTorque(item.requestedTorque) || '—'} · 实际扭矩 {item.actualTorque || '未填写'}
        </Typography.Text>)}
        <Typography.Text className={styles.values}>制作备注 {production?.note || '—'}</Typography.Text>
        {attachments.length > 0 && <Typography.Text>附件 {attachments.map(file => file.name).join('、')}</Typography.Text>}
        {onOpenDetail && <Button type="link" size="small" onClick={() => { changeOpen(false); onOpenDetail(); }}>查看样品详情</Button>}
      </Space>
    </div> : error || '正在读取本轮制作结果…'}>
    {children}
  </Popconfirm>;
}
