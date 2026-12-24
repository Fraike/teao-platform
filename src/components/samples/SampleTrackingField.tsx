import { useRef, useState } from 'react';
import { Alert, Button, Checkbox, Form, Input } from 'antd';
import { ScanOutlined } from '@ant-design/icons';
import { normalizeSampleTrackingNo, SAMPLE_TRACKING_PATTERN } from '../../../server/shared/sample-access.ts';
import { compareRecipient, parseWaybill } from '../../lib/sampleWaybill';
import { SampleImagePreview } from './SampleImagePreview';
import { screenshotShortcut } from '../../lib/sampleImageSupport';
import { WaybillExample } from './WaybillExample';
import { useSampleImage } from './useSampleImage';
import styles from './Samples.module.css';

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
    <Form.Item name="trackingNo" label={<>顺丰单号{!browserHint && <WaybillExample />}</>} required={required}
      extra={browserHint || screenshotShortcut() + '，请核对识别结果。'} validateTrigger="onBlur" rules={[{
      validator: async (_, value?: string) => {
        if (pending) throw new Error('请等待识别完成，或移除图片后手动输入');
        if (mismatch && confirmation !== key) throw new Error('请先确认收件人差异');
        if ((mode === 'registration' && !value?.trim()) || (!required && value === original)) return;
        if (!SAMPLE_TRACKING_PATTERN.test(normalizeSampleTrackingNo(value ?? ''))) {
          throw new Error('顺丰单号须为 SF 加 13 位数字，或 12 位纯数字');
        }
      },
    }]}>
      <Input onFocus={warm} maxLength={160} autoFocus={required} placeholder={browserHint ? '输入顺丰单号' : '输入单号或粘贴截图'}
        onChange={() => { if (pending) reset(); setConfirmation(''); }}
        onPaste={event => {
          const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith('image/'));
          if (file) { event.preventDefault(); if (!browserHint) scan(file); }
        }}
        suffix={!browserHint && <Button type="link" size="small" onPointerEnter={warm} onFocus={warm} icon={<ScanOutlined />} onClick={() => input.current?.click()}>
          {image?.url ? '换图' : '上传识别'}</Button>} />
    </Form.Item>
    {!browserHint && <input className={styles.pasteFile} type="file" hidden accept="image/png,image/jpeg,image/webp"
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
