import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Popover, Select } from 'antd';
import { assessmentSubmission, changeAction, changeApi, errorText, initialAssessment } from '../../lib/engineeringChange';
import { scrapRequestDecision } from '../../../server/shared/engineering-change-content.ts';
import type { ChangeAssessmentValues, ChangeQualityOptions, EngineeringChange } from '../../types/engineeringChange';
import { ChangeAssessmentForm } from './ChangeAssessmentForm';
import styles from './EngineeringChange.module.css';

interface Props {
  change: EngineeringChange;
  busy: boolean;
  error: string;
  onSubmit: (values: object, version: number) => void;
  onReturn?: () => void;
}

export function ChangeAssessmentPanel({ change, busy, error, onSubmit, onReturn }: Props) {
  const [form] = Form.useForm<ChangeAssessmentValues>();
  const [reviewedVersion, setReviewedVersion] = useState(change.version);
  const changed = reviewedVersion !== change.version;
  const noImpact = Form.useWatch('noImpact', form);
  const lines = Form.useWatch('lines', { form, preserve: true });
  const { requiresQuality } = scrapRequestDecision(change, noImpact ? [] : (lines ?? []).filter(Boolean).map(row => ({
    ...row, warehouse: row.warehouse?.trim() || row.warehouseScope || '', batch: row.batch?.trim() || '',
    scrap: row.needsScrap ? row.scrap : '0',
  })));
  const [options, setOptions] = useState<ChangeQualityOptions>();
  const [optionsError, setOptionsError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!requiresQuality || options) return;
    const controller = new AbortController();
    void changeApi.qualityOptions(change.id, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      setOptions(data);
      setOptionsError('');
      if (data.defaultUserId && !form.getFieldValue('qualityUserId')) form.setFieldValue('qualityUserId', data.defaultUserId);
    }).catch(reason => {
      if (!controller.signal.aborted) setOptionsError(errorText(reason));
    });
    return () => controller.abort();
  }, [change.id, form, options, requiresQuality, retry]);

  const help = <ul className={styles.assessmentHelp}>
    <li>已入库半成品包含在仓库实存中，请勿重复累计。</li>
    <li>金蝶库存是仓库汇总量，有批次时填写该批实际核对数。</li>
    <li>差异重审时，拟报废量为累计批准量，包含已执行数量。</li>
  </ul>;
  return <Card size="small" title="PMC 评估" extra={<Popover content={help} trigger="click">
    <Button size="small" type="link">填写说明</Button>
  </Popover>}>
    <Form<ChangeAssessmentValues> form={form} layout="vertical" initialValues={initialAssessment(change)} disabled={busy}
      scrollToFirstError={{ focus: true }}
      onFinish={() => { if (!busy && !changed) onSubmit(assessmentSubmission(form.getFieldsValue(true)), reviewedVersion); }}>
      <ChangeAssessmentForm change={change} form={form} />
      {requiresQuality && <>
        <Form.Item name="qualityUserId" label="报废申请单处理人" rules={[{ required: true, message: '请选择报废申请单处理人' }]}>
          <Select showSearch={{ optionFilterProp: 'label' }} loading={!options && !optionsError} placeholder="选择开具报废申请单的人员"
            options={options?.people.map(row => ({ value: row.id, label: row.name }))} />
        </Form.Item>
        {optionsError && <Alert type="error" title={optionsError}
          action={<Button size="small" onClick={() => { setOptionsError(''); setRetry(value => value + 1); }}>重试</Button>} />}
      </>}
      {changed && <Alert className={styles.formError} type="warning" showIcon
        title="单据已更新，请核对最新申请及已填写的评估"
        action={<Button size="small" onClick={() => setReviewedVersion(change.version)}>已核对</Button>} />}
      {error && <Alert className={styles.formError} type="error" showIcon title={error} />}
      <div className={styles.formActions}>
        <Button type="primary" htmlType="submit" loading={busy} disabled={changed || (requiresQuality && !options)}>
          {requiresQuality ? '提交品质开单' : changeAction.assess}
        </Button>
        {onReturn && <Button onClick={onReturn}>{changeAction.return}</Button>}
      </div>
    </Form>
  </Card>;
}
