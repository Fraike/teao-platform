import { useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Popover, Select } from 'antd';
import { assessmentSubmission, changeAction, changeApi, errorText, initialAssessment } from '../../lib/engineeringChange';
import { scrapRequestDecision } from '../../../server/shared/engineering-change-content.ts';
import type { ChangeAssessmentValues, ChangeScrapDepartmentOption, EngineeringChange } from '../../types/engineeringChange';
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
  const scrapDepartment = Form.useWatch('scrapDepartment', form);
  const { hasRemaining, existing } = scrapRequestDecision(change, noImpact ? [] : (lines ?? []).filter(Boolean).map(row => ({
    ...row, warehouse: row.warehouse?.trim() || row.warehouseScope || '', batch: row.batch?.trim() || '',
    scrap: row.needsScrap ? row.scrap : '0',
  })), scrapDepartment);
  const [options, setOptions] = useState<ChangeScrapDepartmentOption[]>();
  const [optionsError, setOptionsError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!hasRemaining || options) return;
    const controller = new AbortController();
    void changeApi.scrapDepartments(change.id, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      setOptions(data);
      setOptionsError('');
    }).catch(reason => {
      if (!controller.signal.aborted) setOptionsError(errorText(reason));
    });
    return () => controller.abort();
  }, [change.id, options, hasRemaining, retry]);

  const noAvailableDepartment = options && !options.some(row => !row.unavailableReason);
  const retryOptions = () => { setOptions(undefined); setOptionsError(''); setRetry(value => value + 1); };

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
      {hasRemaining && <>
        <Form.Item name="scrapDepartment" label="报废开单部门"
          extra={existing ? '本轮沿用上一轮报废申请单。' : '涉及多个部门时，选择一个实际涉及的主责部门统一开单。'}
          rules={[{ required: true, message: '请选择报废开单部门' }, { validator: async (_, value) => {
            const selected = options?.find(row => row.name === value);
            if (value && (!selected || selected.unavailableReason)) throw new Error(selected?.unavailableReason
              ? `${selected.unavailableReason}，请联系管理员处理` : '开单部门已调整，请重新选择');
          } }]}>
          <Select showSearch={{ optionFilterProp: 'label' }} loading={!options && !optionsError} placeholder="选择不良品所在部门"
            options={options?.map(row => ({
              value: row.name, label: [row.name, row.supervisorName, row.unavailableReason].filter(Boolean).join(' · '),
              disabled: Boolean(row.unavailableReason),
            }))} />
        </Form.Item>
        {noAvailableDepartment && <Alert type="warning" title="暂无可分派的开单部门，请联系管理员检查部门主管和工程变更权限。"
          action={<Button size="small" onClick={retryOptions}>刷新部门</Button>} />}
        {optionsError && <Alert type="error" title={optionsError}
          action={<Button size="small" onClick={retryOptions}>重试</Button>} />}
      </>}
      {changed && <Alert className={styles.formError} type="warning" showIcon
        title="单据已更新，请核对最新申请及已填写的评估"
        action={<Button size="small" onClick={() => setReviewedVersion(change.version)}>已核对</Button>} />}
      {error && <Alert className={styles.formError} type="error" showIcon title={error}
        action={hasRemaining && <Button size="small" onClick={retryOptions}>刷新部门</Button>} />}
      <div className={styles.formActions}>
        <Button type="primary" htmlType="submit" loading={busy} disabled={changed || (hasRemaining && (!options || noAvailableDepartment))}>
          {hasRemaining && !existing ? '提交报废开单' : changeAction.assess}
        </Button>
        {onReturn && <Button onClick={onReturn}>{changeAction.return}</Button>}
      </div>
    </Form>
  </Card>;
}
