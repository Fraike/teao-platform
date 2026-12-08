import { Alert, Button, Card, Descriptions } from 'antd';
import { productBinary, saveProductBlob } from '../../lib/productFiles';
import type { SampleHistoryDetail } from '../../types/sampleHistory';
import { useState } from 'react';
import styles from './Samples.module.css';

export function SampleHistoryDetailView({ detail }: { detail: SampleHistoryDetail }) {
  const [error, setError] = useState('');
  const sources = detail.sources.slice().sort((a, b) => Number(b.department === 'engineering') - Number(a.department === 'engineering'));
  return <div className={styles.stack}>
    {error && <Alert type="error" showIcon title={error} />}
    <Card size="small" title="历史样品概况"><Descriptions column={{ xs: 1, sm: 2 }} size="small" items={[
      { key: 'status', label: '状态', children: '历史已结束' },
      { key: 'customer', label: '客户', children: detail.customer || '—' },
      { key: 'models', label: '型号', children: detail.models.join('、') || '—' },
      { key: 'qty', label: '数量', children: detail.quantity || '—' },
      { key: 'date', label: '工程日期', children: detail.engineeringDate || '—' },
      { key: 'shipped', label: '寄样日期', children: detail.shippedOn || '—' },
      ...(detail.project ? [{ key: 'project', label: '客户项目号', children: detail.project }] : []),
      ...(detail.owner ? [{ key: 'owner', label: '跟单负责人', children: detail.owner }] : []),
    ]} /></Card>
    {sources.map(source => <Card key={source.key} size="small"
      title={(source.department === 'engineering' ? '工程制作记录' : '业务寄送记录') + ' · ' + source.sheet + ' 第 ' + source.rowNumber + ' 行'}
      extra={<Button size="small" onClick={() => {
        setError('');
        void productBinary('/api/samples/archives/' + encodeURIComponent(source.archiveId) + '/download')
          .then(blob => saveProductBlob(blob, source.fileName))
          .catch(reason => setError(reason instanceof Error ? reason.message : '无法下载原表'));
      }}>下载来源原件</Button>}>
      <Descriptions column={{ xs: 1, sm: 2 }} size="small"
        items={Object.entries(source.values).map(([label, value]) => ({
          key: label, label: label.replace(/\s*\n\s*/g, ''), children: <span className={styles.values}>{value || '—'}</span>,
        }))} />
    </Card>)}
  </div>;
}
