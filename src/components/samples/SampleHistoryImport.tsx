import { useState } from 'react';
import { Alert, Button, Checkbox, Descriptions, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { api } from '../../lib/api';
import type { SampleArchiveEntry } from '../../types/sampleArchives';
import type { HistoryPair, HistoryPreview, HistorySource } from '../../types/sampleHistory';

const base = '/api/samples/history';
const rowKey = (pair: HistoryPair) => pair.engineering.key + '|' + pair.sales.key;
const describe = (error: unknown) => error instanceof Error ? error.message : '历史导入失败';
type QuantityChoice = 'engineering' | 'sales';

function Source({ source }: { source: HistorySource }) {
  return <div>
    <Typography.Text strong>{source.sheet} · 第 {source.rowNumber} 行</Typography.Text>
    <div>{source.values['名称'] || source.values['客户信息']} · {source.values['型号'] || source.values['产品型号']} · {source.values['数量'] || '数量空白'}</div>
  </div>;
}

export function SampleHistoryImport({ archives, onClose }: { archives: SampleArchiveEntry[]; onClose: () => void }) {
  const [engineeringId, setEngineering] = useState<string>();
  const [salesId, setSales] = useState<string>();
  const [preview, setPreview] = useState<HistoryPreview>();
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [quantity, setQuantity] = useState<Record<string, QuantityChoice>>({});
  const [model, setModel] = useState<Record<string, QuantityChoice>>({});
  const [includeOthers, setInclude] = useState(false);
  const [includeStandalone, setIncludeStandalone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState<{ merged: number; standalone: number }>();
  const selected = preview?.pairs.filter(pair => selection.has(rowKey(pair))) ?? [];
  const selectedSources = new Set(selected.flatMap(pair => [pair.engineering.key, pair.sales.key]));
  const remaining = (preview?.engineeringRows ?? 0) + (preview?.salesRows ?? 0) - selected.length * 2;
  const willImport = selected.length + (includeOthers ? remaining : includeStandalone ? preview?.standaloneRows ?? 0 : 0);
  const optionList = (department: SampleArchiveEntry['department']) => archives.filter(file => file.department === department)
    .map(file => ({ value: file.id, label: file.fileName + ' · ' + file.uploadedAt.slice(0, 10) }));
  function reset() {
    setPreview(undefined); setSelection(new Set()); setQuantity({}); setModel({}); setInclude(false); setIncludeStandalone(false);
    setError(''); setFinished(undefined);
  }
  async function run(action: 'preview' | 'commit') {
    setBusy(true); setError('');
    try {
      if (action === 'preview') {
        reset();
        const { data } = await api.post<{ data: HistoryPreview }>(base + '/preview', { engineeringId, salesId });
        setPreview(data);
      } else {
        const { data } = await api.post<{ data: { merged: number; standalone: number } }>(base + '/commit', {
          engineeringId, salesId, includeOthers, includeStandalone, selected: selected.map(pair => ({
            engineering: pair.engineering.key, sales: pair.sales.key, quantitySource: quantity[rowKey(pair)], modelSource: model[rowKey(pair)],
          })),
        });
        setFinished(data); setPreview(undefined);
      }
    } catch (reason) { setError(describe(reason)); }
    finally { setBusy(false); }
  }
  return <Modal open width={1100} title="合并并导入历史样品" closable={!busy} onCancel={onClose}
    footer={<Space>
      <Button onClick={onClose} disabled={busy}>关闭</Button>
      {preview && <Button type="primary" loading={busy} disabled={!willImport}
        onClick={() => void run('commit')}>确认导入 {willImport} 条</Button>}
    </Space>}>
    <Space orientation="vertical" size="middle">
      <Space wrap>
        <Select aria-label="工程档案" popupMatchSelectWidth={false} placeholder="选择工程档案" options={optionList('engineering')}
          value={engineeringId} disabled={busy} onChange={value => { reset(); setEngineering(value); }} />
        <Select aria-label="业务档案" popupMatchSelectWidth={false} placeholder="选择业务档案" options={optionList('sales')}
          value={salesId} disabled={busy} onChange={value => { reset(); setSales(value); }} />
        <Button disabled={!engineeringId || !salesId} loading={busy} onClick={() => void run('preview')}>生成预览</Button>
      </Space>
      {error && <Alert type="error" showIcon title={error} />}
      {finished && <Alert type="success" showIcon title={'已合并 ' + finished.merged + ' 条，独立导入 ' + finished.standalone + ' 条'} />}
      {preview && <>
        <Descriptions size="small" column={3} items={[
          { key: 'e', label: '工程来源', children: preview.engineeringRows },
          { key: 's', label: '业务来源', children: preview.salesRows },
          { key: 'c', label: '候选组', children: preview.candidateGroups },
          { key: 'uses', label: '候选来源行', children: preview.candidateRows },
          { key: 'alone', label: '无匹配来源行', children: preview.standaloneRows },
          { key: 'old', label: '已导入来源行', children: preview.alreadyImported },
        ]} />
        <Space wrap>
          <Button disabled={busy || !preview.pairs.some(pair => pair.clear && (!selectedSources.has(pair.engineering.key) && !selectedSources.has(pair.sales.key)))}
            onClick={() => setSelection(new Set([...selection, ...preview.pairs.filter(pair => pair.clear &&
              !selectedSources.has(pair.engineering.key) && !selectedSources.has(pair.sales.key)).map(rowKey)]))}>批量选中明显候选</Button>
          <Checkbox checked={includeStandalone || includeOthers} disabled={busy || includeOthers}
            onChange={event => setIncludeStandalone(event.target.checked)}>
            导入 {preview.standaloneRows} 条无匹配记录
          </Checkbox>
          <Checkbox checked={includeOthers} disabled={busy} onChange={event => setInclude(event.target.checked)}>
            确认其余 {remaining} 个来源行各自独立导入（含未确认的重复候选）
          </Checkbox>
        </Space>
        <Table<HistoryPair> dataSource={preview.pairs} rowKey={rowKey} size="small" pagination={{ pageSize: 15 }}
          scroll={{ x: 820 }} rowSelection={{ selectedRowKeys: [...selection],
            getCheckboxProps: pair => ({ disabled: busy || (!selection.has(rowKey(pair)) &&
              (selectedSources.has(pair.engineering.key) || selectedSources.has(pair.sales.key))) }),
            onSelect: (pair, checked) => setSelection(previous => {
              const next = new Set(previous);
              if (checked) next.add(rowKey(pair)); else next.delete(rowKey(pair));
              return next;
            }), hideSelectAll: true }}
          expandable={{ expandedRowRender: pair => <Descriptions size="small" column={2}
            items={[pair.engineering, pair.sales].map(source => ({ key: source.key, label: source.sheet + ' 原文',
              children: <dl>{Object.entries(source.values).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl> }))} /> }}
          columns={[
            { title: '工程表', key: 'engineering', render: (_, pair) => <Source source={pair.engineering} /> },
            { title: '业务表', key: 'sales', render: (_, pair) => <Source source={pair.sales} /> },
            { title: '匹配依据', key: 'hints', render: (_, pair) => <Space wrap>{pair.signals.map(signal => <Tag key={signal}>{signal}</Tag>)}</Space> },
            { title: '保留型号', key: 'model', render: (_, pair) => pair.signals.includes('型号相近') ?
              <Select aria-label="选择型号来源" placeholder="确认实际型号" value={model[rowKey(pair)]} disabled={busy}
                onChange={value => setModel(prev => ({ ...prev, [rowKey(pair)]: value }))}
                options={[{ value: 'engineering', label: '工程 · ' + pair.engineering.values['型号'] },
                  { value: 'sales', label: '业务 · ' + pair.sales.values['产品型号'] }]} /> :
              pair.engineering.values['型号'] },
            { title: '保留数量', key: 'quantity', render: (_, pair) => {
              const a = pair.engineering.values['数量'], b = pair.sales.values['数量'];
              return a && b && a !== b ? <Select aria-label="选择数量来源" placeholder="处理数量冲突"
                value={quantity[rowKey(pair)]} disabled={busy}
                onChange={value => setQuantity(prev => ({ ...prev, [rowKey(pair)]: value }))}
                options={[{ value: 'engineering', label: '工程 · ' + a }, { value: 'sales', label: '业务 · ' + b }]} /> : a || b || '—';
            } },
          ]} />
      </>}
    </Space>
  </Modal>;
}
