import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Alert, Button, Card, DatePicker, Form, Input, Select, Space, Tag, Typography, Upload } from 'antd';
import type { UploadFile } from 'antd';
import { ArrowLeftOutlined, ArrowRightOutlined, CloseOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';
import { changeApi, encodeChangeAttachment, errorText } from '../../lib/engineeringChange';
import { changeTypes, effectiveModes, draftCcUserIds } from '../../../server/shared/engineering-change-content.ts';
import type { ChangeDraft, ChangeDraftOptions, ChangeDraftTransfer, ChangeDetail } from '../../types/engineeringChange';
import { ChangeAttachmentList } from './ChangeAttachmentList';
import { ChangeFlow } from './ChangeFlow';
import { ChangeMaterialSelect } from './ChangeMaterialSelect';
import styles from './EngineeringChange.module.css';

interface Props {
  title: string;
  titleExtra?: ReactNode;
  error?: string;
  pastRounds?: ReactNode;
  onDiscard?: () => void;
  viewDeliveries?: string;
  onReminded?: (detail: ChangeDetail) => void;
  changeId?: string;
  creatorId: string;
  previousDepartments?: string[];
  detail?: ChangeDetail;
  draft: ChangeDraft;
  busy: boolean;
  onSave: (draft: ChangeDraft, submit: boolean, transfer: ChangeDraftTransfer) => void;
}

export function ChangeDraftForm({ changeId, creatorId, previousDepartments, detail, draft, busy, onSave, title, titleExtra, error, pastRounds, onDiscard, onReminded, viewDeliveries }: Props) {
  const [form] = Form.useForm<ChangeDraft>();
  const effectiveMode = Form.useWatch('effectiveMode', form);
  const extraMode = (mode?: string) => ['指定日期', '指定客户', '其他'].includes(mode ?? '');
  const routing = Form.useWatch('routing', form);
  const chosen = routing?.departments ?? draft.routing?.departments ?? previousDepartments ?? [];
  const [activeDepartment, setActiveDepartment] = useState('');
  const activeIndex = Math.max(0, chosen.indexOf(activeDepartment));
  const [files, setFiles] = useState<UploadFile[]>((draft.attachments ?? []).map(file => ({
    uid: file.id, name: file.name, size: file.size, type: file.mime, status: 'done',
  })));
  const [options, setOptions] = useState<ChangeDraftOptions>();
  const [peopleError, setPeopleError] = useState('');
  const [fileError, setFileError] = useState('');
  const [encoding, setEncoding] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void changeApi.draftOptions(changeId, controller.signal).then(({ data }) => {
      if (controller.signal.aborted) return;
      setOptions(data);
      if (!form.getFieldValue(['routing', 'pmc'])) form.setFieldValue(['routing', 'pmc'], data.defaults.pmc || undefined);
      if (!form.getFieldValue(['routing', 'warehouse'])) form.setFieldValue(['routing', 'warehouse'], data.defaults.warehouse || undefined);
    }).catch(reason => { if (!controller.signal.aborted) setPeopleError(errorText(reason)); });
    return () => controller.abort();
  }, [changeId, form]);

  async function save(values: ChangeDraft, submit: boolean) {
    setFileError('');
    setEncoding(true);
    try {
      const uploads = files.flatMap(file => file.originFileObj ?? []);
      const attachmentIds = files.filter(file => !file.originFileObj).map(file => file.uid);
      const mode = values.effectiveMode;
      const effective = extraMode(mode) ? mode + '：' + (values.effective?.trim() ?? '') : mode;
      onSave({ ...values, effective, references: draft.references }, submit, { attachmentIds, uploads: await Promise.all(uploads.map(encodeChangeAttachment)) });
    } catch (reason) { setFileError(errorText(reason)); }
    finally { setEncoding(false); }
  }

  const disabled = busy || encoding;
  const people = options?.people ?? [];
  const personOptions = people.map(person => ({
    value: person.id, label: person.canAccess ? person.name : `${person.name}（未开通工程变更）`, disabled: !person.canAccess,
  }));
  const names = new Map(people.map(person => [person.id, person.name]));
  const departments = (options?.departments ?? []).map(row => ({
    value: row.name,
    label: [row.name, row.userId ? names.get(row.userId) : undefined, row.unavailableReason].filter(Boolean).join(' · '),
    disabled: Boolean(row.unavailableReason) || !row.userId,
  }));
  function moveDepartment(index: number, next: number) {
    const ordered = [...chosen];
    setActiveDepartment(ordered[index]);
    [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
    form.setFieldValue(['routing', 'departments'], ordered);
  }

  const approvers = new Map(options?.departments.map(row => [row.name, row.userId]));
  const mode = detail?.change.reviewMode ?? (detail?.change.assignment ? 'parallel' : 'sequential');
  return <div className={styles.flowLayout}>
    <Space orientation="vertical" size="middle" className={styles.stack}>
    <Card title={title} extra={titleExtra} classNames={{ header: styles.applicationHeader, title: styles.applicationTitle, body: styles.draftBody }}>
    {error && <Alert className={styles.formError} type="error" showIcon title={error} />}
    <Form<ChangeDraft> form={form} layout="vertical" initialValues={{
    ...draft, content: draft.content || draft.reason, effectiveMode: draft.effectiveMode || (draft.effective ? '其他' : undefined),
    effective: draft.effectiveMode ? draft.effective?.slice(draft.effectiveMode.length + 1) : draft.effective, ccUserIds: draftCcUserIds(draft),
    routing: draft.routing ?? { departments: previousDepartments ?? [] },
  }}
    disabled={disabled} onFinish={values => void save(values, true)}>
    <Typography.Title level={5} className={styles.optionalTitle}>基本信息</Typography.Title>
    <Form.Item name="title" label="申请事项" rules={[{ required: true, whitespace: true, message: '请填写申请事项' }]}>
      <Input maxLength={120} />
    </Form.Item>
    <div className={styles.formGrid}>
      <Form.Item name="changeType" label="变更类型" rules={[{ required: true, message: '请选择变更类型' }]}>
        <Select placeholder="选择类型" options={changeTypes.map(value => ({ value, label: value }))} />
      </Form.Item>
      <Form.Item name="effectiveMode" label="生效方式" rules={[{ required: true, message: '请选择生效方式' }]}>
        <Select placeholder="选择生效方式" options={effectiveModes.map(value => ({ value, label: value }))}
          onChange={() => form.setFieldValue('effective', undefined)} />
      </Form.Item>
      {extraMode(effectiveMode) && (effectiveMode === '指定日期' ?
        <Form.Item name="effective" label="生效日期" rules={[{ required: true, message: '请选择生效日期' }]}
          getValueProps={(date?: string) => ({ value: date ? dayjs(date) : null })}
          normalize={(date: dayjs.Dayjs | null) => date?.format('YYYY-MM-DD')}>
          <DatePicker className={styles.stack} format="YYYY-MM-DD" />
        </Form.Item> :
        <Form.Item name="effective" label={effectiveMode === '指定客户' ? '适用客户及要求' : '生效条件'}
          rules={[{ required: true, whitespace: true, message: '请补充生效条件' }]}>
          <Input maxLength={480} placeholder={effectiveMode === '指定客户' ? '客户名称、适用批次' : '填写具体要求'} />
        </Form.Item>)}
    </div>
    <section className={styles.optionalSection}>
      <Typography.Title level={5} className={styles.optionalTitle}>变更内容</Typography.Title>
      <div className={styles.formGrid}>
        <Form.Item name="before" label="变更前"><Input.TextArea rows={2} maxLength={2000} placeholder="原材料、规格或做法" /></Form.Item>
        <Form.Item name="after" label="变更后"><Input.TextArea rows={2} maxLength={2000} placeholder="新材料、规格或做法" /></Form.Item>
      </div>
      <Form.Item name="content" label="变更原因及补充说明" dependencies={['before', 'after']}
        rules={[{ validator: async (_, text) => {
          if (!text?.trim() && !(form.getFieldValue('before')?.trim() && form.getFieldValue('after')?.trim())) {
            throw new Error('请填写变更前后，或直接填写说明');
          }
        } }]}>
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} maxLength={10000} placeholder="通知类变更可直接在这里说明具体要求" />
      </Form.Item>
    </section>
    <section className={styles.optionalSection} aria-labelledby="change-optional-title">
      <Typography.Title level={5} id="change-optional-title" className={styles.optionalTitle}>关联物料与附件</Typography.Title>
      <Form.Item name="materials" label="工程申请物料"><ChangeMaterialSelect bulk label="工程申请物料" /></Form.Item>
      <Form.Item label="附件" extra="支持 JPG、PNG、WebP、PDF，最多 6 个，合计 8 MB。">
        {fileError && <Alert type="error" title={fileError} />}
        <Upload multiple accept="image/jpeg,image/png,image/webp,application/pdf" fileList={files} disabled={disabled}
          beforeUpload={(file, batch) => {
            if (files.length + batch.length > 6 || [...files, ...batch].reduce((sum, item) => sum + (item.size ?? 0), 0) > 8 * 1024 * 1024) {
              setFileError('附件最多 6 个，合计 8 MB');
              return Upload.LIST_IGNORE;
            }
            if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) {
              setFileError('请上传 JPG、PNG、WebP 或 PDF 文件');
              return Upload.LIST_IGNORE;
            }
            setFileError('');
            return false;
          }}
          onChange={({ fileList }) => setFiles(fileList)} showUploadList={false}>
          <Button disabled={disabled}>添加附件</Button>
        </Upload>
        <ChangeAttachmentList changeId={changeId ?? ''} disabled={disabled}
          files={files.map(file => ({ id: file.uid, name: file.name, size: file.size ?? 0, mime: file.type ?? '' }))}
          loadFile={async (id, fileId, signal) => {
            const local = files.find(file => file.uid === fileId)?.originFileObj;
            if (local) return local;
            if (!id) throw new Error('附件不可用，请重新选择');
            return changeApi.attachment(id, fileId, signal);
          }}
          onRemove={id => {
            setFiles(current => current.filter(file => file.uid !== id));
            setFileError('');
          }} />
      </Form.Item>
    </section>
    <section className={styles.optionalSection} aria-labelledby="change-routing-title">
      <Typography.Title level={5} id="change-routing-title" className={styles.optionalTitle}>审批与抄送</Typography.Title>
      {peopleError && <Alert type="warning" title={peopleError} />}
      {options && !departments.some(row => !row.disabled) && <Alert type="warning" title="暂无可选会签部门，请联系管理员维护部门主管" />}
      <Form.Item name={['routing', 'departments']} label="会签部门" extra={mode === 'parallel' ? '本单沿用并行会签。' : 'PMC 评估后，按下方顺序审批。'}
        rules={[{ type: 'array', required: true, min: 1, message: '请至少选择一个会签部门' }]}>
        <Select mode="multiple" allowClear options={departments} loading={!options && !peopleError}
          showSearch={{ optionFilterProp: 'label' }} placeholder="选择本单需要会签的部门"
          tagRender={mode === 'parallel' ? undefined : ({ value, closable, onClose, disabled: tagDisabled }) => {
            const index = chosen.indexOf(value);
            const active = index === activeIndex;
            return <Tag className={styles.departmentChip} data-selected={active || undefined}
              onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
              }}>
              <button type="button" className={styles.chipButton} aria-pressed={active}
                disabled={disabled || tagDisabled} onClick={event => { event.stopPropagation(); setActiveDepartment(value); }}>
                {index >= 0 && <span className={styles.chipIndex}>{index + 1}</span>}
                <span className={styles.chipName} title={String(value)}>{value}</span>
              </button>
              {closable && !disabled && !tagDisabled && <button type="button" className={styles.chipRemove}
                aria-label={`移除 ${value}`} onClick={event => { event.stopPropagation(); onClose(event); }}>
                <CloseOutlined />
              </button>}
            </Tag>;
          }} />
      </Form.Item>
      {chosen.length > 1 && mode === 'sequential' && <div className={styles.orderActions}>
        <Typography.Text type="secondary">调整 {chosen[activeIndex]} 的顺序</Typography.Text>
        <Space.Compact>
          <Button size="small" icon={<ArrowLeftOutlined />} title="前移" aria-label={`前移 ${chosen[activeIndex]}`}
            disabled={disabled || activeIndex === 0} onClick={() => moveDepartment(activeIndex, activeIndex - 1)} />
          <Button size="small" icon={<ArrowRightOutlined />} title="后移" aria-label={`后移 ${chosen[activeIndex]}`}
            disabled={disabled || activeIndex === chosen.length - 1} onClick={() => moveDepartment(activeIndex, activeIndex + 1)} />
        </Space.Compact>
      </div>}
      <div className={styles.formGrid}>
        <Form.Item name={['routing', 'pmc']} label="PMC 处理人" rules={[{ required: true, message: '请选择 PMC 处理人' }]}>
          <Select options={personOptions} showSearch={{ optionFilterProp: 'label' }} placeholder="选择评估和报废登记人" />
        </Form.Item>
        <Form.Item name={['routing', 'warehouse']} label="仓库复核人" rules={[{ required: true, message: '请选择仓库复核人' }]}>
          <Select options={personOptions} showSearch={{ optionFilterProp: 'label' }} placeholder="选择报废复核人" />
        </Form.Item>
      </div>
      <Form.Item name="ccUserIds" label="抄送人员">
        <Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="搜索姓名，可选择多人"
          options={personOptions.filter(person => person.value !== creatorId)} />
      </Form.Item>
    </section>
    <div className={styles.formActions}>
      {onDiscard && <Button type="text" danger className={styles.discardButton} disabled={disabled} onClick={onDiscard}>放弃草稿</Button>}
      <Button onClick={() => void save(form.getFieldsValue(), false)} loading={disabled}>保存草稿</Button>
      <Button type="primary" htmlType="submit" loading={disabled}>提交 PMC 评估</Button>
    </div>
    </Form>
    </Card>
    {pastRounds}
    </Space>
    <ChangeFlow detail={detail} viewDeliveries={viewDeliveries} onReminded={onReminded} preview={{ mode, author: names.get(creatorId), pmc: names.get(routing?.pmc ?? ''),
      warehouse: names.get(routing?.warehouse ?? ''), departments: chosen.map(name => ({
        name, person: names.get(approvers.get(name) ?? ''),
      })) }} />
  </div>;
}
