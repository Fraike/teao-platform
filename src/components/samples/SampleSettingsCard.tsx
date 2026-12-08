import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Input, Modal, Select, Spin, Typography, message } from 'antd';
import { sampleError, samplesApi } from '../../lib/samples';
import { SAMPLE_INTAKE_NAMES, SAMPLE_PRIMARY_REVIEWER_NAME } from '../../../server/shared/sample-access.ts';
import type { SampleSettings, SampleSettingsInput } from '../../types/samples';
import styles from './Samples.module.css';

function SampleSettingsForm({ onSaved }: { onSaved: () => void }) {
  const [settings, setSettings] = useState<SampleSettings>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void samplesApi.settings(controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data.intakeCandidates) || !Array.isArray(data.backupCandidates)) {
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
  const backups = settings?.backupCandidates.map(person => ({ value: person.id, label: person.name })) ?? [];
  const unavailable = settings && (!settings.primaryReviewer || !intake.length);
  const initialValues = {
    intakeId: intake.find(person => person.value === settings?.config?.intakeId)?.value,
    backupIds: (settings?.config?.backupIds ?? []).filter(id => backups.some(person => person.value === id)),
  };
  return <>
    {error && <Alert className={styles.submitError} type="error" title={error} showIcon />}
    {unavailable && <Alert className={styles.submitError} type="warning" showIcon
      title="请核对指定接单人和主审核人的账号及样品工程权限。" />}
    {settings ? <Form<SampleSettingsInput> layout="vertical" disabled={busy} initialValues={initialValues}
      onFinish={value => void save(value)}>
      <Form.Item name="intakeId" label="默认接单人" rules={[{ required: true }]}>
        <Select options={intake} placeholder={'选择' + SAMPLE_INTAKE_NAMES.join('或')} />
      </Form.Item>
      <Form.Item label="主审核人" htmlFor="sample-primary-reviewer">
        <Input id="sample-primary-reviewer" readOnly value={SAMPLE_PRIMARY_REVIEWER_NAME} />
      </Form.Item>
      <Form.Item name="backupIds" label="备用审核人">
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
      <Typography.Text type="secondary">选择默认接单人和备用审核人，主审核人为{SAMPLE_PRIMARY_REVIEWER_NAME}。</Typography.Text>
    </Card>
    <Modal open={open} destroyOnHidden footer={null} title="样品管理人员设置" onCancel={() => setOpen(false)}>
      <SampleSettingsForm onSaved={() => { setOpen(false); void message.success('样品流程设置已保存'); }} />
    </Modal>
  </>;
}
