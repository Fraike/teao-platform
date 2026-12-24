import { useEffect, useState } from 'react';
import { Alert, Button, Input, Modal, Select, Tag } from 'antd';
import { changeApi, errorText } from '../../lib/engineeringChange';
import type { ChangeMaterial } from '../../types/engineeringChange';
import styles from './EngineeringChange.module.css';

interface Props {
  id?: string;
  label?: string;
  value?: ChangeMaterial[];
  onChange?: (value: ChangeMaterial[]) => void;
  assessmentId?: string;
  bulk?: boolean;
}

export function ChangeMaterialSelect({ value = [], onChange, assessmentId, id, bulk, label = '关联物料' }: Props) {
  const [batch, setBatch] = useState<string>();
  const [matching, setMatching] = useState(false);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ChangeMaterial[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      setLoading(true);
      void changeApi.materials(query.trim(), controller.signal, assessmentId).then(({ data }) => {
        if (!controller.signal.aborted) setResults(data);
      }).catch(reason => {
        if (!controller.signal.aborted) setError(errorText(reason));
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }, 250);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [query, assessmentId]);
  const keyOf = (code: string) => code.normalize('NFKC').trim().toUpperCase();
  function select(rows: ChangeMaterial[], issues: string[] = []) {
    const unique = new Map<string, ChangeMaterial>();
    for (const row of rows) {
      const key = keyOf(row.code);
      if (unique.has(key)) issues.push(row.code + ' 重复');
      else unique.set(key, row);
    }
    if (unique.size > 100) return setNotice('物料最多 100 项，请减少后再添加');
    setNotice(issues.join('、'));
    onChange?.([...unique.values()]);
  }
  async function addCodes() {
    const codes = (batch ?? '').split(/[\s,，;；、]+/).filter(Boolean).map(keyOf);
    if (!codes.length || codes.length > 100) return;
    setMatching(true);
    try {
      const { data } = await changeApi.materialCodes([...new Set(codes)], assessmentId);
      const issues: string[] = [];
      const matches = codes.flatMap(code => {
        const rows = data.filter(row => keyOf(row.code) === code);
        if (rows.length === 1) return rows;
        issues.push(code + (rows.length ? ' 多个匹配' : ' 未匹配'));
        return [];
      });
      select([...value, ...matches], issues);
      setBatch(undefined);
    } catch (reason) { setError(errorText(reason)); setBatch(undefined); }
    finally { setMatching(false); }
  }
  const options = new Map([...value, ...results].map(item => [item.id, item]));
  return <>
    {error && <Alert type="warning" showIcon title={error} />}
    {notice && <Alert type="warning" showIcon title={notice} closable={{ onClose: () => setNotice('') }} />}
    <div className={styles.materialTools}>
    <Select id={id} maxTagCount={bulk ? 0 : undefined} maxTagPlaceholder={rows => '已选 ' + rows.length + ' 项'} aria-label={label} className={styles.materialPicker} mode="multiple" virtual={false} showSearch={{ filterOption: false, onSearch: term => {
      setResults([]); setLoading(false); setError(''); setQuery(term);
    } }} placeholder="搜索产品名称或内部料号" loading={loading}
      notFoundContent={loading ? '搜索中…' : query.trim() ? '未找到匹配的物料' : '可搜索成品和半成品'}
      optionRender={option => <span className={styles.materialResult}>{option.label}</span>}
      value={value.map(row => row.id)} options={[...options.values()].map(row => ({
        value: row.id,
        label: <span className={styles.materialOption}>
          <strong>{row.code}</strong><span className={styles.materialName}>{row.name}</span>
          <MaterialWarning name={row.name} />
          {row.defaultWarehouse && <Tag className={styles.materialWarehouse}
            color={row.defaultWarehouse === '成品仓' ? 'blue' : 'purple'}>{row.defaultWarehouse}</Tag>}
        </span>,
      }))} onChange={ids => select(ids.flatMap(id => options.get(id) ?? []))} />
    {bulk && <Button onClick={() => setBatch('')}>批量粘贴料号</Button>}
    </div>
    {bulk && value.length > 0 && <div className={styles.materialRows}>
      {value.map(row => <div key={row.id}>
        <strong>{row.code}</strong><span>{row.name} <MaterialWarning name={row.name} /></span>
        <small>{row.unit}</small><Button size="small" type="link" onClick={() => select(value.filter(m => m.id !== row.id))}>移除</Button>
      </div>)}
    </div>}
    {batch !== undefined && <Modal open title="批量添加工程物料" okText="匹配并添加" cancelText="取消"
      onCancel={() => setBatch(undefined)} onOk={addCodes} confirmLoading={matching} closable={!matching}
      mask={{ closable: !matching }} cancelButtonProps={{ disabled: matching }}
      okButtonProps={{ disabled: !batch.trim() || batch.trim().split(/[\s,，;；、]+/).length > 100 }}>
      <p>每批最多 100 个料号，换行、空格或逗号分隔。仅添加唯一匹配项。</p>
      <Input.TextArea autoFocus rows={6} value={batch} onChange={event => setBatch(event.target.value)} placeholder="B0008，B0029，B0031" />
    </Modal>}
  </>;
}

function MaterialWarning({ name }: { name: string }) {
  const warning = name.match(/禁用|停用/)?.[0] ?? (name.includes('旧模') ? '旧模' : '');
  return warning ? <Tag color={warning === '旧模' ? 'orange' : 'red'}>{warning} · 请核实</Tag> : null;
}
