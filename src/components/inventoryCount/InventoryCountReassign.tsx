import { useEffect, useState } from 'react';
import { Alert, App, Button, Form, Input, Modal, Select } from 'antd';
import { api } from '../../lib/api';
import { INVENTORY_COUNT_API, inventoryCountError } from '../../lib/inventoryCounts';
import type { InventoryCountPerson, InventoryCountSettings, InventoryCountTask } from '../../types/inventoryCount';

type Assignment = { assigneeId: string; reason: string };

export function InventoryCountReassign({ task, onUpdate }: {
  task: InventoryCountTask; onUpdate: (value: InventoryCountTask) => void;
}) {
  const { message } = App.useApp();
  const [form] = Form.useForm<Assignment>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<InventoryCountPerson[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api.get<{ data: InventoryCountSettings }>(INVENTORY_COUNT_API + '/settings', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setCandidates(data.candidates); })
      .catch(reason => { if (!controller.signal.aborted) setError(inventoryCountError(reason)); });
    return () => controller.abort();
  }, [open]);

  async function save(values: Assignment) {
    setBusy(true); setError('');
    try {
      const { data } = await api.post<{ data: InventoryCountTask }>(INVENTORY_COUNT_API + '/' + task.month + '/reassign',
        { ...values, version: task.version });
      setOpen(false);
      onUpdate(data);
      void message.success('盘点任务已改派');
    } catch (reason) { setError(inventoryCountError(reason)); }
    finally { setBusy(false); }
  }

  return <>
    <Button onClick={() => { setCandidates(undefined); setError(''); setOpen(true); }}>改派盘点人</Button>
    <Modal open={open} destroyOnHidden title="改派盘点人" okText="确认改派" confirmLoading={busy}
      onCancel={() => { if (!busy) setOpen(false); }} onOk={() => form.submit()}>
      {error && <Alert type="error" showIcon title={error} />}
      <Form form={form} layout="vertical" clearOnDestroy disabled={busy} onFinish={values => void save(values)}>
        <Form.Item name="assigneeId" label="新盘点人" rules={[{ required: true }]}>
          <Select loading={!candidates && !error} showSearch={{ optionFilterProp: 'label' }}
            options={candidates?.filter(person => person.id !== task.assigneeId).map(person => ({
              value: person.id, label: person.name + (person.bound ? '' : '（未绑定企微）'),
            }))} />
        </Form.Item>
        <Form.Item name="reason" label="改派原因" rules={[{ required: true, whitespace: true }]}>
          <Input.TextArea rows={2} maxLength={500} />
        </Form.Item>
      </Form>
    </Modal>
  </>;
}
