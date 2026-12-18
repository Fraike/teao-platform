import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Input, Select, Space, Table, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { api } from '../lib/api';
import { STOCK_PATH } from '../../server/shared/inventory-count-access.ts';
import type { InventoryResult, StockItem } from '../types/inventoryQuery';
import styles from './InventoryQuery.module.css';

const groups = { finished: '成品', semi: '半成品' };
const format = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 6 });
const options = (values: string[]) => [...new Set(values)].sort().map(value => ({ value, label: value }));

export function InventoryQueryPage() {
  const [data, setData] = useState<InventoryResult>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<string>();
  const [warehouse, setWarehouse] = useState<string>();
  const [category, setCategory] = useState<string>();
  const [balance, setBalance] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    api.get<{ data: InventoryResult }>('/api' + STOCK_PATH + (refresh ? '?refresh=1' : ''), { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) { setData(data); setError(data.warning || ''); }
      }).catch(reason => {
        if (!controller.signal.aborted) {
          if (reason.status === 401 || reason.status === 403) setData(undefined);
          setError(reason.message || '读取库存失败');
        }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  const summary = useMemo(() => {
    const all = data?.rows ?? [];
    return {
      warehouses: options(all.flatMap(item => item.details.map(detail => detail.warehouse))),
      categories: options(all.map(item => item.category)),
      counts: Object.entries(groups).map(([key, label]) => {
        const items = all.filter(row => row.group === key);
        const sums = new Map<string, number>();
        for (const row of items) sums.set(row.unit, (sums.get(row.unit) ?? 0) + row.quantity);
        return { label, count: new Set(items.map(item => item.code)).size,
          total: [...sums].map(([unit, value]) => format(value) + ' ' + unit).join('、') };
      }),
    };
  }, [data]);

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return (data?.rows ?? []).filter(row => (!group || row.group === group) && (!category || row.category === category)
      && [row.code, row.name, row.specification].some(value => value?.toLowerCase().includes(keyword)))
      .map(row => {
        if (!warehouse) return row;
        const details = row.details.filter(line => line.warehouse === warehouse);
        return { ...row, details, quantity: Number(details.reduce((sum, line) => sum + line.quantity, 0).toFixed(6)) };
      }).filter(row => (!warehouse || row.details.length || balance === 'zero') &&
        (!balance || (balance === 'zero' ? row.quantity === 0 : row.quantity !== 0)));
  }, [data, search, group, category, warehouse, balance]);

  return <main className={styles.page}>
    <Space wrap>
      <Typography.Title level={4}>库存查询</Typography.Title>
      <Button icon={<ReloadOutlined />} loading={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>刷新金蝶库存</Button>
      {data && <Typography.Text type="secondary">更新于 {new Date(data.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</Typography.Text>}
    </Space>
    {error && <Alert showIcon type={data ? 'warning' : 'error'} title={error} />}
    {data && <div className={styles.summary}>{summary.counts.map(row => <Card key={row.label} size="small">
      <Typography.Text type="secondary">{row.label} · 全部仓库 · {row.count} 个料号</Typography.Text>
      <div className={styles.total}>{row.total || '—'}</div>
    </Card>)}</div>}
    <Card size="small">
      <div className={styles.filters}>
        <Input allowClear placeholder="料号、商品名称或规格型号" value={search} onChange={event => setSearch(event.target.value)} />
        <Select allowClear placeholder="成品 / 半成品" options={Object.entries(groups).map(([value, label]) => ({ value, label }))} onChange={setGroup} />
        <Select showSearch allowClear placeholder="全部分类" options={summary.categories} onChange={setCategory} />
        <Select showSearch allowClear placeholder="全部仓库" options={summary.warehouses} onChange={setWarehouse} />
        <Select allowClear placeholder="全部库存" options={[{ value: 'zero', label: '零库存' }, { value: 'stock', label: '非零库存' }]} onChange={setBalance} />
      </div>
      <Table<StockItem> rowKey="id" loading={loading} dataSource={rows} size="small" scroll={{ x: 820 }}
        pagination={{ defaultPageSize: 20, showTotal: total => '共 ' + total + ' 项' }}
        columns={[{ title: '内部料号', dataIndex: 'code' }, { title: '商品名称', dataIndex: 'name' },
          { title: '规格型号', dataIndex: 'specification' }, { title: '分类', render: (_, item) => <><Tag>{groups[item.group]}</Tag>{item.category}</> },
          { title: '实存数量', dataIndex: 'quantity', align: 'right', render: format, sorter: (a,b) => a.quantity - b.quantity },
          { title: '单位', dataIndex: 'unit' }]}
        expandable={{ expandRowByClick: true, rowExpandable: row => row.details.length > 0, expandedRowRender: row =>
          <Table size="small" rowKey="detailKey" dataSource={row.details.map((d,i) => ({ ...d, detailKey: i }))} pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={[{ title: '仓库', dataIndex: 'warehouse' }, { title: '批次', dataIndex: 'batch' },
              { title: '库位', dataIndex: 'location' }, { title: '实存数量', dataIndex: 'quantity', render: format }]} /> }} />
    </Card>
  </main>;
}
