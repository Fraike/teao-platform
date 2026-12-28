import { useRef, useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, Select, Space } from 'antd';
import { ScanOutlined } from '@ant-design/icons';
import { DEFAULT_SAMPLE_CARRIER, SAMPLE_CARRIERS, normalizeSampleTrackingNo, SAMPLE_TRACKING_PATTERN } from '../../../server/shared/sample-access.ts';
import { compareRecipient, parseWaybill } from '../../lib/sampleWaybill';
import { SampleImagePreview } from './SampleImagePreview';
import { screenshotShortcut } from '../../lib/sampleImageSupport';
import { WaybillExample } from './WaybillExample';
import { useSampleImage } from './useSampleImage';
import styles from './Samples.module.css';

const carriers = SAMPLE_CARRIERS.map(value => ({ value, label: value }));
const carrierOptions = [
  { label: '常用', options: carriers.slice(0, 2) },
  { label: '其他快递', options: [...carriers.slice(2), { value: '其他', label: '其他' }] },
];

interface Props {
  mode?: 'ship' | 'registration' | 'edit';
  original?: string;
  recipient?: string;
}

export function SampleTrackingField({ mode = 'edit', original, recipient }: Props) {
  const required = mode === 'ship';
  const form = Form.useFormInstance();
  const input = useRef<HTMLInputElement>(null);
  const name = Form.useWatch(['recipient', 'name'], form) as string | undefined;
  const tracking = Form.useWatch('trackingNo', form) as string | undefined;
  const carrier = Form.useWatch('carrier', form) ?? form.getFieldValue('carrier');
  const custom = carrier === '其他';
  const sf = carrier === DEFAULT_SAMPLE_CARRIER;
  const expected = recipient ?? name;
  const { image, read, clear, browserHint, warm } = useSampleImage(true);
  const [result, setResult] = useState<ReturnType<typeof parseWaybill>>();
  const [confirmation, setConfirmation] = useState('');
  const comparison = compareRecipient(expected, result?.name);
  const key = JSON.stringify([expected, tracking, result?.name]);
  const mismatch = comparison === 'mismatch';
  const pending = image?.progress !== undefined;

  function reset() {
    clear();
    setConfirmation('');
    setResult(undefined);
    form.setFields([{ name: 'trackingNo', errors: [] }]);
  }

  function remove() {
    if (result?.number && form.getFieldValue('trackingNo') === result.number) form.setFieldValue('trackingNo', original);
    reset();
  }

  function scan(file: File) {
    remove();
    void read(file, text => {
      const next = parseWaybill(text);
      setResult(next);
      if (next.number) form.setFieldValue('trackingNo', next.number);
    });
  }

  return <>
    <Form.Item label={<>快递单号{sf && !browserHint && <WaybillExample />}</>} htmlFor="trackingNo" required={required}
      extra={sf && (browserHint || screenshotShortcut() + '，请核对识别结果。')}>
      <Space.Compact block className={styles.trackingGroup}>
        {custom && <Form.Item name="customCarrier" noStyle preserve={false}
          rules={[{ required: true, whitespace: true, message: '请填写快递公司名称' }]}>
          <Input className={styles.customCarrier} maxLength={60} aria-label="快递公司名称" placeholder="公司名称" autoFocus />
        </Form.Item>}
        <Form.Item name="carrier" noStyle rules={[{ required: true, message: '请选择快递公司' }]}>
          <Select className={custom ? styles.carrierArrow : styles.carrierSelect} aria-label="快递公司"
            virtual={false} popupMatchSelectWidth={156} options={carrierOptions} onChange={reset}
            labelRender={({ value }) => custom ? <span /> : String(value).replace(/速运$|快递$|速递$/, '')} />
        </Form.Item>
        <Form.Item name="trackingNo" noStyle validateTrigger="onBlur" rules={[{
          validator: async (_, value?: string) => {
            if (!sf) {
              if (mode !== 'registration' && !value?.trim()) throw new Error('请填写快递单号');
              return;
            }
            if (pending) throw new Error('请等待识别完成，或移除图片后手动输入');
            if (mismatch && confirmation !== key) throw new Error('请先确认收件人差异');
            if ((mode === 'registration' && !value?.trim()) || (!required && value === original && !form.isFieldTouched('carrier'))) return;
            if (!SAMPLE_TRACKING_PATTERN.test(normalizeSampleTrackingNo(value ?? ''))) {
              throw new Error('顺丰单号须为 SF 加 13 位数字，或 12 位纯数字');
            }
          },
        }]}>
          <Input aria-label="快递单号" onFocus={sf ? warm : undefined} maxLength={160} autoFocus={required && !custom}
            placeholder={!sf ? '输入快递单号' : browserHint ? '输入顺丰单号' : '输入单号或粘贴截图'}
            onChange={() => { if (pending) reset(); setConfirmation(''); }}
            onPaste={event => {
              if (!sf) return;
              const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith('image/'));
              if (file) { event.preventDefault(); if (!browserHint) scan(file); }
            }}
            suffix={sf && !browserHint && <Button type="link" size="small" aria-label={image?.url ? '更换截图' : '上传识别'} title="顺丰截图识别"
              onPointerEnter={warm} onFocus={warm} icon={<ScanOutlined />} onClick={() => input.current?.click()} />} />
        </Form.Item>
      </Space.Compact>
    </Form.Item>
    {sf && !browserHint && <input className={styles.pasteFile} type="file" hidden accept="image/png,image/jpeg,image/webp"
      ref={input} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) scan(file);
      }} />}
    <SampleImagePreview image={image} remove={remove}>
      {result && <>
        {!result.number && <Alert type="warning" showIcon title={result.multiple ? '发现多个单号，请手动核对并输入' : '未读到有效顺丰单号，请手动输入'} />}
        <Alert type={mismatch ? 'error' : comparison === 'match' ? 'success' : 'warning'} showIcon
          title={mismatch ? '收件人不一致' : comparison === 'match' ? '收件人一致' : '无法核实收件人，请对照原图'}
          description={<>
            <div>截图收件人 {result.name || '未识别'}</div>
            <div>寄样收件人 {expected || '未填写'}</div>
            {mismatch && <Checkbox checked={confirmation === key} onChange={event => {
              setConfirmation(event.target.checked ? key : '');
              form.setFields([{ name: 'trackingNo', errors: [] }]);
            }}>已核对差异，确认继续保存</Checkbox>}
          </>} />
      </>}
    </SampleImagePreview>
  </>;
}
