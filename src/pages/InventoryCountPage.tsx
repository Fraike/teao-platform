import { useIsMobile } from '../lib/useIsMobile';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, DatePicker, Drawer, Input, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useSearchParams } from 'react-router-dom';
import { InventoryCountReassign } from '../components/inventoryCount/InventoryCountReassign';
import { InventoryCountDetail } from '../components/inventoryCount/InventoryCountDetail';
import { InventoryCountToleranceGuide, InventoryCountTutorial } from '../components/inventoryCount/InventoryCountGuide';
import styles from '../components/inventoryCount/InventoryCount.module.css';
import { api } from '../lib/api';
import { useAuthStore } from '../lib/authStore';
import { INVENTORY_COUNT_API, inventoryCountError, inventoryCountState } from '../lib/inventoryCounts';
import type { InventoryCountState, InventoryCountSummary, InventoryCountTask } from '../types/inventoryCount';

export function InventoryCountPage() {
  const isMobile = useIsMobile();
  const user = useAuthStore(state => state.user);
  const [params, setParams] = useSearchParams();
  const month = params.get('task');
  const [filters, setFilters] = useState({ month: '', code: '', state: '' });
  const [code, setCode] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<{ rows: InventoryCountSummary[]; total: number }>();
  const [task, setTask] = useState<InventoryCountTask>();
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ ...filters, page: String(page) });
    void api.get<{ data: { rows: InventoryCountSummary[]; total: number } }>(
      INVENTORY_COUNT_API + '?' + query, { signal: controller.signal },
    ).then(({ data }) => { if (!controller.signal.aborted) { setList(data); setError(''); } })
      .catch(reason => { if (!controller.signal.aborted) setError(inventoryCountError(reason)); });
    return () => controller.abort();
  }, [filters, page, revision, user?.id]);

  useEffect(() => {
    if (!month) return;
    const controller = new AbortController();
    void api.get<{ data: InventoryCountTask }>(INVENTORY_COUNT_API + '/' + encodeURIComponent(month), { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) { setTask(data); setDetailError(''); } })
      .catch(reason => { if (!controller.signal.aborted) { setTask(undefined); setDetailError(inventoryCountError(reason)); } });
    return () => controller.abort();
  }, [month, user?.id]);

  function show(value?: string) {
    setDetailError('');
    if (task?.month !== value) setTask(undefined);
    const query = new URLSearchParams(params);
    if (value) query.set('task', value); else query.delete('task');
    setParams(query);
  }

  return <section className={styles.page}>
    <header className={styles.header}>
      <Space wrap className={styles.titleBar}>
        <Typography.Title level={3}>库存盘点</Typography.Title>
        <InventoryCountTutorial />
      </Space>
      <Button onClick={refresh}>刷新清单</Button>
    </header>
    <Card size="small"><Space wrap>
      <DatePicker aria-label="盘点月份" picker="month" format="YYYY-MM" placeholder="盘点月份"
        value={filters.month ? dayjs(filters.month + '-01') : null} onChange={value => {
          setPage(1); setFilters(previous => ({ ...previous, month: value?.format('YYYY-MM') ?? '' }));
        }} />
      <Select aria-label="盘点状态" placeholder="全部状态" allowClear value={filters.state || undefined}
        options={Object.entries(inventoryCountState).map(([value, label]) => ({ value, label }))}
        onChange={state => { setPage(1); setFilters(previous => ({ ...previous, state: state ?? '' })); }} />
      <Input.Search aria-label="搜索料号" placeholder="搜索料号" allowClear value={code} onChange={event => setCode(event.target.value)}
        onSearch={value => { setPage(1); setFilters(previous => ({ ...previous, code: value.trim() })); }} />
    </Space></Card>
    <InventoryCountToleranceGuide />
    {error && <Alert showIcon type="error" title={error} />}
    <Card size="small">
      <Table<InventoryCountSummary> rowKey="month" size="small" scroll={isMobile ? undefined : { x: 680 }}
        loading={!list && !error} dataSource={list?.rows ?? []} pagination={{
          current: page, total: list?.total ?? 0, pageSize: 30, showSizeChanger: false, onChange: setPage,
        }} columns={isMobile ? [{ title: '月度盘点', render: (_, row) => <div className={styles.stack}>
          <Space wrap><Button type="link" onClick={() => show(row.month)}>{row.month}</Button><Tag>{inventoryCountState[row.state]}</Tag></Space>
          <span>{row.assigneeName} · 截止 {row.dueOn}</span>
        </div> }] : [
          { title: '盘点月份', dataIndex: 'month', render: (value: string) => <Button type="link" onClick={() => show(value)}>{value}</Button> },
          { title: '负责人', dataIndex: 'assigneeName' },
          { title: '截止日', dataIndex: 'dueOn' },
          { title: '状态', dataIndex: 'state', render: (value: InventoryCountState) => <Tag>{inventoryCountState[value]}</Tag> },
          { title: '一致／公差内／超差盘盈／超差盘亏', render: (_, row) => row.state === 'counting' ? '—' :
            [row.matched, row.tolerated ?? 0, row.surplus, row.shortage].join(' ／ ') },
        ]} />
    </Card>
    <Drawer title={month ? month + ' 库存盘点' : '库存盘点'} open={Boolean(month)} onClose={() => show()} width="min(1240px, 100vw)" destroyOnHidden
      extra={user?.role === 'admin' && task && task.month === month && task.state !== 'completed'
        ? <InventoryCountReassign key={task.month} task={task} onUpdate={value => { setTask(value); refresh(); }} /> : undefined}>
      {detailError ? <Alert type="error" showIcon title={detailError} /> : task?.month === month && task
        ? <InventoryCountDetail key={task.month + ':' + task.state + ':' + task.assigneeId} task={task} userId={user?.id}
          onUpdate={value => { setTask(value); refresh(); }} /> : <Spin />}
    </Drawer>
  </section>;
}
