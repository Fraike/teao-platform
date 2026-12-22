import { useEffect, useRef, useState } from 'react';
import { Alert, Button, ConfigProvider, Form, Input, Select, Space, Typography } from 'antd';
import { FileImageOutlined, ScanOutlined } from '@ant-design/icons';
import { normalizeSampleTrackingNo, SAMPLE_TRACKING_PATTERN, nextSampleDate, SAMPLE_DEFAULT_SALES_NAME, SAMPLE_EMAIL_PATTERN, SAMPLE_REASON_OPTIONS, validSamplePhone } from '../../../server/shared/sample-access.ts';
import { parseSampleText } from '../../lib/sampleText';
import { sampleError } from '../../lib/samples';
import type { SampleDraftInput, SamplePerson, SampleRequest, SampleStatus } from '../../types/samples';
import { SampleFlow } from './SampleFlow';
import { SampleDatePicker } from './SampleDatePicker';
import { SampleItemFields } from './SampleItemFields';
import styles from './Samples.module.css';

interface Props {
  initial: SampleRequest; people: SamplePerson[]; busy: boolean; error: string;
  shipment?: { shippedOn?: string; trackingNo?: string; editTracking: boolean; showEmail: boolean };
  allowSalesOwner?: boolean; isEditing?: boolean; status?: SampleStatus; sourceNumber?: string;
  draftId?: string; draftText?: string; onSaveDraft?: (value: SampleDraftInput) => void;
  onCancel: () => void; onSave: (value: SampleRequest) => void;
}

const correctionReasons = ['录入信息有误', '客户信息更正', '产品型号更正', '扭矩或规格更正', '寄样数量更正', '寄出日期或快递单号更正', '其他'];
type RequestValues = SampleRequest & { correctionReason?: string; reasonNote?: string; shippedOn?: string; trackingNo?: string; note?: string };
const requestTheme = { components: { Form: { itemMarginBottom: 6, verticalLabelPadding: '0 0 2px' } } };

function initialReason(value?: string) {
  if (!value || SAMPLE_REASON_OPTIONS.some(option => option === value)) return { reason: value };
  return { reason: '其他', reasonNote: value.replace(/^其他[：:]\s*/, '') };
}

export function SampleRequestForm({ initial, shipment, people, busy, error, allowSalesOwner = true, isEditing, status, sourceNumber,
  draftId, draftText, onCancel, onSave, onSaveDraft }: Props) {
  const [form] = Form.useForm<RequestValues>();
  const correctionReason = Form.useWatch('correctionReason', form);
  const reason = Form.useWatch('reason', form);
  const resending = !isEditing && Boolean(initial.sourceId);
  const [showCustomer, setShowCustomer] = useState(() => !initial.customer || !initial.recipient.name ||
    !validSamplePhone(initial.recipient.phone ?? ''));
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const dueOn = initial.dueOn ?? (initial.sampleOn ? nextSampleDate(initial.sampleOn) : !isEditing ? nextSampleDate(today) : undefined);
  const defaultOwner = people.find(person => person.name === SAMPLE_DEFAULT_SALES_NAME)?.id;
  const [text, setText] = useState(draftText ?? '');
  const [recognition, setRecognition] = useState<{
    count: number; ambiguous?: string; ownerNotice?: string; quantityNeedsReview?: boolean; fromImage: boolean;
  }>();
  const [ocr, setOcr] = useState<{ progress?: number; error?: string }>();
  const ocrRequest = useRef<AbortController>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => ocrRequest.current?.abort(), []);

  function recognize(input: string, fromImage = false) {
    const parsed = parseSampleText(input);
    const current = form.getFieldsValue();
    const found = parsed.leadNames.length === 1 ? people.filter(person => person.name.trim() === parsed.leadNames[0]) : [];
    const ownerNotice = parsed.leadNames.length > 1 ? '检测到两位跟单负责人，请选择一位。' :
      parsed.leadNames.length === 1 && found.length !== 1 ? '识别到的跟单负责人暂不可选，请核对账号权限或手选。' : undefined;
    form.setFieldsValue({
      ...(parsed.customer ? { customer: parsed.customer } : {}),
      ...(parsed.dueOn ? { dueOn: parsed.dueOn } : {}),
      ...(parsed.items.length ? { items: parsed.items } : {}),
      recipient: { ...current.recipient, ...parsed.recipient },
    });
    if (allowSalesOwner && parsed.leadNames.length) form.setFieldValue('salesId', found.length === 1 ? found[0].id : undefined);
    setRecognition({ count: parsed.items.length, ambiguous: parsed.unassignedTorque, ownerNotice,
      quantityNeedsReview: parsed.quantityNeedsReview, fromImage });
  }

  function recognizeText(value: string) {
    ocrRequest.current?.abort();
    setOcr(undefined);
    recognize(value);
  }

  async function recognizeImage(file: File) {
    ocrRequest.current?.abort();
    const request = new AbortController();
    ocrRequest.current = request;
    setOcr({ progress: 0 });
    try {
      const { recognizeSampleImage } = await import('../../lib/sampleOcr');
      if (request.signal.aborted) return;
      const result = await recognizeSampleImage(file, {
        signal: request.signal, onProgress: progress => { if (!request.signal.aborted) setOcr({ progress }); },
      });
      if (request.signal.aborted) return;
      if (!result.trim()) throw new Error('图片里没有识别到文字，可以换一张清晰图片或手动填写。');
      setText(result.slice(0, 6000));
      recognize(result.slice(0, 6000), true);
      setOcr(undefined);
    } catch (reason) {
      if (!request.signal.aborted) setOcr({ error: sampleError(reason) });
    }
  }

  function requestValues(values: RequestValues) {
    const { reasonNote, correctionReason, ...value } = values;
    if (shipment && correctionReason !== '其他') value.note = correctionReason;
    const items = resending ? value.items.map(item => item.torqueSource && !initial.items.some(original =>
      item.torqueSource === original.torqueSource && item.requestedTorque === original.requestedTorque)
      ? { ...item, torqueSource: undefined } : item) : value.items;
    return { ...value, reason: value.reason === '其他' && reasonNote?.trim() ? '其他：' + reasonNote.trim() : value.reason,
      items, recipient: value.recipient ?? {}, sourceId: initial.sourceId, unassignedTorque: undefined };
  }

  const customerFields = <>
    <div className={styles.customerGrid}>
      <Form.Item name="customer" label="客户名称"
        rules={[{ required: true, whitespace: true }]}><Input maxLength={240} /></Form.Item>
      <Form.Item name="project" label="客户项目号"
        tooltip="有车型项目代号时填写，例如 KX11。"><Input maxLength={120} placeholder="如 KX11（选填）" /></Form.Item>
      {shipment ? <Form.Item name="shippedOn" label="实际寄出日" rules={[{ required: true, message: '请填写实际寄出日' }]}>
        <SampleDatePicker maxDate={today} />
      </Form.Item> : <Form.Item name="dueOn" label="预计送样日期" rules={[{ required: true, message: '请选择预计送样日期' }]}><SampleDatePicker /></Form.Item>}
    </div>
    <div className={styles.recipientGrid}>
      <Form.Item name={['recipient', 'name']} label="收件人" rules={[{ required: true, whitespace: true }]}><Input maxLength={100} /></Form.Item>
      <Form.Item name={['recipient', 'phone']} label="电话" rules={[{ required: true, whitespace: true },
        { validator: (_, value: string) => !value?.trim() || validSamplePhone(value.trim()) ? Promise.resolve() : Promise.reject(new Error('电话格式无效')) }]}>
        <Input type="tel" maxLength={60} />
      </Form.Item>
      <Form.Item name={['recipient', 'address']} label="收件地址" className={styles.address}><Input maxLength={500} /></Form.Item>
      {(!shipment || shipment.showEmail) && <Form.Item name={['recipient', 'email']} label="邮箱"
        rules={[{ pattern: SAMPLE_EMAIL_PATTERN, message: '邮箱格式无效' }]}><Input maxLength={160} /></Form.Item>}
    </div>
  </>;

  return <ConfigProvider theme={requestTheme}><div className={styles.formLayout}>
    <Form<RequestValues> form={form} layout="vertical" initialValues={{ ...initial,
      ...(shipment && { correctionReason: correctionReasons[0], shippedOn: shipment.shippedOn, trackingNo: shipment.trackingNo,
        items: initial.items.map((item, index) => ({ ...item, sourceLine: String(index + 1) })) }),
      ...initialReason(initial.reason ?? (!isEditing ? '客户送样' : undefined)), dueOn,
      salesId: isEditing || draftId ? initial.salesId : resending ? initial.salesId ?? defaultOwner : defaultOwner ?? initial.salesId }}
      onFinish={values => onSave(requestValues(values))} onFinishFailed={({ errorFields }) => {
        if (resending && errorFields.some(({ name }) => name[0] === 'recipient' || name[0] === 'customer')) setShowCustomer(true);
      }} disabled={busy} className={styles.requestForm}>
      {error && <Alert className={styles.submitError} type="error" showIcon title={error} />}
      {resending && <Alert className={styles.submitError} type="info" showIcon
        title={sourceNumber ? '复寄原单 · ' + sourceNumber : '按原单复寄'}
        description="已带入原单信息。修改本次有变化的字段后即可提交。" />}
      <section className={styles.formSection} aria-label="商品">
      <Typography.Title level={5}>商品</Typography.Title>
      {!isEditing && !resending && <div className={styles.paste}>
        <Form.Item label="粘贴需求文字或截图" htmlFor="sample-paste" className={styles.pasteInput}>
          <Input.TextArea id="sample-paste" value={text} autoSize={{ minRows: 1, maxRows: 3 }} maxLength={6000}
            placeholder="例如：RD-T013B，650g，10个"
            onChange={event => setText(event.target.value)} onPaste={event => {
              const picture = Array.from(event.clipboardData.files ?? []).find(file => file.type.startsWith('image/'));
              if (picture) {
                event.preventDefault();
                void recognizeImage(picture);
                return;
              }
              const inserted = event.clipboardData.getData('text');
              if (!inserted.trim()) return;
              const { selectionStart, selectionEnd } = event.currentTarget;
              const pasted = (text.slice(0, selectionStart) + inserted + text.slice(selectionEnd)).slice(0, 6000);
              event.preventDefault();
              setText(pasted);
              recognizeText(pasted);
            }} />
        </Form.Item>
        <Space wrap size={4} className={styles.pasteActions}>
          <Button color="primary" variant="filled" icon={<ScanOutlined />}
            onClick={() => recognizeText(text)} disabled={!text.trim()}>识别并填表</Button>
          <Button type="text" icon={<FileImageOutlined />} loading={ocr?.progress !== undefined}
            onClick={() => fileInput.current?.click()}>上传图片识别</Button>
        </Space>
        <input ref={fileInput} className={styles.pasteFile} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => {
          const file = event.target.files?.[0];
          if (file) void recognizeImage(file);
          event.target.value = '';
        }} />
        {ocr?.progress !== undefined && <Typography.Text className={styles.pasteNotice} role="status" type="secondary">
          正在识别图片 {Math.round(ocr.progress * 100)}%
        </Typography.Text>}
        {recognition && <Typography.Text className={styles.pasteNotice} role="status" type="secondary">
          {recognition.fromImage ? '请对照原图核对型号、扭矩和数量' :
            recognition.count ? '已填入 ' + recognition.count + ' 项明细，请核对' : '请核对收件信息并手动填写型号'}
        </Typography.Text>}
        {recognition?.quantityNeedsReview && <Alert className={styles.inlineNotice} type="warning" showIcon
          title="数量可能识别不全，请核对原文并手动补齐样品和数量。" />}
        {ocr?.error && <Alert className={styles.inlineNotice} type="error" title={ocr.error} showIcon />}
        {recognition?.ownerNotice && <Alert className={styles.inlineNotice} type="warning" title={recognition.ownerNotice} showIcon />}
      </div>}
      {recognition?.ambiguous && <Alert className={styles.inlineNotice} type="warning" showIcon
        title={'请在对应明细核对扭矩与数量：' + recognition.ambiguous} />}
      {isEditing && status && ['pending_review', 'pending_shipment', 'in_production'].includes(status) &&
        <Alert type="warning" showIcon title="改型号、规格、扭矩或数量后，整单回到待制作，需重新签字审核。只改收件信息保留当前进度。" />}
      {isEditing && initial.unassignedTorque && <Alert className={styles.inlineNotice} type="info"
        title={'旧单扭矩参考：' + initial.unassignedTorque} />}
      {shipment && <Alert className={styles.inlineNotice} type="info" showIcon
        title="仅更正实际寄样记录，保留原签字和流程状态。再次送样请使用复寄。" />}
      <SampleItemFields mode="request" requireQuantity={Boolean(shipment)} />
      </section>
      <section className={styles.formSection} aria-label="跟单与送样原因">
      <Typography.Title level={5}>跟单与送样原因</Typography.Title>
      <div className={styles.grid}>
        {!shipment && <Form.Item name="salesId" label="跟单负责人" rules={[{ required: true }]}>
          <Select disabled={!allowSalesOwner} showSearch={{ optionFilterProp: 'label' }}
            options={[
              ...people.map(person => ({ value: person.id, label: person.name })),
              ...(!people.some(person => person.name === '王模君') ? [{ value: '__pending_sales_wang__', label: '王模君（待开通账号权限）', disabled: true }] : []),
            ]} />
        </Form.Item>}
        {shipment?.editTracking && <Form.Item name="trackingNo" label="顺丰单号" rules={[{
          validator: (_, value?: string) => value === shipment.trackingNo || SAMPLE_TRACKING_PATTERN.test(normalizeSampleTrackingNo(value ?? ''))
            ? Promise.resolve() : Promise.reject(new Error('顺丰单号须为 SF 加 13 位数字，或 12 位纯数字')),
        }]}><Input maxLength={160} /></Form.Item>}
        <Form.Item name="reason" label="送样原因">
          <Select allowClear={!resending} placeholder="选择送样原因" options={SAMPLE_REASON_OPTIONS.map(value => ({ value, label: value }))} />
        </Form.Item>
        {reason === '其他' && <Form.Item name="reasonNote" label="原因说明" className={styles.wide}><Input maxLength={497} /></Form.Item>}
      </div>
      </section>
      {resending ? <details className={styles.formSection} open={showCustomer} onToggle={event => setShowCustomer(event.currentTarget.open)}>
        <summary className={styles.resendSummary}>客户与收件信息{initial.customer ? ' · ' + initial.customer : ''}</summary>
        <section aria-label="客户信息">{customerFields}</section>
      </details> : <section className={styles.formSection} aria-label="客户信息">
        <Typography.Title level={5}>客户信息</Typography.Title>
        {customerFields}
      </section>}
      {shipment && <Form.Item name="correctionReason" label="更正原因" rules={[{ required: true }]}>
        <Select options={correctionReasons.map(value => ({ value, label: value }))} />
      </Form.Item>}
      {shipment && correctionReason === '其他' && <Form.Item name="note" label="其他原因" rules={[{ required: true, whitespace: true, message: '请填写更正原因' }]}>
        <Input.TextArea rows={2} maxLength={1000} placeholder="请说明录入错误及更正内容" />
      </Form.Item>}
      <div className={styles.requestActions}>
        <Button onClick={onCancel}>取消</Button>
        {onSaveDraft && <Button disabled={ocr?.progress !== undefined} onClick={() => onSaveDraft({
          request: requestValues(form.getFieldsValue()), sourceNumber, text,
        })}>暂存草稿</Button>}
        <Button htmlType="submit" type="primary" loading={busy}>{shipment ? '保存更正' : isEditing ? '保存需求' : resending ? '提交复寄需求' : '提交需求'}</Button>
      </div>
    </Form>
    <SampleFlow status={status} />
  </div></ConfigProvider>;
}
