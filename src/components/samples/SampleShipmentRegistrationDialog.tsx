import { useState } from 'react';
import { Alert, Form, Input, Modal, Select } from 'antd';
import { normalizeSampleTrackingNo, SAMPLE_TRACKING_PATTERN } from '../../../server/shared/sample-access.ts';
import { sampleError, samplesApi } from '../../lib/samples';
import type { SampleDetail, SamplePerson, SampleShipmentRegistration } from '../../types/samples';
import { SampleDatePicker } from './SampleDatePicker';
import { SampleItemFields } from './SampleItemFields';
import styles from './Samples.module.css';

export function SampleShipmentRegistrationDialog({ people, onClose, onSaved }: {
  people: SamplePerson[];
  onClose: () => void;
  onSaved: (sample: SampleDetail) => void;
}) {
  const [form] = Form.useForm<SampleShipmentRegistration>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shippingOpen, setShippingOpen] = useState(true);
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()));

  async function submit(values: SampleShipmentRegistration) {
    setBusy(true);
    setError('');
    try {
      const { data } = await samplesApi.registerShipment(values);
      onSaved(data);
    } catch (reason) {
      setError(sampleError(reason));
    } finally {
      setBusy(false);
    }
  }

  return <Modal open title="工程寄样登记" width={880} okText="保存寄样记录" confirmLoading={busy}
    closable={!busy} mask={{ closable: !busy }} cancelButtonProps={{ disabled: busy }}
    onOk={() => form.submit()} onCancel={onClose}>
    <Form<SampleShipmentRegistration> form={form} layout="vertical" disabled={busy}
      initialValues={{ shippedOn: today, items: [{ model: '' }] }} onFinish={submit}>
      {error && <Alert type="error" showIcon title={error} className={styles.submitError} />}
      <Form.Item name="shippedOn" label="实际寄出日期" rules={[{ required: true, message: '请选择实际寄出日期' }]}>
        <SampleDatePicker maxDate={today} />
      </Form.Item>
      <SampleItemFields mode="request" />
      <Form.Item name="note" label="工程备注"><Input.TextArea autoSize maxLength={2000} /></Form.Item>
      <details className={styles.formSection} open={shippingOpen} onToggle={event => setShippingOpen(event.currentTarget.open)}>
        <summary className={styles.resendSummary}>寄送信息（选填）</summary>
        <div className={styles.grid}>
          <Form.Item name="customer" label="客户名称"><Input maxLength={240} /></Form.Item>
          <Form.Item name="salesId" label="跟单负责人"><Select allowClear options={people.map(({ id, name }) => ({ value: id, label: name }))} /></Form.Item>
          <Form.Item name={['recipient', 'name']} label="收件人"><Input maxLength={100} /></Form.Item>
          <Form.Item name={['recipient', 'phone']} label="电话"><Input type="tel" maxLength={60} /></Form.Item>
          <Form.Item name={['recipient', 'address']} label="地址"><Input maxLength={500} /></Form.Item>
          <Form.Item name="trackingNo" label="顺丰单号" rules={[{
            validator: (_, value?: string) => !value?.trim() || SAMPLE_TRACKING_PATTERN.test(normalizeSampleTrackingNo(value))
              ? Promise.resolve() : Promise.reject(new Error('顺丰单号须为 SF 加 13 位数字，或 12 位纯数字')),
          }]}><Input maxLength={120} /></Form.Item>
        </div>
      </details>
    </Form>
  </Modal>;
}
