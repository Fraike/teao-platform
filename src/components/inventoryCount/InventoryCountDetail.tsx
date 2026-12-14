import { useIsMobile } from '../../lib/useIsMobile';
import { useState } from 'react';
import { Alert, App, Button, Card, Descriptions, Input, InputNumber, Select, Space, Table, Tag } from 'antd';
import { inventoryCountNeedsAnalysis } from '../../../server/shared/inventory-count-tolerance.ts';
import { api } from '../../lib/api';
import { INVENTORY_COUNT_API, inventoryCountError, inventoryCountState, inventoryCountTime } from '../../lib/inventoryCounts';
import type { InventoryCountItem, InventoryCountTask } from '../../types/inventoryCount';
import styles from './InventoryCount.module.css';

const presets = {
  reason: ['库位或批次记录不一致', '待核对出入库流水', '出入库单据尚未入账', '计数或单位换算有误', '其他'],
  resolution: ['按公司库存调整流程处理', '复盘并核对出入库单据', '核实单据后补录或更正', '复核库位、批次及单位', '其他'],
} as const;
type NoteField = keyof typeof presets;
type NoteChoice = { option?: string; custom?: string };

export function InventoryCountDetail({ task, userId, onUpdate }: {
  task: InventoryCountTask; userId?: string; onUpdate: (value: InventoryCountTask) => void;
}) {
  const isMobile = useIsMobile();
  const { message, modal } = App.useApp();
  const [counts, setCounts] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(task.items.map(item => [item.id, item.counted ?? null])));
  const [notes, setNotes] = useState<Record<string, Partial<Record<NoteField, NoteChoice>>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owner = task.assigneeId === userId;
  const counting = task.state === 'counting';
  const editing = owner && counting;
  const analyzing = owner && task.state === 'analysis';
  const updateNote = (id: string, field: NoteField, value: NoteChoice) =>
    setNotes(previous => ({ ...previous, [id]: { ...previous[id], [field]: value } }));
  const entries = Object.fromEntries(task.items.filter(inventoryCountNeedsAnalysis).map(item => {
    const text = (field: NoteField) => {
      const choice = notes[item.id]?.[field];
      return choice?.option === '其他' ? choice.custom?.trim() || '' : choice?.option ?? presets[field][0];
    };
    return [item.id, { reason: text('reason'), resolution: text('resolution') }];
  }));

  function analysisField(item: InventoryCountItem, field: NoteField, label: string, maxLength: number) {
    if (!analyzing || !inventoryCountNeedsAnalysis(item)) return item[field] || '—';
    const choice = notes[item.id]?.[field];
    const option = choice?.option ?? presets[field][0];
    return <div className={styles.analysisField}>
      <Select aria-label={item.code + ' ' + label} disabled={busy} value={option}
        options={presets[field].map(value => ({ value, label: value }))}
        onChange={value => updateNote(item.id, field, { ...choice, option: value })} />
      {option === '其他' && <Input aria-label={item.code + ' 自填' + label} placeholder={'请填写' + label}
        maxLength={maxLength} disabled={busy} value={choice?.custom ?? ''}
        onChange={event => updateNote(item.id, field, { option, custom: event.target.value })} />}
    </div>;
  }

  async function write(action: 'draft' | 'submit' | 'analysis') {
    setBusy(true); setError('');
    const base = INVENTORY_COUNT_API + '/' + task.month;
    let saved: InventoryCountTask | undefined;
    try {
      if (action === 'draft' || action === 'submit') {
        saved = (await api.put<{ data: InventoryCountTask }>(base + '/draft', { version: task.version, counts })).data;
      }
      const data = action === 'draft' ? saved! : (await api.post<{ data: InventoryCountTask }>(base + '/' + action,
        { version: saved?.version ?? task.version, ...(action === 'analysis' ? { entries } : {}) })).data;
      onUpdate(data);
      void message.success(action === 'draft' ? '实盘草稿已保存' : action === 'submit' ? '已提交实盘并对账' : '盘点已结案');
    } catch (reason) {
      if (saved) onUpdate(saved);
      setError(inventoryCountError(reason));
    } finally { setBusy(false); }
  }

  const countField = (item: InventoryCountItem) => editing
    ? <InputNumber aria-label={item.code + ' 实盘数量'} min={0} max={9_000_000_000} controls={false}
      value={counts[item.id]} disabled={busy} onChange={value => setCounts(previous => ({ ...previous, [item.id]: value }))} />
    : item.counted ?? '—';
  const differenceTag = (value: number, item: InventoryCountItem) => {
    const exceeded = inventoryCountNeedsAnalysis(item);
    return <Space wrap size={4}>
      <Tag color={exceeded ? value < 0 ? 'red' : 'orange' : value === 0 ? 'green' : 'blue'}>
        {value > 0 ? '+' + value : value}
      </Tag>
      {value !== 0 && !exceeded && <Tag color="blue">公差内</Tag>}
    </Space>;
  };

  return <div className={styles.stack}>
    {error && <Alert type="error" showIcon title={error} />}
    <Descriptions size="small" column={isMobile ? 1 : 2} items={[
      { label: '状态', children: <Tag>{inventoryCountState[task.state]}</Tag> },
      { label: '负责人', children: task.assigneeName },
      { label: '截止日', children: task.dueOn },
      ...(task.bookAt ? [{ label: '金蝶取数时间', children: inventoryCountTime(task.bookAt) }] : []),
    ]} />
    <Alert type="info" showIcon title={counting ? '先录入实盘数量，整单提交后查看金蝶实存、差异和公差。' :
      '公差内差异可接受。若盘点与取数之间有出入库，请结合流水判断。'} />
    {!counting && <Space wrap><Tag color="green">一致 {task.matched}</Tag>
      <Tag color="blue">公差内 {task.tolerated ?? 0}</Tag>
      <Tag color="orange">超差盘盈 {task.surplus}</Tag><Tag color="red">超差盘亏 {task.shortage}</Tag></Space>}
    {isMobile ? task.items.map(item => <Card key={item.id} size="small" title={item.code} className={styles.mobileItem}>
      <div className={styles.stack}>
        <div>{item.name} · {item.warehouse.name}{item.specification && ` · ${item.specification}`}</div>
        <div>实盘数量 {countField(item)} {item.unit}</div>
        {item.countedAt && <div>实盘记录时间 {inventoryCountTime(item.countedAt)}</div>}
        {!counting && <>
          <Space wrap><span>金蝶实存 {item.book}</span><span>差异 {differenceTag(item.difference ?? 0, item)}</span>
            <span>允许公差 ±{item.tolerance ?? 0}</span></Space>
          <div>差异原因<div>{analysisField(item, 'reason', '差异原因', 500)}</div></div>
          <div>处理说明<div>{analysisField(item, 'resolution', '处理说明', 1000)}</div></div>
        </>}
      </div>
    </Card>) : <Table<InventoryCountItem> rowKey="id" size="small" scroll={{ x: counting ? 900 : 1650 }}
      pagination={false} dataSource={task.items} columns={[
        { title: '料号', dataIndex: 'code', width: 124 },
        { title: '名称', dataIndex: 'name', width: 160 },
        { title: '规格', dataIndex: 'specification', width: 130, render: value => value || '—' },
        { title: '仓库', width: 110, render: (_, item) => item.warehouse.name },
        { title: '单位', dataIndex: 'unit', width: 65 },
        { title: '实盘数量', width: 132, render: (_, item) => countField(item) },
        { title: '实盘记录时间', width: 155, render: (_, item) => item.countedAt ? inventoryCountTime(item.countedAt) : '—' },
        ...(!counting ? [
          { title: '金蝶实存', dataIndex: 'book', width: 105 },
          { title: '差异', dataIndex: 'difference', width: 118, render: differenceTag },
          { title: '允许公差', width: 86, render: (_: unknown, item: InventoryCountItem) => '±' + (item.tolerance ?? 0) },
          { title: '差异原因', width: 210, render: (_: unknown, item: InventoryCountItem) => analysisField(item, 'reason', '差异原因', 500) },
          { title: '处理说明', width: 238, render: (_: unknown, item: InventoryCountItem) => analysisField(item, 'resolution', '处理说明', 1000) },
        ] : []),
      ]} />}
    {(editing || analyzing) && <Space wrap className={styles.actions}>
      {editing && <Button onClick={() => void write('draft')} disabled={busy}>保存草稿</Button>}
      {editing && <Button type="primary" loading={busy} disabled={task.items.some(item => counts[item.id] === null)}
        onClick={() => modal.confirm({ title: '提交实盘并读取金蝶库存？', content: '提交后将保存本轮账面快照和差异。',
          okText: '提交并对账', onOk: () => write('submit') })}>提交并对账</Button>}
      {analyzing && <Button type="primary" loading={busy}
        disabled={Object.values(entries).some(entry => !entry.reason || !entry.resolution)}
        onClick={() => void write('analysis')}>保存分析并结案</Button>}
    </Space>}
    <details><summary>操作记录</summary><ul>
      {task.history.map(({ at, actor, action }, index) => <li key={index}>{inventoryCountTime(at)} · {actor} · {action}</li>)}
    </ul></details>
  </div>;
}
