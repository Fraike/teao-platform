import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Modal, Select, Spin, Typography, message } from 'antd';
import { sampleError, samplesApi } from '../../lib/samples';
import type { SampleSettings, SampleSettingsInput } from '../../types/samples';
import styles from './Samples.module.css';

function SampleSettingsForm({ onSaved }: { onSaved: () => void }) {
  const [form] = Form.useForm<SampleSettingsInput>();
  const selectedReviewer = Form.useWatch('reviewerId', form);
  const [settings, setSettings] = useState<SampleSettings>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void samplesApi.settings(controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.intakeCandidates) || !Array.isArray(data.reviewerCandidates)) {
        throw new Error('样品人员设置接口需要更新，请在后端加载新版本后重试。');
      }
      setSettings(data);
    })
      .catch(reason => { if (!controller.signal.aborted) setError(sampleError(reason)); });
    return () => controller.abort();
  }, []);
  async function save(values: SampleSettingsInput) {
    setBusy(true);
    setError('');
    try { await samplesApi.configure(values); onSaved(); }
    catch (reason) { setError(sampleError(reason)); }
    finally { setBusy(false); }
  }
  const intake = settings?.intakeCandidates.map(person => ({ value: person.id, label: person.name })) ?? [];
  const reviewers = settings?.reviewerCandidates.map(person => ({ value: person.id, label: person.name })) ?? [];
  const primary = selectedReviewer ?? settings?.primaryReviewer?.id;
  const backups = reviewers.filter(person => person.value !== primary);
  const unavailable = settings && (!reviewers.length || !intake.length);
  const initialValues = {
    intakeId: intake.find(person => person.value === settings?.config?.intakeId)?.value,
    reviewerId: settings?.primaryReviewer?.id,
    backupIds: (settings?.config?.backupIds ?? []).filter(id => reviewers.some(person => person.value === id)),
  };
  return <>
    {error && <Alert className={styles.submitError} type="error" title={error} showIcon />}
    {unavailable && <Alert className={styles.submitError} type="warning" showIcon
      title="暂无可用人员，请在用户管理中检查账号状态和样品权限。" />}
    {settings ? <Form<SampleSettingsInput> form={form} layout="vertical" disabled={busy} initialValues={initialValues}
      onFinish={value => void save(value)}>
      <Form.Item name="intakeId" label="默认接单人" rules={[{ required: true }]}>
        <Select options={intake} placeholder="搜索或选择默认接单人" showSearch={{ optionFilterProp: 'label' }} />
      </Form.Item>
      <Form.Item name="reviewerId" label="主审核人" rules={[{ required: true }]}>
        <Select options={reviewers} placeholder="搜索或选择主审核人" showSearch={{ optionFilterProp: 'label' }}
          onChange={id => form.setFieldValue('backupIds', (form.getFieldValue('backupIds') ?? []).filter((backup: string) => backup !== id))} />
      </Form.Item>
      <Form.Item name="backupIds" label="备用审核人" dependencies={['intakeId', 'reviewerId']}
        extra="默认接单人和主审核人是同一人时，至少选择一位备用审核人。"
        rules={[({ getFieldValue }) => ({
          validator: (_, ids?: string[]) => {
            const intakeId = getFieldValue('intakeId');
            const reviewerId = getFieldValue('reviewerId');
            return intakeId && intakeId === reviewerId && !ids?.some(id => id !== reviewerId)
              ? Promise.reject(new Error('请选择至少一位备用审核人')) : Promise.resolve();
          },
        })]}>
        <Select mode="multiple" options={backups} showSearch={{ optionFilterProp: 'label' }} />
      </Form.Item>
      <div className={styles.itemControls}><Button type="primary" htmlType="submit" disabled={Boolean(unavailable)} loading={busy}>保存</Button></div>
    </Form> : !error && <Spin />}
  </>;
}

export function SampleSettingsCard() {
  const [open, setOpen] = useState(false);
  return <>
    <Card size="small" title="样品管理流程" extra={<Button onClick={() => setOpen(true)}>人员设置</Button>}>
      <Typography.Text type="secondary">选择默认接单人、主审核人和备用审核人。</Typography.Text>
    </Card>
    <Modal open={open} destroyOnHidden footer={null} title="样品管理人员设置" onCancel={() => setOpen(false)}>
      <SampleSettingsForm onSaved={() => { setOpen(false); void message.success('样品流程设置已保存'); }} />
    </Modal>
  </>;
}
