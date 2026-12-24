import { useEffect, useState } from 'react';
import { Alert, Button, Form, Input, Modal, Select, Space } from 'antd';
import { useAuthStore } from '../../lib/authStore';
import { allocationLabel, changeAction, changeApi, encodeChangeAttachment, errorText, scrapRows } from '../../lib/engineeringChange';
import type { ChangePerson } from '../../lib/engineeringChange';
import type { ChangeAction, ChangeDetail } from '../../types/engineeringChange';
import type { SiteCheck } from '../../types/engineeringChange';
import { ChangeSiteCheck } from './ChangeSiteCheck';
import { assessmentSummary, siteMatches, hasExecutedScrap, roundAffectedMaterials } from '../../../server/shared/engineering-change-content.ts';
import { ChangeInventoryReference } from './ChangeInventoryReference';
import { ChangeEvidenceInput } from './ChangeEvidenceInput';
import styles from './EngineeringChange.module.css';

interface Props {
  action: ChangeAction;
  detail: ChangeDetail;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (values: object) => void;
}

export function ChangeActionDialog({ action, detail, busy, error, onClose, onSubmit }: Props) {
  const [form] = Form.useForm();
  const [users, setUsers] = useState<ChangePerson[]>([]);
  const [settingsError, setSettingsError] = useState('');
  const [encodingError, setEncodingError] = useState('');
  const [encoding, setEncoding] = useState(false);
  const { change } = detail;
  const combined = action === 'recordAndVerify';
  const filing = action === 'fileScrapRequest';
  const recording = action === 'record' || combined;
  const rows = recording ? scrapRows(change) : [];
  const round = change.rounds.at(-1);
  const site = Form.useWatch<SiteCheck>('siteCheck', form);
  const mismatch = Boolean(round && site?.kind === 'scrap' && site.lines?.some(line =>
    Number(line?.scrap) > 0 && !siteMatches(line, round)));
  const materials = round ? roundAffectedMaterials(round) : [];
  const draftLines = Form.useWatch<{ quantity: string }[]>('lines', form);
  const reassignTask = Form.useWatch<string>('task', form);
  const selectedTask = detail.reassignments.find(row => row.key === reassignTask);
  const eligibleUsers = users.filter(row => row.id !== selectedTask?.userId &&
    (reassignTask !== 'quality' || !detail.scrapReassignmentIds || detail.scrapReassignmentIds.includes(row.id)));
  const quantities = rows.map((_, index) => draftLines?.[index]?.quantity?.trim() ?? '');
  const hasDifference = combined && quantities.every(isScrapQuantity) &&
    rows.some((row, index) => Math.round(Number(quantities[index]) * 1_000_000) !== Math.round(row.remaining * 1_000_000));
  const legacyProof = action === 'confirm' && hasExecutedScrap(change);
  const needsEvidence = legacyProof || (combined && quantities.some(value => isScrapQuantity(value) && Number(value) > 0));
  const saving = busy || encoding;

  async function finish(values: { lines?: { quantity: string }[]; verificationPhoto?: File; kingdeeScrapEvidence?: File; scrapRequest?: File }) {
    if (saving) return;
    if (mismatch) {
      onSubmit({ ...values, target: 'pmc', forcePmc: true,
        note: ('note' in values && values.note) || '现场物料新增或数量不符，请 PMC 汇总重评' });
      return;
    }
    const { verificationPhoto, kingdeeScrapEvidence, scrapRequest, ...fields } = values;
    if (filing && scrapRequest) {
      setEncodingError('');
      setEncoding(true);
      try { onSubmit({ scrapRequest: await encodeChangeAttachment(scrapRequest) }); }
      catch (reason) { setEncodingError(errorText(reason)); }
      finally { setEncoding(false); }
      return;
    }
    const requiresFiles = legacyProof || (combined && values.lines?.some(row => Number(row.quantity) > 0));
    if (!requiresFiles) { onSubmit(fields); return; }
    if (!verificationPhoto || !kingdeeScrapEvidence) {
      form.setFields([
        ...(!verificationPhoto ? [{ name: 'verificationPhoto', errors: ['请上传报废现场照片'] }] : []),
        ...(!kingdeeScrapEvidence ? [{ name: 'kingdeeScrapEvidence', errors: ['请上传金蝶报废记录'] }] : []),
      ]);
      return;
    }
    setEncodingError('');
    setEncoding(true);
    try {
      const [photo, record] = await Promise.all([encodeChangeAttachment(verificationPhoto), encodeChangeAttachment(kingdeeScrapEvidence)]);
      onSubmit({ ...fields, verificationPhoto: photo, kingdeeScrapEvidence: record });
    } catch (reason) { setEncodingError(errorText(reason)); }
    finally { setEncoding(false); }
  }
  const userId = useAuthStore(state => state.user?.id);
  const reviewTasks = (action === 'approve' || action === 'return') && change.status === 'review'
    ? detail.tasks.filter(row => row.userId === userId && row.key.startsWith('review:')) : [];
  useEffect(() => {
    if (action !== 'reassign') return;
    let active = true;
    void changeApi.settings().then(({ data }) => { if (active) setUsers(data.users); })
      .catch(reason => { if (active) setSettingsError(errorText(reason)); });
    return () => { active = false; };
  }, [action]);

  const department = round?.reviewers[Number((reassignTask ?? (reviewTasks.length === 1 ? reviewTasks[0].key : '')).split(':')[1])]?.name;
  const focus = department && ({
    工程部: '技术方案、图纸和产品标准', 品质部: '检验标准及质量风险', 生管部: '库存、在制品和生产计划',
    注塑部: '原料、半成品和现场物料', 装配部: '在制品及装配要求', 总经办: '变更合理性及执行要求',
  } as Record<string, string>)[department];
  const initial = recording
    ? { lines: rows.map(row => ({ line: row.index, quantity: '' })), evidence: change.correction ? change.records.at(-1)?.evidence : '' }
    : action === 'return' ? { target: change.status === 'assessment' ? 'engineering' : 'pmc' } : {};
  const needsNote = hasDifference || ['return', 'difference', 'correct', 'reassign', 'withdrawAssessment'].includes(action);
  const okText = mismatch ? '退回 PMC' : filing ? '提交会签' : action === 'approve' ? '确认通过' : combined ? '提交报废' : changeAction[action];

  return <Modal open title={changeAction[action]} width={recording || legacyProof ? 900 : 600}
    okText={okText} cancelText="取消" onCancel={onClose} onOk={() => form.submit()}
    confirmLoading={saving} closable={!saving} mask={{ closable: !saving }} cancelButtonProps={{ disabled: saving }}>
    {(error || settingsError || encodingError) && <Alert type="error" showIcon title={error || settingsError || encodingError} />}
    {round && reviewTasks.length > 0 && <div className={styles.reviewSummary}>
      <strong>{change.title}</strong>
      {change.draft.effective && <div>生效要求 · {change.draft.effective}</div>}
      <div>PMC · {round.noImpact && '无受影响库存及在制品 · '}{assessmentSummary(round) || '按评估明细执行'}</div>
      {materials.length > 0 && <details><summary>涉及物料（{materials.length}）</summary>
        {materials.map(row => <div key={row.id}>{row.code} · {row.name}</div>)}</details>}
      {focus && <div>请核实{focus}</div>}
    </div>}
    <Form form={form} layout="vertical" initialValues={initial} onFinish={values => void finish(values)} disabled={saving}>
      {reviewTasks.length > 1 && <Form.Item name="task" label="本次处理的会签部门" rules={[{ required: true }]}>
        <Select onChange={() => form.resetFields(['siteCheck', 'note'])} options={reviewTasks.map(row => ({ value: row.key, label: row.title }))} placeholder="选择会签部门" />
      </Form.Item>}
      {round && reviewTasks.length > 0 && <ChangeSiteCheck round={round} changeId={change.id} value={site}
        department={department}
        mismatch={mismatch} />}
      {recording && <>
        {action === 'record' && <ChangeInventoryReference changeId={change.id}
          materials={materials.filter(material => rows.some(row => row.materialId === material.id))} />}
        {rows.map((row, index) => <div key={row.index}>
          <Form.Item name={['lines', index, 'line']} hidden><Input /></Form.Item>
          <Form.Item name={['lines', index, 'quantity']}
            label={`${allocationLabel(row, materials)}（剩余待报废 ${row.remaining}）`}
            rules={[
              { required: true, message: '请填写实际数量，未执行填 0' },
              { validator: async (_, value?: string) => {
                if (value && !isScrapQuantity(value.trim())) throw new Error('数量须为非负数字，最多六位小数');
              } },
            ]}>
            <Input inputMode="decimal" placeholder="本次实际报废数量" />
          </Form.Item>
        </div>)}
        {action === 'record' && <Form.Item name="evidence" label="报废凭证编号或文件引用" rules={[{ required: true }]}>
          <Input.TextArea rows={3} maxLength={2000} />
        </Form.Item>}
      </>}
      {!mismatch && action === 'return' && change.status === 'review' && <Form.Item name="target" label="退回给">
        <Select options={[
          { label: 'PMC 修正评估', value: 'pmc' },
          { label: '工程修改申请', value: 'engineering', disabled: change.records.length > 0 },
        ]} />
      </Form.Item>}
      {action === 'reassign' && <>
        <Form.Item name="task" label="需改派的处理人" rules={[{ required: true }]}>
          <Select onChange={() => form.setFieldValue('userId', undefined)} options={detail.reassignments.map(row => ({
            value: row.key, label: `${row.title} · ${detail.people[row.userId] ?? row.userId}`,
          }))} />
        </Form.Item>
        <Form.Item name="userId" label="新处理人" rules={[{ required: true }]}>
          <Select disabled={!selectedTask} showSearch={{ optionFilterProp: 'label' }} options={eligibleUsers.map(row => ({
            value: row.id, label: `${row.name}${!row.canAccess ? '（未开通工程变更）' : row.bound ? '' : '（未绑定企微）'}`, disabled: !row.canAccess,
          }))} />
        </Form.Item>
      </>}
      {action === 'discard' && <Alert type="warning" showIcon title="放弃后不能继续编辑，本单原有审批和操作记录会保留。" />}
      {action === 'withdrawAssessment' && <Alert type="warning" showIcon title="确认撤回本轮评估？"
        description="系统将取消开单待办并通知开单人暂停开单。原评估明细会带回，补充物料后请重新提交。" />}
      {action === 'withdraw' && <Alert type="warning" showIcon title="确认撤回这笔申请？"
        description="撤回后单据回到草稿，当前 PMC 待办将取消。你可以修改后重新提交，也可以放弃草稿。" />}
      {action === 'confirm' && <Alert type="info" showIcon title="请核对报废凭证、实际数量和适用批次。确认后结案。" />}
      {filing && <ChangeEvidenceInput name="scrapRequest" label="报废申请单" hint="已开具的申请单 · JPG、PNG、WebP、PDF" required />}
      {(legacyProof || combined) && <div className={styles.evidenceGrid}>
        <ChangeEvidenceInput name="verificationPhoto" label="报废现场照片" required={needsEvidence} photoOnly />
        <ChangeEvidenceInput name="kingdeeScrapEvidence" label="金蝶报废记录" required={needsEvidence} />
      </div>}
      {action === 'approve' && !mismatch && <>
        <Space wrap size={6}>{['已知悉', '按要求执行', '无异议'].map(note =>
          <Button key={note} size="small" onClick={() => form.setFieldValue('note', note)}>{note}</Button>)}</Space>
        <Form.Item name="note" label="会签意见（选填）" preserve={false}>
          <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={2000} placeholder="选择常用意见或自行填写" />
        </Form.Item>
      </>}
      {needsNote && <Form.Item name="note" preserve={false}
        label={hasDifference || action === 'difference' ? '数量差异原因' : action === 'return' ? '退回原因' :
          action === 'withdrawAssessment' ? '撤回原因' : '原因'}
        extra={hasDifference ? '提交后退回 PMC 重新评估，本次实际数量和凭证会保留。' : undefined}
        rules={[{ required: true, whitespace: true }]}>
        <Input.TextArea rows={3} maxLength={2000} />
      </Form.Item>}
    </Form>
  </Modal>;
}

function isScrapQuantity(value: string) {
  return /^\d{1,8}(\.\d{1,6})?$/.test(value);
}
