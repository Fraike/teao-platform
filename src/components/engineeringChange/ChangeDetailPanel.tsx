import { useAuthStore } from '../../lib/authStore';
import { useIsMobile } from '../../lib/useIsMobile';
import { Alert, App, Button, Card, Collapse, Input, Space, Tag, Typography } from 'antd';
import { changeAction, changeApi, changeDeliveryStatuses, changeTime, errorText } from '../../lib/engineeringChange';
import type { ChangeAction, ChangeDetail, ChangeDraft, ChangeDraftTransfer } from '../../types/engineeringChange';
import { assessmentSummary, applicationContent, changeCcRecipients } from '../../../server/shared/engineering-change-content.ts';
import { openChangePrint } from '../../lib/engineeringChangePrint';
import { ChangeRoundPanel } from './ChangeRoundPanel';
import { ChangeScrapRecords } from './ChangeScrapRecords';
import { ChangeAttachmentList } from './ChangeAttachmentList';
import { ChangeStateTag } from './ChangeStateTag';
import { ChangeFlow } from './ChangeFlow';
import { ChangeAssessmentPanel } from './ChangeAssessmentPanel';
import { ChangeDraftForm } from './ChangeDraftForm';
import styles from './EngineeringChange.module.css';

interface Props {
  detail: ChangeDetail;
  viewDeliveries?: string;
  busy: boolean;
  error: string;
  onAction: (action: ChangeAction) => void;
  onAssess: (values: object, version: number) => void;
  onReminded: (detail: ChangeDetail) => void;
  onSave: (draft: ChangeDraft, submit: boolean, transfer: ChangeDraftTransfer) => void;
}

export function ChangeDetailPanel({ detail, viewDeliveries, busy, error, onAction, onAssess, onSave, onReminded }: Props) {
  const isMobile = useIsMobile();
  const { change, actions, people, deliveries } = detail;
  const { draft } = change;
  const admin = useAuthStore(state => state.user?.role === 'admin');
  const closure = deliveries.find(row => row.event === 'closure');
  const { message, modal } = App.useApp();
  const latest = change.status !== 'draft' && change.status !== 'assessment' ? change.rounds.at(-1) : undefined;
  const past = latest ? change.rounds.slice(0, -1) : change.rounds;
  const submittedAt = change.submittedAt ?? change.history.find(row => row.action === 'submit')?.at;
  const cc = changeCcRecipients(change);
  const copyStatuses = new Map(deliveries.filter(row => row.event === 'cc').map(row => [`${row.userId}:${row.generation}`, row.status]));
  async function copyLink() {
    const url = new URL(`/engineering-changes?changeId=${encodeURIComponent(change.id)}`, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      void message.success('已复制单据链接');
    } catch {
      modal.info({ title: '复制单据链接', okText: '关闭',
        content: <Input readOnly aria-label="单据链接" value={url} onFocus={event => event.currentTarget.select()} /> });
    }
  }
  async function print() {
    try {
      await openChangePrint(async () => {
        const { data } = await changeApi.get(change.id);
        if (data.change.status === 'draft') throw new Error('单据已退回草稿，重新提交后可打印');
        return data;
      }, new URL('../../lib/engineeringChangePrint.css', import.meta.url).href);
    }
    catch (reason) { void message.error(errorText(reason)); }
  }
  const name = (id: string) => people[id] ?? id;
  const title = [change.number, draft.title].filter(Boolean).join(' · ');
  const status = <ChangeStateTag status={change.status} tasks={detail.tasks} closedAt={change.updatedAt} prominent />;
  const canAssess = actions.includes('assess');
  const availableActions = actions.filter(action => action !== 'save' && action !== 'submit' &&
    (!canAssess || (action !== 'assess' && action !== 'return')));
  const pastRounds = past.length > 0 && <Collapse items={[...past].reverse().map(round => ({
    key: String(round.number), label: `第 ${round.number} 轮${round.withdrawal ? '评估已撤回' : '评估与会签'} · ${changeTime(round.at)}`,
    children: <ChangeRoundPanel round={round} changeId={change.id} people={people} history />,
  }))} />;

  if (actions.includes('save')) {
    return <ChangeDraftForm key={`${change.id}:${change.version}`} title={title} titleExtra={status} error={error}
      changeId={change.id} creatorId={change.creator} previousDepartments={change.assignment?.departments.map(row => row.name)}
      detail={detail} viewDeliveries={viewDeliveries} onReminded={onReminded} draft={draft} busy={busy} onSave={onSave} pastRounds={pastRounds}
      onDiscard={actions.includes('discard') ? () => onAction('discard') : undefined} />;
  }

  const actionBar = availableActions.length > 0 && <footer className={styles.detailFooter} aria-label="单据办理">
      {availableActions.map(action => <Button key={action}
        type={['approve', 'confirm', 'record', 'recordAndVerify', 'fileScrapRequest'].includes(action) ? 'primary' : 'default'}
        danger={action === 'withdraw' || action === 'withdrawAssessment'} disabled={busy} onClick={() => onAction(action)}>{changeAction[action]}</Button>)}
    </footer>;

  return <div className={styles.flowLayout}><Space orientation="vertical" className={styles.stack} size="middle">
    {admin && closure && ['uncertain','cancelled','failed','disabled','link_unconfigured','group_unverified'].includes(closure.status) &&
      <Alert type="warning" showIcon title="特澳内部群结案公告待处理"
        description={closure.status === 'cancelled' ? '公告已取消，请核实群内未收到后再补发。' : closure.failureReason || changeDeliveryStatuses[closure.status]} action={<Button onClick={() => modal.confirm({
          title: '确认已核实特澳内部群未收到此公告？', okText: '确认补发',
          onOk: async () => {
            try { onReminded((await changeApi.retryClosure(change.id, closure.generation)).data); }
            catch (reason) { void message.error(errorText(reason)); }
          },
        })}>补发公告</Button>} />}
    <Card>
      <header className={styles.detailHeader}>
        <div className={styles.changeHeading}>
          <Typography.Text type="secondary" strong>{change.number}</Typography.Text>
          {status}
        </div>
        <Typography.Title level={3} className={styles.detailTitle}>{draft.title || '未命名草稿'}</Typography.Title>
        {detail.tasks.length > 0 && <Typography.Text className={styles.contentText}>
          待办人 · {[...new Set(detail.tasks.map(task => name(task.userId)))].join('、')}
        </Typography.Text>}
      </header>
      {error && !canAssess && <Alert type="error" showIcon title={error} />}
      {change.status !== 'draft' && <div className={styles.detailActions}>
        <Space wrap>
          <Button size="small" onClick={() => void copyLink()}>复制链接</Button>
          <Button size="small" onClick={() => void print()}>打印 / 保存 PDF</Button>
        </Space>
      </div>}
    </Card>
    <Card size="small" title="申请内容">
      {draft.changeType ? <>
        <Space wrap><Tag color="blue">{draft.changeType}</Tag><Tag>工程物料 {draft.materials.length} 项</Tag>
          {latest?.keepDisposition && <Tag color="green">无需报废</Tag>}</Space>
        {(draft.before || draft.after) && <div className={styles.compare}>
          <div><strong>变更前</strong>{draft.before || '—'}</div>
          <div><strong>变更后</strong>{draft.after || '—'}</div>
        </div>}
        <p className={styles.contentText}><strong>生效要求 · </strong>{draft.effective || '待补充'}</p>
        {(draft.content || draft.reason) && <p className={styles.contentText}>{draft.content || draft.reason}</p>}
        {draft.references && <p className={styles.contentText}>资料引用 · {draft.references}</p>}
        {latest && assessmentSummary(latest) && <p className={styles.contentText}>PMC · {assessmentSummary(latest)}</p>}
      </> : <Typography.Paragraph className={styles.contentText}>{applicationContent(draft) || '—'}</Typography.Paragraph>}
      {Boolean(draft.attachments?.length) && <section className={styles.optionalSection}>
        <Typography.Text strong>申请附件</Typography.Text>
        <ChangeAttachmentList changeId={change.id} files={draft.attachments ?? []} />
      </section>}
      <dl className={styles.detailMetadata}>
        <div><dt>发起人</dt><dd>{name(change.creator)}</dd></div>
        {submittedAt && <div><dt>提交时间</dt><dd>{changeTime(submittedAt)}</dd></div>}
        {cc.length > 0 && change.status !== 'draft' && <div className={styles.fullWidth}>
          <dt>抄送</dt>
          <dd><ul className={styles.copyList}>{cc.map(row => {
            const status = copyStatuses.get(`${row.userId}:${row.generation}`) ?? 'queued';
            return <li key={row.userId}><Typography.Text>{name(row.userId)}</Typography.Text>
              <Tag color={status === 'sent' ? 'success' : undefined}>{changeDeliveryStatuses[status] ?? status}</Tag>
            </li>;
          })}</ul></dd>
        </div>}
      </dl>
    </Card>
    {draft.materials.length > 0 && <Card size="small" title={`工程申请物料（${draft.materials.length}）`}>
      <ul className={styles.detailMaterials}>{(isMobile ? draft.materials.slice(0, 3) : draft.materials).map(row => <li key={row.id}>
        <Typography.Text strong>{row.code}</Typography.Text>
        <Typography.Text>{row.name}</Typography.Text>
        <Typography.Text type="secondary">{row.unit}</Typography.Text>
      </li>)}</ul>
      {isMobile && draft.materials.length > 3 && <details><summary>其余 {draft.materials.length - 3} 项物料</summary>
        <ul className={styles.detailMaterials}>{draft.materials.slice(3).map(row =>
          <li key={row.id}><strong>{row.code}</strong><span>{row.name}</span><span>{row.unit}</span></li>)}</ul></details>}
    </Card>}
    {canAssess && <ChangeAssessmentPanel key={JSON.stringify([change.id, change.rounds.length, change.submittedAt])} change={change} busy={busy} error={error} onSubmit={onAssess}
      onReturn={actions.includes('return') ? () => onAction('return') : undefined} />}
    {latest && <Card size="small" title={change.status === 'quality' ? 'PMC 评估与拟报废明细' :
      `PMC 评估与会签 · 已通过 ${latest.reviewers.filter(row => row.decision === 'approved').length}/${latest.reviewers.length}`}>
      <ChangeRoundPanel round={latest} changeId={change.id} people={people} />
    </Card>}
    {change.records.length > 0 && <ChangeScrapRecords detail={detail} />}
    {pastRounds}
  </Space>
    <ChangeFlow detail={detail} viewDeliveries={viewDeliveries} onReminded={onReminded} />
    {actionBar}
  </div>;
}
