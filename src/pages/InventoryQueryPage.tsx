import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, Input, Segmented, Select, Table, Tag, Typography } from 'antd';
import { DownOutlined, ReloadOutlined, SearchOutlined, UndoOutlined, UpOutlined } from '@ant-design/icons';
import { categoryKey, filterInventory, summarizeInventory } from '../lib/inventoryQuery';
import { useIsMobile } from '../lib/useIsMobile';
import { api } from '../lib/api';
import { STOCK_PATH } from '../../server/shared/inventory-count-access.ts';
import type { InventoryResult, StockFilters, StockItem } from '../types/inventoryQuery';
import styles from './InventoryQuery.module.css';

const groups = { finished: '成品', semi: '半成品' };
const defaults: StockFilters = { search: '', group: 'all' };
const groupOptions = [
  { value: 'all', label: '全部' }, { value: 'finished', label: groups.finished }, { value: 'semi', label: groups.semi },
] as const;
const format = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 6 });
const options = (values: string[]) => [...new Set(values)].sort().map(value => ({ value, label: value }));

function CategoryFilter({ items, value, onChange }: {
  items: { value: string; label: string }[];
  value?: string;
  onChange: (category?: string) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(0);
  const selectedIndex = items.findIndex(item => item.value === value) + 1;

  useLayoutEffect(() => {
    const container = strip.current;
    const sizes = measure.current;
    if (!container || !sizes) return;
    const fit = () => {
      const gap = parseFloat(getComputedStyle(container).columnGap);
      const widths = Array.from(sizes.children, child => child.getBoundingClientRect().width);
      const more = widths.pop() ?? 0;
      const available = container.getBoundingClientRect().width;
      const prefix = [0];
      for (const width of widths) prefix.push(prefix[prefix.length - 1] + width + gap);
      let count = widths.length;
      if (prefix[count] - gap > available) {
        while (count && prefix[count] + more > available) count--;
        // 将隐藏的选中项放在最后一个可见位置，保留其他按钮的顺序。
        if (selectedIndex >= count && selectedIndex > 0) {
          while (count > 1 && prefix[count - 1] + widths[selectedIndex] + gap + more > available) count--;
        }
      }
      setLimit(count);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    observer.observe(sizes);
    return () => observer.disconnect();
  }, [items, selectedIndex]);

  const choices = [{ value: '', label: '全部分类' }, ...items];
  const visible = limit > 1 && selectedIndex >= limit
    ? [...choices.slice(0, limit - 1), choices[selectedIndex]]
    : choices.slice(0, limit);
  const dropdown = limit <= 1 || !items.length;
  return <div className={styles.categories} ref={strip}>
    <div className={styles.measure} ref={measure} aria-hidden="true">
      {choices.map(item => <span key={item.value} className={styles.chip}>{item.label}</span>)}
      <span className={styles.more} />
    </div>
    {!dropdown && visible.map(item =>
      <button type="button" key={item.value} className={styles.chip} aria-pressed={item.value === (value ?? '')}
        onClick={() => onChange(item.value || undefined)}>{item.label}</button>)}
    {(dropdown || limit < choices.length) && <Select<string | null> aria-label="搜索商品分类"
      className={dropdown ? styles.select : styles.more} placeholder="更多" popupMatchSelectWidth={220}
      showSearch={{ optionFilterProp: 'label' }} value={dropdown ? value ?? '' : null}
      options={dropdown ? choices : items} onChange={next => onChange(next || undefined)} />}
  </div>;
}

export function InventoryQueryPage() {
  const [data, setData] = useState<InventoryResult>();
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const mobile = useIsMobile();
  const [filters, setFilters] = useState(defaults);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [showSummary, setShowSummary] = useState(false);
  const { search, group, warehouse, category, balance } = filters;
  function update(next: Partial<StockFilters>) {
    setFilters(current => ({ ...current, ...next }));
    setPage(1);
  }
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

  const warehouses = useMemo(() => options((data?.rows ?? []).flatMap(item =>
    item.details.map(detail => detail.warehouse))), [data]);
  const categories = useMemo(() => {
    const entries = new Map<string, string>();
    for (const row of data?.rows ?? []) {
      if (group === 'all' || group === row.group) entries.set(categoryKey(row), row.category);
    }
    const names = new Set(entries.values());
    return Array.from(entries, ([value, name]) => ({
      value, label: names.size < entries.size ? (value.startsWith('finished:') ? '成品 · ' : '半成品 · ') + name : name,
    })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  }, [data, group]);
  const rows = useMemo(() => filterInventory(data?.rows ?? [], filters), [data, filters]);
  const count = useMemo(() => new Set(data?.rows.map(row => row.code)).size, [data]);
  const matched = useMemo(() => new Set(rows.map(row => row.code)).size, [rows]);
  const totals = useMemo(() => category || showSummary ? summarizeInventory(rows) : [], [category, showSummary, rows]);
  const selected = categories.find(item => item.value === category);
  function chooseGroup(next: StockFilters['group']) {
    update({ group: next, category: next === 'all' || category?.startsWith(next + ':') ? category : undefined });
  }
  const summaryHead = <div className={styles.summaryHead}><span>商品分类</span><span>料号数</span><span>实存数量</span></div>;

  return <main className={styles.page}>
    <header className={styles.header}>
      <Typography.Title level={4}>库存查询</Typography.Title>
      {data && <Typography.Text className={styles.timestamp} type="secondary">更新于 {new Date(data.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</Typography.Text>}
      <Button icon={<ReloadOutlined />} loading={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>刷新金蝶库存</Button>
    </header>
    {error && <Alert showIcon type={data ? 'warning' : 'error'} title={error} />}
    <Card size="small">
      <div className={styles.filterLine}>
        <div className={styles.groupFilter}>
          <strong>商品类型</strong>
          {mobile ? <Select aria-label="商品类型" className={styles.select} value={group} options={[...groupOptions]} onChange={chooseGroup} />
            : <Segmented<StockFilters['group']> aria-label="商品类型" className={styles.groups}
              options={[...groupOptions]} value={group} onChange={chooseGroup} />}
        </div>
        <div className={styles.categoryFilter}>
          <strong>商品分类</strong>
          {mobile ? <Select aria-label="商品分类" className={styles.select} showSearch={{ optionFilterProp: 'label' }}
            value={category ?? ''} options={[{ value: '', label: '全部分类' }, ...categories]}
            onChange={value => update({ category: value || undefined })} /> :
            <CategoryFilter items={categories} value={category} onChange={value => update({ category: value })} />}
        </div>
      </div>
      <div className={styles.filters}>
        <Input allowClear aria-label="搜索库存" prefix={<SearchOutlined />} placeholder="料号、商品名称或规格型号" value={search} onChange={event => update({ search: event.target.value })} />
        <Select aria-label="仓库" value={warehouse} allowClear showSearch placeholder="全部仓库" options={warehouses} onChange={value => update({ warehouse: value })} />
        <Select aria-label="库存状态" value={balance} allowClear placeholder="全部库存" options={[{ value: 'zero', label: '零库存' }, { value: 'stock', label: '非零库存' }]} onChange={value => update({ balance: value })} />
        <Button icon={<UndoOutlined />} onClick={() => { setFilters(defaults); setPage(1); }}>重置筛选</Button>
      </div>
    </Card>
    <Card size="small">
      <div className={styles.detailHeader}>
        <strong>库存明细</strong>
        {data && <>
          <Button type="link" aria-expanded={showSummary} onClick={() => setShowSummary(!showSummary)}>
            {showSummary ? '收起汇总' : '分类汇总'}{showSummary ? <UpOutlined /> : <DownOutlined />}
          </Button>
          <div className={styles.stats}>
            {selected ? <>
              <span>{group === 'all' ? selected.label : groups[group] + ' / ' + selected.label}</span>
              <span>{format(matched)} 个料号</span>
              {totals.length > 0 && <span>实存 <b>{totals.map(item => format(item.quantity) + ' ' + item.unit).join('、')}</b></span>}
            </> : <>
              <span>共 {format(count)} 个料号</span>
              <span>当前筛选 <b>{format(matched)}</b> 个料号</span>
            </>}
          </div>
        </>}
      </div>
      {data && showSummary && (totals.length ? <div className={styles.summary}>
        {summaryHead}{summaryHead}
        {totals.map(item => <button key={item.key} type="button" className={styles.summaryRow}
          onClick={() => { update({ category: item.category }); setShowSummary(false); }}>
          <span><small>{groups[item.group]}</small>{item.name}</span>
          <span>{format(item.count)}</span>
          <strong>{format(item.quantity)} <small>{item.unit}</small></strong>
        </button>)}
      </div> : <Typography.Text type="secondary">没有符合筛选条件的库存</Typography.Text>)}
      <Table<StockItem> rowKey="id" loading={loading} dataSource={rows} size="small" scroll={{ x: 820 }}
        pagination={{ current: Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize))), pageSize,
          showSizeChanger: true, pageSizeOptions: [20, 50, 100], simple: mobile,
          onChange: (next, size) => { setPage(size === pageSize ? next : 1); setPageSize(size); } }}
        columns={[{ title: '内部料号', dataIndex: 'code' }, { title: '商品名称', dataIndex: 'name' },
          { title: '规格型号', dataIndex: 'specification' }, { title: '分类', render: (_, item) => <><Tag>{groups[item.group]}</Tag>{item.category}</> },
          { title: '实存数量', dataIndex: 'quantity', align: 'right', render: format, sorter: (a,b) => a.quantity - b.quantity },
          { title: '单位', dataIndex: 'unit' }]}
        expandable={{ expandRowByClick: true, rowExpandable: row => row.details.length > 0, expandedRowRender: row =>
          <Table size="small" scroll={{ x: 460 }} rowKey="detailKey" dataSource={row.details.map((d,i) => ({ ...d, detailKey: i }))} pagination={{ pageSize: 10, hideOnSinglePage: true }}
            columns={[{ title: '仓库', dataIndex: 'warehouse' }, { title: '批次', dataIndex: 'batch' },
              { title: '库位', dataIndex: 'location' }, { title: '实存数量', dataIndex: 'quantity', align: 'right', render: format }]} /> }} />
    </Card>
  </main>;
}
