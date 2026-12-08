import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Form, Modal, Select, Space, Switch } from 'antd';
import { api } from '../../lib/api';
import { INVENTORY_COUNT_API, inventoryCountError, inventoryCountTime } from '../../lib/inventoryCounts';
import type { InventoryCountConfig, InventoryCountSettings, InventoryWarehouse } from '../../types/inventoryCount';

function InventoryCountSettingsForm() {
  const { message } = App.useApp();
  const [form] = Form.useForm<InventoryCountConfig>();
  const enabled = Form.useWatch("enabled", form);
  const assigneeId = Form.useWatch("assigneeId", form);
  const [settings, setSettings] = useState<InventoryCountSettings>();
  const [warehouses, setWarehouses] = useState<InventoryWarehouse[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api.get<{ data: InventoryCountSettings }>(INVENTORY_COUNT_API + '/settings', { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setSettings(data);
        form.setFieldsValue({ ...data.config, assigneeId: data.config?.assigneeId ?? (data.assignee.eligible ? data.assignee.id : undefined) });
      }).catch(reason => { if (!controller.signal.aborted) setError(inventoryCountError(reason)); });
    return () => controller.abort();
  }, [form, revision]);

  async function run(action: 'save' | 'warehouses' | 'generate', values?: InventoryCountConfig) {
    setBusy(true); setError('');
    try {
      if (action === 'save') {
        const { data } = await api.put<{ data: InventoryCountConfig }>(INVENTORY_COUNT_API + '/settings', values);
        setSettings(previous => previous && { ...previous, config: data });
        void message.success('库存盘点设置已保存');
      } else if (action === 'warehouses') {
        const { data } = await api.get<{ data: InventoryWarehouse[] }>(INVENTORY_COUNT_API + '/warehouses');
        setWarehouses(data);
        if (!data.length) setError('金蝶没有返回可供确认的仓库');
      } else {
        await api.post(INVENTORY_COUNT_API + '/generate');
        void message.success('本月盘点单已就绪');
      }
    } catch (reason) { setError(inventoryCountError(reason)); }
    finally {
      setBusy(false);
      if (action === 'generate') setRevision(value => value + 1);
    }
  }

  function options(savedId?: string) {
    return [...warehouses.map(warehouse => ({ value: warehouse.id, label: warehouse.name + ' · ' + warehouse.id })),
      ...(savedId && !warehouses.some(warehouse => warehouse.id === savedId) ? [{ value: savedId, label: '当前仓库 · ' + savedId }] : [])];
  }

  return <Form form={form} layout="vertical" initialValues={{ enabled: false }}
    onFinish={values => void run('save', values)} disabled={busy}>
    {error && <Alert type="error" showIcon title={error} />}
    {settings?.attempt && <Alert type="warning" showIcon title={settings.attempt.error} description={inventoryCountTime(settings.attempt.at)} />}
    <Form.Item name="assigneeId" label="默认盘点人" extra="仅对以后生成的盘点任务生效。">
      <Select showSearch={{ optionFilterProp: 'label' }} loading={!settings && !error} placeholder="默认胡锡兰"
        options={[
          ...(settings?.candidates ?? []).map(person => ({
            label: person.name + (person.bound ? '' : '（未绑定企微）'), value: person.id, disabled: false,
          })),
          ...(settings?.assignee.id && !settings.assignee.eligible ? [{
            label: settings.assignee.name + '（盘点权限待开通）', value: settings.assignee.id, disabled: true,
          }] : []),
        ]} />
    </Form.Item>
    <Button loading={busy} onClick={() => void run('warehouses')}>读取金蝶仓库</Button>
    <Form.Item label="成品仓" name="finishedWarehouseId" rules={[{ required: true, message: '请选择成品仓' }]}>
      <Select showSearch={{ optionFilterProp: 'label' }} placeholder="读取后选择金蝶成品仓" options={options(settings?.config?.finishedWarehouseId)} />
    </Form.Item>
    <Form.Item label="半成品仓" name="semiWarehouseId" rules={[{ required: true, message: '请选择半成品仓' }]}>
      <Select showSearch={{ optionFilterProp: 'label' }} placeholder="读取后选择金蝶半成品仓" options={options(settings?.config?.semiWarehouseId)} />
    </Form.Item>
    <Form.Item label="启用月度调度" name="enabled" valuePropName="checked"
      extra="每月首个工作日北京时间 09:00 发起，当月最后一个工作日截止。">
      <Switch disabled={!enabled && !settings?.candidates?.some(person => person.id === assigneeId && person.bound)} />
    </Form.Item>
    <Space wrap>
      <Button type="primary" htmlType="submit" loading={busy} disabled={!settings}>保存设置</Button>
      <Button onClick={() => void run('generate')} disabled={!settings?.config?.enabled || busy}>生成或重试本月任务</Button>
    </Space>
  </Form>;
}

export function InventoryCountSettingsCard() {
  const [open, setOpen] = useState(false);
  return <Card title="库存盘点" size="small">
    <Button onClick={() => setOpen(true)}>设置盘点仓库与调度</Button>
    <Modal open={open} title="月度库存盘点设置" footer={null} destroyOnHidden onCancel={() => setOpen(false)}>
      {open && <InventoryCountSettingsForm />}
    </Modal>
  </Card>;
}
