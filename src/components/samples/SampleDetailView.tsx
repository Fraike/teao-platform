import { demandTorque } from '../../../server/shared/sample-torque.ts';
import { Button, Card, Collapse, Descriptions, Space, Tag, Typography } from 'antd';
import { DEFAULT_SAMPLE_CARRIER, SAMPLE_ACTION, SAMPLE_STATUS, SAMPLE_STAGES, sampleStatusLabel } from '../../../server/shared/sample-access.ts';
import { displaySampleTime, samplesApi } from '../../lib/samples';
import type { SampleAction, SampleDetail, SampleItem } from '../../types/samples';
import { ChangeAttachmentList } from '../engineeringChange/ChangeAttachmentList';
import { SampleReviewConfirm } from './SampleReviewConfirm';
import styles from './Samples.module.css';

const labels: Record<string, string> = {
  registrationNote: '工程备注', lots: '样品台账', produced: '累计制作', scrapped: '累计报废', round: '轮次', categoryName: '产品分类', parameters: '制作规格',
  status: '状态', customer: '客户', project: '客户项目号', reason: '送样原因', dueOn: '预计送样日期',
  sampleOn: '送样日期', shippedOn: '实际寄出日', model: '需求型号', actualModel: '制作型号', partNo: '料号', spec: '需求规格',
  requestedTorque: '需求扭矩', torqueSource: '扭矩原词', actualTorque: '实际扭矩', quantity: '数量',
  productName: '商品名称', productNumber: '商品料号',
  unassignedTorque: '待确认扭矩', oilType: '油型', oilAmount: '油量', material: '物料信息',
  weldDelay: '焊接延迟', weldTime: '焊接时间', pressure: '超声气压', weldHeight: '焊接高度',
  inspection: '检验结果', inspectionNote: '检验备注', items: '样品明细', recipient: '收件信息',
  name: '收件人', phone: '电话', address: '地址', email: '邮箱', business: '寄送跟进',
  carrier: '快递公司', trackingNo: '快递单号', followedOn: '跟进日期', nextFollowUpOn: '下次跟进日', result: '跟进结果',
  feedback: '客户反馈', remark: '业务备注', attachments: '制作附件',
  closureResult: '结案结果', closureNote: '结案说明',
  makerId: '制作人', inspectorId: '检验人', reviewerId: '审核人', salesId: '跟单负责人',
};
const valuesFor = (record: object) => Object.entries(record).filter(([key, value]) => labels[key] && value != null && value !== '');
const displayValue = (key: string, value: unknown) => {
  if (key === 'inspection') return value === 'pass' ? '合格' : '不合格';
  if (key === 'status' && typeof value === 'string' && Object.hasOwn(SAMPLE_STATUS, value)) return SAMPLE_STATUS[value as keyof typeof SAMPLE_STATUS];
  return String(value);
};

function fieldItems(data: object, showEmpty = false) {
  return (showEmpty ? Object.entries(data) : valuesFor(data)).map(([key, value]) => ({
    key, label: labels[key], children: <span className={styles.values}>
      {value == null || value === '' ? '—' : displayValue(key, value)}
    </span>,
  }));
}

function describeChanges(record: Record<string, unknown>, names: Map<string, string>): string {
  return valuesFor(record).map(([key, value]) => {
    if (key === 'parameters') {
      const titles = record.parameterLabels as Record<string, string> | undefined;
      return Object.entries(value).map(([name, item]) => (titles?.[name] ?? name) + '：' + item).join('\n');
    }
    if (Array.isArray(value)) return labels[key] + '：\n' + value.map((item, index) =>
      (index + 1) + '. ' + (key === 'attachments' ? item.name : describeChanges(item, names))).join('\n');
    if (typeof value === 'object') return labels[key] + '：\n' + describeChanges(value, names);
    return labels[key] + '：' + (key.endsWith('Id') ? names.get(String(value)) || value : displayValue(key, value));
  }).join('\n');
}

const requestKeys = ['model', 'requestedTorque', 'quantity'] as const;
const engineeringKeys = ['actualModel', 'partNo', 'actualTorque', 'oilType', 'oilAmount',
  'material', 'weldDelay', 'weldTime', 'pressure', 'weldHeight'] as const;
function itemFields(item: SampleItem, keys: readonly (keyof SampleItem)[]) {
  return keys.map(key => {
    const value = key === 'requestedTorque' ? demandTorque(item.requestedTorque) : item[key];
    const label = item.categoryKey === 'sanitary_damper' && key === 'oilType' ? '使用油号' : labels[key];
    return { key, label, children: <span className={styles.values}>
      {value == null || value === '' ? '—' : displayValue(key, value)}
    </span> };
  });
}

interface Props {
  detail: SampleDetail; onAction: (action: SampleAction) => void | Promise<void>; busy?: boolean;
  onApprove: (snapshot: SampleDetail) => Promise<void>;
  onNewRelated: () => void; onSource: (id: string) => void;
  engineeringAccess: boolean;
}

export function SampleDetailView({ detail, engineeringAccess, onAction, onApprove, onNewRelated, onSource, busy }: Props) {
  const names = new Map(detail.people.map(person => [person.id, person.name]));
  const name = (id?: string) => id ? names.get(id) || id : '—';
  const afterShipping = detail.status === 'shipped' || detail.status === 'completed';
  const operationLabels = { production: '制作签字', inspection: '检验签字', review: '审核签字' };
  const request = fieldItems({ customer: detail.customer, project: detail.project, reason: detail.reason,
    dueOn: detail.dueOn, shippedOn: detail.shippedOn }, true);
  const info = [
    ...request,
    ...fieldItems({ unassignedTorque: detail.unassignedTorque }),
    { key: 'created', label: '发起时间', children: displaySampleTime(detail.createdAt) },
    { key: 'creatorId', label: '发起人', children: name(detail.creatorId) },
    { key: 'salesId', label: '跟单负责人', children: name(detail.salesId) },
    { key: 'makerId', label: '接单／制作人', children: detail.intakeId && detail.makerId && detail.intakeId !== detail.makerId
      ? name(detail.intakeId) + ' ／ ' + name(detail.makerId) : name(detail.makerId ?? detail.intakeId) },
    { key: 'reviewerId', label: '审核人', children: name(detail.reviewerId) },
  ];
  const confirmation = detail.actions.filter(action => ['approve', 'returnReview', 'reassignReview'].includes(action));
  const produced = detail.history.find(row => row.round === detail.round && row.signature === 'production');
  const inspected = detail.history.find(row => row.round === detail.round && row.signature === 'inspection');
  const reviewed = detail.history.find(row => row.round === detail.round && row.signature === 'review');
  const canVerifyLegacyTorque = Boolean(detail.unassignedTorque) && detail.actions.includes('editTechnical');
  const business = detail.business;
  const followUps = detail.followUps?.slice().sort((left, right) => (right.followedOn || right.at.slice(0, 10))
    .localeCompare(left.followedOn || left.at.slice(0, 10)) || right.version - left.version) ?? [];
  const businessSummary = business && fieldItems({
    carrier: business.carrier ?? (business.trackingNo ? DEFAULT_SAMPLE_CARRIER : undefined),
    trackingNo: business.trackingNo,
    nextFollowUpOn: detail.status === 'shipped' ? business.nextFollowUpOn : undefined,
    closureResult: business.closureResult ?? (detail.status === 'completed' && !detail.engineeringRegistration ? '未记录结案结果' : undefined),
    closureNote: business.closureNote,
  });
  const legacyFollowUp = business && !followUps.length ? fieldItems({
    followedOn: business.followedOn, result: business.result, feedback: business.feedback, remark: business.remark,
  }) : [];
  return <div className={styles.stack}>
    <Space wrap>
      <Tag color={afterShipping ? 'green' : 'blue'}>{sampleStatusLabel(detail.status, detail.engineeringRegistration)}</Tag>
      {detail.engineeringRegistration && <Tag>工程寄样</Tag>}
      {detail.overdue && <Tag color="red">已逾期</Tag>}
      <Typography.Text type="secondary">第 {detail.round} 轮</Typography.Text>
      {detail.owner && <Typography.Text type="secondary">当前处理人 {detail.owner}</Typography.Text>}
      {detail.sourceId && <Button type="link" onClick={() => onSource(detail.sourceId!)}>查看来源样品单</Button>}
    </Space>
    <Space wrap className={styles.detailActions}>
      {detail.actions.filter(action => action !== 'scrap' && action !== 'correctShipment' && action !== 'start' && action !== 'editTechnical' && action !== 'followUp' && action !== 'complete' && !confirmation.includes(action))
        .map(action => <Button key={action} onClick={() => onAction(action)} disabled={busy}
          type={['assign', 'finishProduction', 'ship'].includes(action) ? 'primary' : 'default'}>
          {action === 'assign' ? '接单制作' : SAMPLE_ACTION[action]}</Button>)}
      {afterShipping && <Button onClick={onNewRelated}>按此单复寄</Button>}
    </Space>
    {(SAMPLE_STAGES[detail.status] === 'confirming' || produced || inspected || reviewed) && <Card size="small" title="制作与审核">
      <div className={styles.stack}>
        <Space wrap><Typography.Text strong>制作</Typography.Text><Typography.Text>
          {produced ? produced.actorName + ' · ' + displaySampleTime(produced.at) : '等制作签字'}
        </Typography.Text></Space>
        {inspected && <Space wrap><Typography.Text strong>历史检验</Typography.Text><Typography.Text>
          {inspected.actorName + ' · ' + displaySampleTime(inspected.at)}
        </Typography.Text></Space>}
        <Space wrap><Typography.Text strong>审核</Typography.Text><Typography.Text>
          {reviewed ? reviewed.actorName + ' · ' + displaySampleTime(reviewed.at) : detail.status === 'cancelled' ? '已取消' : produced ? detail.reviewerId ? '待审核' : '待管理员安排审核人' : '制作签字后审核'}
        </Typography.Text></Space>
        {confirmation.length > 0 && <Space wrap>{confirmation.map(action => action === 'approve'
          ? <SampleReviewConfirm key={detail.id} id={detail.id} detail={detail} busy={Boolean(busy)}
            onConfirm={onApprove}>
            <Button type="primary" disabled={busy}>{SAMPLE_ACTION[action]}</Button>
          </SampleReviewConfirm>
          : <Button key={action} onClick={() => onAction(action)} danger={action === 'returnReview'} disabled={busy}>
            {SAMPLE_ACTION[action]}</Button>)}</Space>}
      </div>
    </Card>}
    <Card size="small" title="样品需求">
      <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={info} />
      {detail.registrationNote && <div className={styles.values}>工程备注：{detail.registrationNote}</div>}
      {!detail.business && (detail.trackingNo || detail.registrationTrackingNo) && <div>{detail.carrier ?? DEFAULT_SAMPLE_CARRIER} · {detail.trackingNo || detail.registrationTrackingNo}</div>}
    </Card>
    {detail.lots?.some(lot => lot.scrapped) && <Card size="small" title="样品报废台账">
      {detail.lots.map((lot, i) => <div key={i}>{lot.model} {demandTorque(lot.requestedTorque)} · 第 {lot.round} 轮
        {lot.index === undefined ? '（原需求）' : ''} · 需求 {lot.quantity} · 累计制作 {lot.produced} · 已报废 {lot.scrapped}</div>)}
    </Card>}
    {detail.history.some(entry => entry.action === 'editShipment' && entry.fields?.includes('items')) &&
      <Typography.Text type="secondary">寄出后已更正样品明细。原审核明细请在「签字与操作记录」中查看首次明细更正前的内容。</Typography.Text>}
    {detail.items.map((item, index) => <Card key={index} size="small" title={'样品 ' + (index + 1) + ' · ' + item.model}>
      <div className={styles.stack}>
        <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={itemFields(item, !engineeringAccess && item.actualTorque ? [...requestKeys, 'actualTorque'] : requestKeys)} />
        {item.spec && <div>规格补充 · {item.spec}</div>}
        {engineeringAccess && item.categoryName && <Descriptions size="small" title={item.categoryName} column={{ xs: 1, sm: 2 }}
          items={Object.entries(item.parameters ?? {}).map(([key, children]) => ({ key, label: item.parameterLabels?.[key] ?? key, children }))} />}
        {engineeringAccess && <Descriptions title="制作参数" size="small"
          column={{ xs: 1, sm: 2 }} items={itemFields(item, item.inspection ? [...engineeringKeys, 'inspection', 'inspectionNote'] : engineeringKeys)} />}
      </div>
    </Card>)}
    <Card size="small" title="收件信息">
      {fieldItems(detail.recipient).length ? <Descriptions size="small" column={{ xs: 1, sm: 2 }}
        items={fieldItems(detail.recipient)} /> : <Typography.Text type="secondary">尚未填写</Typography.Text>}
    </Card>
    {engineeringAccess && <Card size="small" title="制作备注与附件">
      <Descriptions size="small" column={1} items={[{ key: 'productionNote', label: '本轮制作备注',
        children: <span className={styles.values}>{produced?.note || '—'}</span> }]} />
      {[...new Set(detail.attachments.map(file => file.round))].map(round => <div key={round}>
        <Typography.Text strong>第 {round} 轮制作附件</Typography.Text>
        <ChangeAttachmentList changeId={detail.id} files={detail.attachments.filter(file => file.round === round)}
          loadFile={samplesApi.attachment} />
      </div>)}
    </Card>}
    {business && <Card size="small" title="寄送与业务跟进">
      <div className={styles.stack}>
        {Boolean(businessSummary?.length) && <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={businessSummary} />}
        {followUps.length ? <div className={styles.stack}>
          {followUps.map(({ version, followedOn, actorName, at, result, nextFollowUpOn, feedback, remark }) =>
            <Card key={version} size="small" title={<Space wrap>
              <span>{followedOn || '未记录跟进日期'}</span>
              <Typography.Text type="secondary">{actorName} · {displaySampleTime(at)} 录入</Typography.Text>
            </Space>}>
              <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={fieldItems({ result, nextFollowUpOn, feedback, remark })} />
            </Card>)}
        </div> : legacyFollowUp.length
          ? <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={legacyFollowUp} />
          : <Typography.Text type="secondary">暂无跟进记录</Typography.Text>}
        <Space wrap>{detail.actions.filter(action => action === 'followUp' || action === 'complete').map(action =>
          <Button key={action} onClick={() => onAction(action)}>{SAMPLE_ACTION[action]}</Button>)}</Space>
      </div>
    </Card>}
    {canVerifyLegacyTorque && <Collapse items={[{ key: 'legacyTorque', label: '核对旧单扭矩',
      children: <Button onClick={() => onAction('editTechnical')}>核对扭矩</Button> }]} />}
    <Collapse items={[{ key: 'history', label: '签字与操作记录（' + detail.history.length + '）',
      children: <div className={styles.stack}>{detail.history.slice().reverse().map(entry => <div key={entry.version}>
        <Typography.Text strong className={styles.historyTitle}>
          {SAMPLE_ACTION[entry.action]} · {entry.actorName} · {displaySampleTime(entry.at)}
        </Typography.Text>
        {entry.signature && <Tag color="blue">{operationLabels[entry.signature]} · 第 {entry.round} 轮</Tag>}
        {entry.note && <div className={styles.values}>{entry.note}</div>}
        {entry.changes && Object.keys(entry.changes.after).length > 0 && <details>
          <summary>查看变更</summary>
          <Descriptions column={1} size="small" items={[
            { key: 'before', label: '修改前', children: <div className={styles.values}>{describeChanges(entry.changes.before, names) || '—'}</div> },
            { key: 'after', label: '修改后', children: <div className={styles.values}>{describeChanges(entry.changes.after, names) || '—'}</div> },
          ]} />
        </details>}
      </div>)}</div>,
    }]} />
  </div>;
}
