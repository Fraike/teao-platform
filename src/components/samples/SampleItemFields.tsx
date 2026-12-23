import { isRandomTorque, randomTorque, validMeasurement } from '../../../server/shared/sample-torque.ts';
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Checkbox, Form, Input, InputNumber, Select, Space, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import type { SampleItem, SampleProduct } from '../../types/samples';
import { sampleModelMatchKey, sampleModelOptions, samplesApi, type SampleModelOption } from '../../lib/samples';
import { SampleProductPicker } from './SampleProductPicker';
import { sampleCategories } from '../../../server/shared/standard-categories.ts';
import styles from './Samples.module.css';

interface Props { requireQuantity?: boolean; registration?: boolean; mode: 'request' | 'technical' | 'production' }

const technicalFields = [['actualModel', '制作型号'], ['partNo', '料号']] as const;
const productionFields = [
  ['actualTorque', '实际扭矩'], ['oilType', '油型'], ['oilAmount', '油量'], ['material', '物料信息'],
  ['weldDelay', '焊接延迟'], ['weldTime', '焊接时间'], ['pressure', '超声气压'], ['weldHeight', '焊接高度'],
] as const;

const modelKey = (model?: string) => model?.normalize('NFKC').trim().toUpperCase() ?? '';

function SampleProductField({ index, id, onChange, catalog, catalogError, technical, production }: {
  index: number; id?: string; onChange?: (model: string) => void; catalog?: SampleModelOption[]; catalogError: boolean; technical: boolean; production: boolean;
}) {
  const form = Form.useFormInstance();
  const watched = Form.useWatch('items', form) as SampleItem[] | undefined;
  const list = watched ?? form.getFieldValue('items') as SampleItem[] | undefined;
  const item = list?.[index];
  const key = modelKey(item?.model);
  function setModel(model: string) {
    onChange?.(model);
    if (model.trim() === item?.model?.trim()) return;
    if (production) {
      form.setFieldValue(['items', index, 'categoryKey'], undefined);
      form.setFieldValue(['items', index, 'parameters'], {});
      for (const [field] of productionFields) form.setFieldValue(['items', index, field], '');
    }
    for (const field of ['productId', 'productName', 'productNumber']) form.setFieldValue(['items', index, field], undefined);
  }
  const firstUnmatched = !list?.slice(0, index).some(row => !row?.productId && modelKey(row?.model) === key);
  const candidates = technical && item?.model
    ? catalog?.find(option => sampleModelMatchKey(option.model) === sampleModelMatchKey(item.model))?.products ?? [] : [];
  function pick(product?: SampleProduct, automatic?: boolean) {
    if (production) return;
    const rows: SampleItem[] = form.getFieldValue('items') ?? [];
    if (automatic && (rows[index]?.productId || modelKey(rows[index]?.model) !== key)) return;
    for (const [rowIndex, row] of rows.entries()) {
      if (rowIndex === index || (automatic && key && !row?.productId && modelKey(row?.model) === key)) {
        form.setFieldValue(['items', rowIndex, 'productId'], product?.id);
        form.setFieldValue(['items', rowIndex, 'productName'], product?.name);
        form.setFieldValue(['items', rowIndex, 'productNumber'], product?.number);
      }
    }
  }
  return <><SampleProductPicker id={id} item={item ?? { model: '' }} onModel={setModel} onPick={pick} autoMatch={!production && firstUnmatched}
    catalog={catalog} catalogError={catalogError} />
    {candidates.length > 1 ? <Select id={id + "_variant"} aria-label="确认制作商品" placeholder="确认制作商品" value={item?.productId}
      options={candidates.map(product => ({ value: product.id, label: product.number + ' · ' + product.name }))}
      onChange={productId => pick(candidates.find(product => product.id === productId))} /> :
      technical && item?.productName && <Typography.Text type="secondary">{item.productName} · {item.productNumber}</Typography.Text>}</>;
}

function TorqueInput({ actual = false, id, value = '', onChange }: {
  actual?: boolean; id?: string; value?: string; onChange?: (value: string) => void;
}) {
  const [override, setOverride] = useState('gf·cm');
  const match = /\s+(kgf·cm|gf·cm)$/i.exec(value);
  const unit = match?.[1].toLowerCase() ?? override;
  const magnitude = match ? value.slice(0, match.index) : value;
  const label = actual ? '实际扭矩' : '需求扭矩';
  const random = !actual && isRandomTorque(value);
  const editor = <Space.Compact block>
    <Input id={id} aria-label={label + '数值'} value={magnitude} maxLength={70}
      onChange={event => onChange?.(event.target.value ? event.target.value + ' ' + unit : '')} />
    <Select aria-label={label + '单位'} value={unit} options={[{ value: 'gf·cm' }, { value: 'kgf·cm' }]}
      onChange={next => { setOverride(next); if (magnitude) onChange?.(magnitude + ' ' + next); }} />
  </Space.Compact>;
  if (actual) return editor;
  return <>
    {!random && editor}
    <Checkbox checked={random} onChange={event => onChange?.(event.target.checked ? randomTorque : '')}>随机扭矩</Checkbox>
  </>;
}

function CategoryFields({ index, catalog }: { index: number; catalog?: SampleModelOption[] }) {
  const form = Form.useFormInstance();
  const key = Form.useWatch(['items', index, 'categoryKey'], form);
  const model = Form.useWatch(['items', index, 'model'], form);
  const category = sampleCategories.find(c => c.key === key);
  useEffect(() => {
    const path = ['items', index, 'categoryKey'];
    if (form.getFieldValue(path) || !catalog) return;
    if (!model) return;
    const candidates = catalog.filter(c => sampleModelMatchKey(c.model) === sampleModelMatchKey(model))
      .flatMap(c => c.products.flatMap(p => p.categoryKeys ?? []));
    const matches = sampleCategories.filter(c => candidates.includes(c.key));
    if (matches.length === 1) form.setFieldValue(path, matches[0].key);
  }, [catalog, index, form, model]);
  return <>
    <Form.Item name={[index, 'categoryKey']} label="产品分类" rules={[{ required: true, message: '请选择产品分类' }]}>
      <Select options={sampleCategories.map(c => ({ value: c.key, label: c.name }))} />
    </Form.Item>
    <ActualTorqueField index={index} />
    <Form.Item name={[index, 'oilType']} label={key === 'sanitary_damper' ? '使用油号' : '油型'}><Input maxLength={100} /></Form.Item>
    {category?.fields.map(f => <Form.Item key={f.key} name={[index, 'parameters', f.key]} label={f.label}>
      <Input maxLength={500} />
    </Form.Item>)}
  </>;
}

function ActualTorqueField({ index }: { index: number }) {
  const form = Form.useFormInstance();
  const random = isRandomTorque(Form.useWatch(['items', index, 'requestedTorque'], form));
  return <Form.Item name={[index, 'actualTorque']} label="实际扭矩" required={random}
    rules={random ? [{ validator: (_, value) => validMeasurement(value) ? Promise.resolve() : Promise.reject(new Error('请输入实测数值并选择单位')) }] : undefined}>
    {random ? <TorqueInput actual /> : <Input placeholder="选填，如 650 gf·cm" maxLength={80} />}
  </Form.Item>;
}

export function SampleItemFields({ mode, registration, requireQuantity }: Props) {
  const production = mode === 'production';
  const addedIndex = useRef<number | null>(null);
  const [catalog, setCatalog] = useState<SampleModelOption[]>();
  const [catalogError, setCatalogError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void samplesApi.catalog(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setCatalog(sampleModelOptions(data));
    }).catch(() => { if (!controller.signal.aborted) setCatalogError(true); });
    return () => controller.abort();
  }, [production]);
  const displayedMeasurements = production ? productionFields.filter(([field]) => !['material','actualTorque','oilType'].includes(field)) : productionFields;
  return <Form.List name="items" rules={[{ validator: (_, rows: unknown[]) =>
    rows?.length && rows.length <= 40 ? Promise.resolve() : Promise.reject(new Error('请填写 1–40 行样品明细')) }]}>
    {(fields, { add, remove }, { errors }) => <>
      {fields.map(({ key, name }) => <div key={key} className={mode === 'request' ? styles.requestItem : styles.item}
        ref={node => {
          if (!node || addedIndex.current !== name) return;
          addedIndex.current = null;
          node.scrollIntoView?.({ block: 'center' });
        }}>
        {mode === 'request' && <div className={styles.sampleHeading}>
          <strong>样品 {name + 1}</strong>
          {fields.length > 1 && <Button type="link" size="small" danger aria-label={'移除第' + (name + 1) + '项明细'}
            onClick={() => remove(name)}>移除</Button>}
        </div>}
        <div className={mode === 'request' ? styles.requestItemRow : styles.itemRow}>
          <Form.Item name={[name, 'model']} label="需求型号" rules={[{ required: true, whitespace: true }]}>
            <SampleProductField production={production} index={name} catalog={catalog} catalogError={catalogError} technical={mode === 'technical'} />
          </Form.Item>
          <Form.Item name={[name, 'requestedTorque']} label="需求扭矩">
            <TorqueInput />
          </Form.Item>
          <Form.Item name={[name, 'quantity']} label="数量"
            rules={production || requireQuantity ? [{ required: true, message: '请填写数量' }] : undefined}>
            <InputNumber min={1} precision={0} />
          </Form.Item>
          {mode === 'technical' && fields.length > 1 && <Button type="link" danger aria-label={'移除第' + (name + 1) + '项明细'}
            onClick={() => remove(name)}>移除</Button>}
        </div>
        {!production && <>
          <Form.Item name={[name, 'sourceLine']} hidden><Input /></Form.Item>
          <Form.Item name={[name, 'productId']} hidden><Input /></Form.Item>
          <Form.Item name={[name, 'productName']} hidden><Input /></Form.Item>
          <Form.Item name={[name, 'productNumber']} hidden><Input /></Form.Item>
          <Form.Item name={[name, 'torqueSource']} hidden><Input /></Form.Item>
        </>}
        <div className={registration ? styles.grid : undefined}>
          <Form.Item name={[name, 'spec']} label="规格补充"><Input maxLength={500} placeholder="选填" /></Form.Item>
          {registration && <ActualTorqueField index={name} />}
        </div>
        {mode !== 'request' && <Card size="small" title="制作参数">
          <div className={styles.grid}>
            {!production && <>
              {technicalFields.map(([field, label]) => <Form.Item key={field} name={[name, field]} label={label}>
                <Input maxLength={100} />
              </Form.Item>)}
            </>}
            {production && <CategoryFields index={name} catalog={catalog} />}
            {displayedMeasurements.map(([field, label]) => <Form.Item key={field} name={[name, field]} label={label}>
              <Input maxLength={field === 'material' ? 500 : 80} />
            </Form.Item>)}
          </div>
        </Card>}
      </div>)}
      <Form.ErrorList errors={errors} />
      {mode === 'request' && <div className={styles.sampleItemActions}>
        <span>{fields.length >= 40 ? '每张单最多可添加 40 款样品。' : '还有其他型号或扭矩？点击「新增样品」，在同一张单里继续添加。'}</span>
        <Button type="primary" icon={<PlusOutlined />} disabled={fields.length >= 40}
          onClick={() => { addedIndex.current = fields.length; add({}); }}>新增样品</Button>
      </div>}
      {mode === 'technical' && <Button onClick={() => add({})} disabled={fields.length >= 40}>新增样品</Button>}
    </>}
  </Form.List>;
}
