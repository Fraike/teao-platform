import { demandTorque } from '../../../server/shared/sample-torque.ts';
import { useState } from 'react';
import { InputNumber, Card, Alert, Button, Checkbox, Form, Input, Modal, Select, Typography, Upload } from 'antd';
import type { UploadFile } from 'antd';
import { encodeChangeAttachment } from '../../lib/engineeringChange';
import { normalizeSampleTrackingNo, SAMPLE_ACTION, SAMPLE_CLOSURE_RESULTS, SAMPLE_TRACKING_PATTERN } from '../../../server/shared/sample-access.ts';
import { sampleError } from '../../lib/samples';
import type { SampleAction, SampleDetail, SampleOptions, SamplePerson, SampleRequest } from '../../types/samples';
import { SampleDatePicker } from './SampleDatePicker';
import { SampleItemFields } from './SampleItemFields';
import { SampleRequestForm } from './SampleRequestForm';
import styles from './Samples.module.css';

const statesWithSignatures = new Set(['pending_review', 'pending_shipment']);
const selectPeople = (people: SamplePerson[]) => <Select showSearch={{ optionFilterProp: 'label' }}
  options={people.map(person => ({ value: person.id, label: person.name }))} />;
const required = [{ required: true }];
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const assignmentLabels = { intake: '接单／制作人', maker: '接单／制作人', sales: '跟单负责人' };

interface Props {
  detail: SampleDetail; action: SampleAction; options?: SampleOptions; userId?: string; busy: boolean; error: string;
  admin?: boolean;
  onClose: () => void; onSubmit: (values: Record<string, unknown>) => Promise<void>;
}

function ActionFields({ detail, action, options }: Pick<Props, 'detail' | 'action' | 'options'>) {
  const form = Form.useFormInstance();
  switch (action) {
    case 'scrap':
    case 'cancel':
      return <>
        <Alert type="warning" showIcon title={action === 'cancel' ? '取消后整单终止。未制作或无需报废时，本次报废填 0。' :
          '仅记录样品报废，不调整金蝶库存。数量不足时需重新制作并签字。'} />
        {detail.lots?.map((lot, i) => <Card key={i} size="small"
          title={[lot.index === undefined ? '原需求' : '样品 ' + (lot.index + 1), lot.model, demandTorque(lot.requestedTorque)].filter(Boolean).join(' · ')}>
          需求数量 {lot.quantity} · 累计报废 {lot.scrapped}
          <div className={styles.grid}>
            <Form.Item label="实际已制作（累计）" name={['scraps', i, 'produced']} initialValue={lot.produced}>
              <InputNumber min={lot.produced} max={Math.max(lot.produced, lot.quantity + lot.scrapped)} precision={0}
                readOnly={lot.index === undefined || !['pending_production','in_production'].includes(detail.status)} />
            </Form.Item>
            <Form.Item label="本次报废" name={['scraps', i, 'count']} initialValue={0}>
              <InputNumber min={0} precision={0} />
            </Form.Item>
          </div>
        </Card>)}
        <Form.Item name="reason" label={action === 'cancel' ? '取消及报废原因' : '报废原因'} rules={required}>
          <Select options={['客户取消需求','客户调整规格','客户调整数量','样品测试不合格','制作异常','其他'].map(value => ({ value }))} />
        </Form.Item>
        <Form.Item noStyle shouldUpdate>{() => form.getFieldValue('reason') === '其他' &&
          <Form.Item name="note" label="具体原因" rules={[{required: true, whitespace: true}]}><Input.TextArea maxLength={1000} /></Form.Item>}</Form.Item>
      </>;
    case 'editTechnical':
      return <>
        {statesWithSignatures.has(detail.status) && <Alert type="warning" showIcon title="保存核对结果后将回到待制作，重新完成制作签字和审核。" />}
        {detail.unassignedTorque && <>
          <Alert type="info" title={'旧单扭矩参考：' + detail.unassignedTorque} />
          <Form.Item name="resolveLegacyTorque" valuePropName="checked">
            <Checkbox>已在明细中核对这条旧记录</Checkbox>
          </Form.Item>
        </>}
        <SampleItemFields mode="technical" />
      </>;
    case 'setSchedule':
      return <Form.Item name="dueOn" label="预计送样日期"><SampleDatePicker /></Form.Item>;
    case 'finishProduction':
      return <>
        <p>请逐项核对型号、扭矩、数量和规格，可直接修改。签字后按本次明细送审。</p>
        <SampleItemFields mode="production" />
      </>;
    case 'reassignReview':
      return <Form.Item name="userId" label="接手审核人" rules={required}>{selectPeople(detail.reviewCandidates)}</Form.Item>;
    case 'delegateProduction':
      return <Form.Item name="userId" label="新制作人" rules={required}>
        {selectPeople((options?.engineers ?? []).filter(person => person.id !== detail.makerId))}
      </Form.Item>;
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
    case 'correctShipment':
      return <>
        {Object.values(detail.recipient).some(Boolean) && <Typography.Paragraph type="secondary">
          收件信息 {[detail.recipient.name, detail.recipient.phone, detail.recipient.address].filter(Boolean).join(' · ')}
        </Typography.Paragraph>}
        <div className={styles.grid}>
          <Form.Item name="trackingNo" label="顺丰单号" rules={[
            { required: action === 'ship', whitespace: true },
            { validator: (_, value?: string) => (action === 'correctShipment' && (value?.trim() || undefined) === detail.business?.trackingNo) ||
              SAMPLE_TRACKING_PATTERN.test(normalizeSampleTrackingNo(value ?? ''))
              ? Promise.resolve() : Promise.reject(new Error('顺丰单号须为 SF 加 13 位数字，或 12 位纯数字')) },
          ]}>
            <Input maxLength={160} autoFocus />
          </Form.Item>
          <Form.Item name="shippedOn" label="实际寄出日" rules={required}><SampleDatePicker maxDate={today()} /></Form.Item>
        </div>
      </>;
    case 'followUp':
      return <>
        <div className={styles.grid}>
          <Form.Item name="followedOn" label="跟进日期"><SampleDatePicker /></Form.Item>
          <Form.Item name="nextFollowUpOn" label="下次跟进日" dependencies={['followedOn']} rules={[({ getFieldValue }) => ({
            validator: (_, value?: string) => !value || value >= (getFieldValue('followedOn') || today())
              ? Promise.resolve() : Promise.reject(new Error('下次跟进日不能早于本次跟进日期')),
          })]}><SampleDatePicker /></Form.Item>
        </div>
        <Form.Item name="result" label="跟进结果" rules={[{ required: true, whitespace: true, message: '请填写本次跟进结果' }]}>
          <Input maxLength={240} />
        </Form.Item>
        <Form.Item name="feedback" label="客户反馈"><Input.TextArea maxLength={1000} /></Form.Item>
        <Form.Item name="remark" label="业务备注"><Input.TextArea maxLength={1000} /></Form.Item>
      </>;
    case 'start':
      return <Typography.Paragraph>确认每项明细的商品、数量及制作要求后开工。</Typography.Paragraph>;
    case 'approve':
      return <Typography.Paragraph>签字后，本轮样品进入待出货。</Typography.Paragraph>;
    case 'complete':
      return <>
        <Form.Item name="closureResult" label="结案结果" rules={[{ required: true, message: '请选择结案结果' }]}>
          <Select placeholder="选择最终结果" options={SAMPLE_CLOSURE_RESULTS.map(value => ({ value }))} />
        </Form.Item>
        <Form.Item noStyle dependencies={['closureResult']}>
          {({ getFieldValue }) => getFieldValue('closureResult') === '其他' &&
            <Form.Item name="closureNote" label="结案说明" rules={[{ required: true, whitespace: true, message: '请填写结案说明' }]}>
              <Input.TextArea maxLength={1000} />
            </Form.Item>}
        </Form.Item>
      </>;
    default:
      return null;
  }
}

export function SampleActionDialog({ detail, action, options, userId, admin, busy, error, onClose, onSubmit }: Props) {
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [encoding, setEncoding] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const requestForm = action === 'editRequest' || action === 'editShipment';
  const ownRequest = admin || detail.creatorId === userId || detail.salesId === userId;
  const title = action === 'editTechnical' ? '核对旧单扭矩' : SAMPLE_ACTION[action];
  const signing = action === 'finishProduction';
  const reassigning = ['reassignReview', 'reassign', 'delegateProduction'].includes(action);
  const noteRequired = reassigning || ['returnReview', 'correctShipment'].includes(action);
  const noteLabel = action === 'finishProduction' ? '制作备注' : reassigning ? '改派原因' :
    action === 'returnReview' ? '退回原因' : action === 'correctShipment' ? '更正原因' : '核对说明';
  const canAddNote = noteRequired || signing || action === 'editTechnical';
  const initial = action === 'followUp' ? { followedOn: today() } : {
    items: detail.items, dueOn: detail.dueOn,
    recipient: detail.recipient,
    shippedOn: action === 'correctShipment' ? detail.shippedOn : today(), trackingNo: detail.business?.trackingNo,
  };
  async function submit(values: Record<string, unknown>) {
    if (action === 'scrap' || action === 'cancel') values.note = values.reason === '其他' ? values.note : values.reason;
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

  return <Modal className={styles.actionModal} open title={title + ' · ' + detail.number} width={requestForm ? 1080 : action === 'editTechnical' || action === 'finishProduction' ? 760 : 620}
    footer={null} mask={{ closable: !busy && !encoding }} closable={!busy && !encoding} onCancel={onClose}>
    {requestForm ? <SampleRequestForm initial={detail}
      shipment={action === 'editShipment' ? { shippedOn: detail.shippedOn, trackingNo: detail.business?.trackingNo,
        editTracking: detail.actions.includes('correctShipment'), showEmail: Boolean(detail.business) } : undefined} people={options?.sales ?? []} busy={busy} error={error}
      allowSalesOwner={ownRequest} isEditing status={detail.status} onCancel={onClose}
      onSave={(value: SampleRequest) => { void onSubmit({ ...value }); }} /> :
      <Form layout="vertical" initialValues={initial} disabled={busy || encoding} onFinish={value => void submit(value)}>
        {(error || uploadError) && <Alert className={styles.submitError} type="error" showIcon title={error || uploadError} />}
        <ActionFields detail={detail} action={action} options={options} />
        {canAddNote && <Form.Item name="note" label={noteLabel}
          rules={noteRequired ? [{ required: true, whitespace: true }] : undefined}>
          <Input.TextArea rows={2} maxLength={1000} placeholder={action === 'finishProduction' ? '选填' : undefined} />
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
          <Button type="primary" danger={['returnReview', 'cancel', 'scrap'].includes(action)} htmlType="submit" loading={busy || encoding}>
            {signing ? '确认签字' : title}
          </Button>
        </div>
      </Form>}
  </Modal>;
}
