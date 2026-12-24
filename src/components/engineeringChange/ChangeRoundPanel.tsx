import { siteSummary } from '../../../server/shared/engineering-change-content.ts';
import { useIsMobile } from '../../lib/useIsMobile';
import { Card, Space, Table, Tag, Typography } from 'antd';
import { allocationLabel, changeTime } from '../../lib/engineeringChange';
import { allocationSource, applicationContent, roundAffectedMaterials } from '../../../server/shared/engineering-change-content.ts';
import type { ChangeAllocation, ChangeRound } from '../../types/engineeringChange';
import { ChangeAttachmentList } from './ChangeAttachmentList';
import styles from './EngineeringChange.module.css';

interface Props {
  round: ChangeRound;
  changeId: string;
  people: Record<string, string>;
  history?: boolean;
}

export function ChangeRoundPanel({ round, changeId, people, history }: Props) {
  const isMobile = useIsMobile();
  const materials = roundAffectedMaterials(round);
  return <Space orientation="vertical" className={styles.stack}>
    {history && <>
      <Typography.Text strong>{round.draft.title}</Typography.Text>
      <Typography.Paragraph className={styles.contentText}>{applicationContent(round.draft)}</Typography.Paragraph>
      <ChangeAttachmentList changeId={changeId} files={round.draft.attachments ?? []} />
    </>}
    <Typography.Text type="secondary">PMC 评估 · {changeTime(round.at)}</Typography.Text>
    {round.keepDisposition && <Tag color="blue">无需报废 · {round.keepDisposition}</Tag>}
    {round.noImpact && <Tag>无受影响库存及在制品</Tag>}
    {materials.length > 0 && <details open={materials.length <= 3}><summary>受影响物料（{materials.length}）</summary>
      {materials.map(row => <div className={styles.contentText} key={row.id}>{row.code} · {row.name}</div>)}</details>}
    {round.note && <Typography.Paragraph className={styles.contentText}>{round.note}</Typography.Paragraph>}
    {round.lines.length > 0 && (isMobile ? <div className={styles.mobileAllocations}>
      {round.lines.map((row, index) => <Card key={index} size="small" title={allocationLabel(row, materials)}>
        <Space size={8} wrap><span>仓库实存 {row.stock}</span>
          {row.semi !== undefined && <span>入库半成品 {row.semi}</span>}
          <span>在制 {row.wip}</span><span>拟报废 {row.scrap}</span>
        </Space>
        <div>{allocationSource(row)}{row.checkedAt && ` · ${changeTime(row.checkedAt)}`}</div>
        {row.disposition && <div>剩余处置 · {row.disposition}</div>}
      </Card>)}
    </div> : <Table<ChangeAllocation> dataSource={round.lines} pagination={false} size="small" scroll={{ x: 1120 }}
      rowKey={(_, index) => String(index)} columns={[
        { title: '物料 / 位置 / 批次 / 单位', render: (_, row) => allocationLabel(row, materials) },
        { title: '仓库实存', dataIndex: 'stock' }, ...(round.lines.some(row => row.semi !== undefined) ? [{ title: '入库半成品', dataIndex: 'semi' }] : []), { title: '在制', dataIndex: 'wip' },
        { title: '拟报废', dataIndex: 'scrap' }, { title: '数量来源', render: (_, row) => allocationSource(row) },
        { title: '核对时间', render: (_, row) => row.checkedAt ? changeTime(row.checkedAt) : '—' },
        { title: '剩余处置', dataIndex: 'disposition' },
      ]} />)}
    {round.scrapDepartment && <Typography.Paragraph>
      报废开单部门 · {round.scrapDepartment}
      {round.qualityUserId && ` · 处理人 ${people[round.qualityUserId] ?? round.qualityUserId}`}
    </Typography.Paragraph>}
    {round.scrapRequest && <section>
      <Typography.Text strong>报废申请单</Typography.Text>
      <Typography.Paragraph type="secondary">
        {people[round.scrapRequest.userId] ?? round.scrapRequest.userId} · {changeTime(round.scrapRequest.at)}
        {round.scrapRequest.round !== round.number && ` · 沿用第 ${round.scrapRequest.round} 轮`}
      </Typography.Paragraph>
      <ChangeAttachmentList changeId={changeId} files={[round.scrapRequest.file]} />
    </section>}
    {round.withdrawal ? <Typography.Paragraph className={styles.contentText}>
      撤回评估 · {people[round.withdrawal.actor] ?? round.withdrawal.actor} · {changeTime(round.withdrawal.at)} · {round.withdrawal.note}
    </Typography.Paragraph> : round.reviewers.map(row => <div key={row.name} className={styles.reviewer}>
      <Tag color={row.decision === 'approved' ? 'success' : row.decision === 'returned' ? 'error' : 'default'}>
        {row.decision === 'approved' ? '已通过' : row.decision === 'returned' ? '已退回' : '未审批'}
      </Tag>
      <Typography.Text className={styles.contentText}>{[row.name, people[row.userId] ?? row.userId, row.at && changeTime(row.at), siteSummary(row.siteCheck), row.note]
        .filter(Boolean).join(' · ')}</Typography.Text>
    </div>)}
  </Space>;
}
