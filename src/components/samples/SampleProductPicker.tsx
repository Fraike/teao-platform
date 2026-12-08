import { useEffect, useEffectEvent, useState } from 'react';
import { AutoComplete } from 'antd';
import { productModelSearchKey } from '../../lib/productSeries';
import { sampleModelMatchKey, type SampleModelOption } from '../../lib/samples';
import type { SampleItem, SampleProduct } from '../../types/samples';

interface Props {
  item: SampleItem; id?: string; onModel: (model: string) => void;
  onPick: (product?: SampleProduct, automatic?: boolean) => void;
  autoMatch: boolean;
  catalog?: SampleModelOption[];
  catalogError: boolean;
}

const prefix = 'catalog:';

export function SampleProductPicker({ item, id, onModel, onPick, autoMatch, catalog, catalogError }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const fillExact = useEffectEvent((model: string) => {
    const key = sampleModelMatchKey(model);
    const exact = catalog?.filter(option => sampleModelMatchKey(option.model) === key);
    if (exact?.length === 1 && exact[0].products.length === 1) onPick(exact[0].products[0], true);
  });
  useEffect(() => {
    if (catalog && autoMatch && item.model && !item.productId) fillExact(item.model);
  }, [catalog, autoMatch, item.model, item.productId]);

  const query = productModelSearchKey(search);
  const options = (catalog ?? []).filter(option => !query || productModelSearchKey(option.model).includes(query))
    .map(option => ({ value: prefix + option.model, label: option.model, disabled: false }));
  if (!options.length) options.push({ value: '', disabled: true,
    label: catalogError ? '成品型号清单加载失败' : catalog ? '暂无匹配成品型号' : '正在加载成品型号清单…' });

  return <AutoComplete id={id} aria-label={'需求型号 ' + (item.model || '')} value={item.model} open={open}
    placeholder="选择或搜索成品型号" options={options} showSearch={{ filterOption: false }}
    onFocus={() => setOpen(true)} onOpenChange={visible => { setOpen(visible); if (!visible) setSearch(''); }}
    onChange={value => {
      if (value.startsWith(prefix) && options.some(option => option.value === value)) return;
      onModel(value);
      setSearch(value);
      setOpen(true);
    }}
    onSelect={value => {
      const selected = catalog?.find(option => prefix + option.model === value);
      if (selected) {
        onModel(selected.model);
        onPick(selected.products.length === 1 ? selected.products[0] : undefined);
      }
      setOpen(false);
      setSearch('');
    }} />;
}
