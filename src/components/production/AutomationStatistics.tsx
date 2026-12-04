import { Card, Progress, Table } from 'antd';
import { AppstoreOutlined, CheckCircleOutlined, DashboardOutlined, WarningOutlined } from '@ant-design/icons';
import type { AutomationSummary } from '../../types/automationData';
import { automationTimeLabel } from '../../lib/automationDisplay';
import styles from './AutomationStatistics.module.css';

const countLabel = (value: number | null | undefined) => value?.toLocaleString('zh-CN') ?? '—';

function rateLabel(rate: number | null | undefined) {
  return rate == null ? '—' : (rate * 100).toFixed(2) + '%';
}

export function AutomationStatistics({ summary }: { summary?: AutomationSummary }) {
  const metrics = [
    { title: '总产量', value: countLabel(summary?.total), suffix: '件', icon: <AppstoreOutlined />, theme: styles.output },
    { title: '初筛良率', value: rateLabel(summary?.yieldRate), icon: <DashboardOutlined />, theme: styles.yield },
    { title: 'NG 数', value: countLabel(summary?.ng), suffix: '件', icon: <WarningOutlined />, theme: styles.ng },
    { title: 'OK 数', value: countLabel(summary?.ok), suffix: '件', icon: <CheckCircleOutlined />, theme: styles.ok },
  ];
  const stations = [0, 1].map(index => {
    const station = summary?.stations[index];
    const ok = station?.ok ?? null;
    const ng = station?.ng ?? null;
    const rate = ok !== null && ng !== null && ok + ng > 0 ? ok / (ok + ng) : null;
    return { name: (index + 1) + '号位', ok, ng, rate };
  });

  return (
    <>
      <div className={styles.metrics}>
        {metrics.map(({ title, value, suffix, icon, theme }) => (
          <div className={[styles.metric, theme].join(' ')} key={title}>
            <div className={styles.metricLabel}>{icon}{title}</div>
            <div className={styles.metricValue}>{value}{suffix && value !== '—' && <span>{suffix}</span>}</div>
            {title === '初筛良率' && summary?.yieldRate != null &&
              <Progress percent={summary.yieldRate * 100} showInfo={false} size="small" aria-label="良率" />}
          </div>
        ))}
      </div>
      <p className={styles.yieldNote}>
        <strong>良率说明</strong>
        自动化初筛采用比产品实际规格更严格的上下公差，因此初筛良率通常低于按实际公差判定的良率。初筛未通过的产品将进行二次筛选，确认是否符合产品质量要求。
      </p>
      <Card size="small" title="工位质量" className={styles.stations}>
        <div className={styles.coverage}>
          {summary?.coverage
            ? (summary.counterDiscontinuity ? '快照范围 ' : '统计覆盖 ') + summary.coverage.map(automationTimeLabel).join(' 至 ')
            : '所选时段至少需要两条计数快照才能计算产量和良率。'}
        </div>
        {summary?.counterDiscontinuity && (
          <div className={styles.coverage}>部分计数回落、缺失或总数对不上。产量和良率仅统计计数完整且一致的区间。</div>
        )}
        <Table
          size="small"
          rowKey="name"
          pagination={false}
          dataSource={stations}
          columns={[
            { title: '工位', dataIndex: 'name' },
            { title: 'OK 数', dataIndex: 'ok', align: 'right', render: countLabel },
            { title: 'NG 数', dataIndex: 'ng', align: 'right', render: countLabel },
            { title: '良率', dataIndex: 'rate', align: 'right', render: rateLabel },
          ]}
        />
      </Card>
    </>
  );
}
