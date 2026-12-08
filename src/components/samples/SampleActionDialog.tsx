import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Form, Input, Modal, Select, Typography, Upload } from 'antd';
import type { UploadFile } from 'antd';
import { encodeChangeAttachment } from '../../lib/engineeringChange';
import { SAMPLE_ACTION } from '../../../server/shared/sample-access.ts';
import { sampleError } from '../../lib/samples';
import type { SampleAction, SampleDetail, SampleOptions, SamplePerson, SampleRequest } from '../../types/samples';
import { SampleDatePicker } from './SampleDatePicker';
import { SampleItemFields } from './SampleItemFields';
import { SampleRequestForm } from './SampleRequestForm';
import styles from './Samples.module.css';

const requiresSignature = new Set<SampleAction>(['finishProduction', 'inspect', 'approve']);
const statesWithSignatures = new Set(['pending_inspection', 'pending_review', 'pending_shipment']);
const selectPeople = (people: SamplePerson[]) => <Select showSearch={{ optionFilterProp: 'label' }}
  options={people.map(person => ({ value: person.id, label: person.name }))} />;
const required = [{ required: true }];
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const assignmentLabels = { intake: '接单人', maker: '制作人', inspector: '检验人', sales: '跟单负责人' };

interface Props {
  detail: SampleDetail; action: SampleAction; options?: SampleOptions; userId?: string; busy: boolean; error: string;
  admin?: boolean;
  onClose: () => void; onSubmit: (values: Record<string, unknown>) => Promise<void>;
}

function ActionFields({ detail, action, options }: Pick<Props, 'detail' | 'action' | 'options'>) {
  const form = Form.useFormInstance();
  switch (action) {
    case 'assign':
      return <>
        <Form.Item name="makerId" label="制作人" rules={required}>{selectPeople(options?.engineers ?? [])}</Form.Item>
        <Form.Item name="inspectorId" label="检验人" rules={required}>{selectPeople(options?.engineers ?? [])}</Form.Item>
      </>;
    case 'editTechnical':
      return <>
        {statesWithSignatures.has(detail.status) && <Alert type="warning" showIcon title="技术内容变更后将退回待制作，重新完成三道签字。" />}
        {detail.unassignedTorque && <>
          <Alert type="info" title={'旧单扭矩参考：' + detail.unassignedTorque} />
          <Form.Item name="resolveLegacyTorque" valuePropName="checked">
            <Checkbox>已在明细中核对这条旧记录</Checkbox>
          </Form.Item>
        </>}
        <SampleItemFields mode="technical" />
      </>;
    case 'setSchedule':
      return <Form.Item name="dueOn" label="预计出货日"><SampleDatePicker /></Form.Item>;
    case 'finishProduction':
      return <SampleItemFields mode="production" />;
    case 'inspect':
      return <>{detail.items.map((item, index) => <Card className={styles.item} key={index} size="small"
        title={(item.actualModel || item.model) + (item.partNo ? ' · ' + item.partNo : '')}>
        <Typography.Paragraph>需求扭矩 {item.requestedTorque || '—'} · 实制扭矩 {item.actualTorque || '—'}</Typography.Paragraph>
        <div className={styles.grid}>
          <Form.Item name={['results', index]} label="检验结果" rules={required}>
            <Select options={[{ value: 'pass', label: '合格' }, { value: 'fail', label: '不合格' }]} />
          </Form.Item>
          <Form.Item name={['inspectionNotes', index]} label="检验备注"><Input maxLength={500} /></Form.Item>
        </div>
      </Card>)}</>;
    case 'reassignReview':
      return <Form.Item name="userId" label="接手审核人" rules={required}>{selectPeople(detail.reviewCandidates)}</Form.Item>;
    case 'reassign':
      return <>
        <Form.Item name="target" label="改派角色" rules={required}>
          <Select options={(detail.reassignTargets ?? []).map(value => ({ value, label: assignmentLabels[value] }))}
            onChange={() => form.setFieldValue('userId', undefined)} />
        </Form.Item>
        <Form.Item noStyle dependencies={['target']}>
          {({ getFieldValue }) => <Form.Item name="userId" label="接手人员" rules={required}>
            {selectPeople((getFieldValue('target') === 'sales' ? options?.sales : options?.engineers) ?? [])}
          </Form.Item>}
        </Form.Item>
      </>;
    case 'ship':
      return <>
        {Object.values(detail.recipient).some(Boolean) && <Typography.Paragraph type="secondary">
          收件信息 {[detail.recipient.name, detail.recipient.phone, detail.recipient.address].filter(Boolean).join(' · ')}
        </Typography.Paragraph>}
        <div className={styles.grid}>
          <Form.Item name="trackingNo" label="顺丰单号" rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={160} autoFocus />
          </Form.Item>
          <Form.Item name="shippedOn" label="实际寄出日"><SampleDatePicker /></Form.Item>
        </div>
      </>;
    case 'followUp':
      return <>
        <div className={styles.grid}>
          <Form.Item name="followedOn" label="跟进日期"><SampleDatePicker /></Form.Item>
          <Form.Item name="nextFollowUpOn" label="下次跟进日"><SampleDatePicker /></Form.Item>
        </div>
        <Form.Item name="result" label="跟进结果"><Input maxLength={240} /></Form.Item>
        <Form.Item name="feedback" label="客户反馈"><Input.TextArea maxLength={1000} /></Form.Item>
        <Form.Item name="remark" label="业务备注"><Input.TextArea maxLength={1000} /></Form.Item>
      </>;
    case 'start':
      return <Typography.Paragraph>确认每项明细的商品、数量及制作要求后开工。</Typography.Paragraph>;
    case 'approve':
      return <Typography.Paragraph>签字后，本轮样品进入待出货。</Typography.Paragraph>;
    case 'complete':
      return <Typography.Paragraph>确认本单已出货，业务跟进可以结案。</Typography.Paragraph>;
    default:
      return null;
  }
}

export function SampleActionDialog({ detail, action, options, userId, admin, busy, error, onClose, onSubmit }: Props) {
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [encoding, setEncoding] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const ownRequest = admin || detail.creatorId === userId || detail.salesId === userId;
  const title = SAMPLE_ACTION[action];
  const signing = requiresSignature.has(action);
  const noteRequired = ['finishProduction', 'returnReview', 'reassignReview', 'reassign'].includes(action);
  const noteLabel = action === 'finishProduction' ? '制作备注' : action === 'reassignReview' || action === 'reassign' ? '改派原因' :
    action === 'returnReview' ? '退回原因' : action === 'editTechnical' ? '技术变更原因' : '检验／审核备注';
  const canAddNote = ['finishProduction', 'reassignReview', 'reassign', 'returnReview', 'editTechnical', 'inspect', 'approve'].includes(action);
  const initial = {
    items: detail.items, dueOn: detail.dueOn,
    makerId: detail.makerId, inspectorId: detail.inspectorId, recipient: detail.recipient,
    shippedOn: today(), ...detail.business, followedOn: detail.business?.followedOn ?? today(),
  };
  async function submit(values: Record<string, unknown>) {
    if (action !== 'finishProduction') { await onSubmit(values); return; }
    setUploadError('');
    setEncoding(true);
    try {
      const selected = files.flatMap(file => file.originFileObj ? [file.originFileObj] : []);
      if (selected.reduce((total, file) => total + file.size, 0) > 8 * 1024 * 1024) {
        throw new Error('附件合计不能超过 8 MB');
      }
      await onSubmit({ ...values, uploads: await Promise.all(selected.map(encodeChangeAttachment)) });
    } catch (reason) {
      setUploadError(sampleError(reason));
    } finally { setEncoding(false); }
  }

  return <Modal open title={title} width={action === 'editRequest' ? 1080 : action === 'editTechnical' || action === 'finishProduction' ? 760 : 620}
    footer={null} mask={{ closable: !busy && !encoding }} closable={!busy && !encoding} onCancel={onClose}>
    {action === 'editRequest' ? <SampleRequestForm initial={detail} people={options?.sales ?? []} busy={busy} error={error}
      allowSalesOwner={ownRequest} isEditing status={detail.status} onCancel={onClose}
      onSave={(value: SampleRequest) => { void onSubmit({ ...value }); }} /> :
      <Form layout="vertical" initialValues={initial} disabled={busy || encoding} onFinish={value => void submit(value)}>
        {(error || uploadError) && <Alert className={styles.submitError} type="error" showIcon title={error || uploadError} />}
        <ActionFields detail={detail} action={action} options={options} />
        {canAddNote && <Form.Item name="note" label={noteLabel}
          rules={noteRequired ? [{ required: true, whitespace: true }] : undefined}>
          <Input.TextArea rows={2} maxLength={1000} />
        </Form.Item>}
        {action === 'finishProduction' && <Form.Item label="制作附件" extra="图片或 PDF，最多 6 份，合计 8 MB。">
          <Upload accept=".jpg,.jpeg,.png,.webp,.pdf" multiple maxCount={6} beforeUpload={() => false}
            fileList={files} onChange={info => setFiles(info.fileList)}><Button>选择文件</Button></Upload>
        </Form.Item>}
        {signing && <Form.Item name="confirm" valuePropName="checked"
          rules={[{ validator: (_, value) => value ? Promise.resolve() : Promise.reject(new Error('请确认由本人签字')) }]}>
          <Checkbox>我确认本环节结果，并使用当前登录账号签字。</Checkbox>
        </Form.Item>}
        <div className={styles.itemControls}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" danger={action === 'returnReview'} htmlType="submit" loading={busy || encoding}>
            {signing ? '确认签字' : title}
          </Button>
        </div>
      </Form>}
  </Modal>;
}
