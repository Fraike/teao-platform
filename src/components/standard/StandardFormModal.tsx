import { WinterPeriodPicker } from "./WinterPeriodPicker";
import { applyWinterPeriod, standardWinterPeriod, defaultWinterPeriod, splitWinterPeriod, type WinterPeriod } from "../../lib/standardWinterPeriod";
import { columnUnit, standardTorqueError, storedTorque, torqueFields } from "../../../server/shared/standard-torque.ts";
import { StandardTorqueInput } from "./StandardTorqueInput";
import { validateGreaseAmount } from "../../../server/shared/standard-grease";
import {useTabPage,useTabBusy,useTabDirty,useTabState,useTabForm} from "../../lib/tabPageContext";
import { groupStandardFields, activeStandardFields } from "../../lib/standardFieldGroups";
import { useAuthStore } from "../../lib/authStore";
import { useEffect, useMemo, useRef, useState } from "react";
import { Form, Table, Alert, Input, Select, Radio, Switch, Checkbox, Space, Button, Modal, message } from "antd";
import { api, isApiError } from "../../lib/api";
import type {
  StandardDuplicateWarning,
  StandardCategory,
  StandardDetail,
  StandardFields,
  StandardType,
  StandardVersion,
  StandardReviewResponse,
} from "../../types/standard";
import { STANDARD_TYPE_LABELS } from "../../types/standard";
import styles from "./StandardFormModal.module.css";

interface StandardFormModalProps {
  open: boolean;
  categories: StandardCategory[];
  initial: StandardDetail | null;
  copySource?: StandardDetail | null;
  defaultCategoryKey?: string;
  onClose: () => void;
  directPublish?: boolean;
  maintenance?: boolean;
  onSaved: (detail: StandardDetail) => void;
}

interface FormValues {
  inheritDrawings:boolean;
  hasWinter?: boolean;
  winterPeriod?: WinterPeriod;
  serialNo: string;
  categoryKey: string;
  standardType: StandardType;
  customer: string;
  vehicleModel: string;
  model: string;
  customerPartNo: string;
  fields: StandardFields;
}

function pickSource(initial: StandardDetail | null): StandardVersion | null {
  if (!initial) return null;
  return (
    initial.versions.find((v) => v.status === "draft" || v.status === "pending_review") ||
    initial.versions.find((v) => v.status === "published") ||
    initial.versions[0] ||
    null
  );
}

export function StandardFormModal({
  open,
  categories,
  initial,
  copySource,
  defaultCategoryKey,
  onClose,
  onSaved,
  directPublish: publishOverride,
  maintenance = false,
}: StandardFormModalProps) {
  const currentUser = useAuthStore(state => state.user);
  const administrator = currentUser?.role === "admin";
  const [form] = Form.useForm<FormValues>();
  const tab=useTabPage();
  const [dirty,setDirty]=useTabState("standard:form:dirty",false);
  const [warning, setWarning] = useState<StandardDuplicateWarning>();
  const [saving, setSaving] = useState(false);
  useTabBusy(saving);
  useTabDirty(open&&dirty);
  const {restored:restoredForm}=useTabForm(form,"standard:edit",{dirty:open&&dirty});
  const [draftSession, setDraftSession] = useTabState<string | null>("standard:form:session", null);
  const [savedCategoryDirty, setSavedCategoryDirty] = useTabState("standard:form:categoryDirty", false);
  const initializedSession = useRef<string | null>(null);
  const restoringDraft=useRef(restoredForm);
  const categoryDirty = useRef(savedCategoryDirty);
  const categoryKey = Form.useWatch("categoryKey", form);
  const hasWinter = Form.useWatch("hasWinter", form);
  const isCord = categoryKey === "air_pull_cord";
  const isEdit = Boolean(initial);
  const isCopy = Boolean(copySource) && !isEdit;
  const workingVersion = pickSource(initial);
  const ownDraft = workingVersion?.status === "draft" && workingVersion.createdById === currentUser?.id &&
    workingVersion.updatedById === currentUser?.id && (!workingVersion.submittedById || workingVersion.submittedById === currentUser?.id);
  const directPublish = (publishOverride ?? administrator) &&
    (administrator || !isEdit || workingVersion?.status === "published" || ownDraft);
  const maintenanceEdit = Boolean(maintenance && !directPublish && isEdit && initial?.versions.some(version => version.status === "published"));
  const maintenanceBlocked = maintenanceEdit && workingVersion?.status !== "published"
    && !(workingVersion?.status === "draft" && workingVersion.createdById === currentUser?.id && workingVersion.updatedById === currentUser?.id);
  const canInheritDrawings = Boolean(copySource?.versions.some(version => version.status === "published"));

  const activeCategory = useMemo(
    () => categories.find((c) => c.key === categoryKey),
    [categories, categoryKey]
  );

  useEffect(() => {
    if (!open) {
      initializedSession.current = null;
      restoringDraft.current = false;
      setDraftSession(null);
      setDirty(false);
      return;
    }
    const source = pickSource(initial ?? copySource ?? null);
    const sessionKey = JSON.stringify([isEdit ? "edit" : isCopy ? "copy" : "new", (initial ?? copySource)?.id, source?.id]);
    if (initializedSession.current === sessionKey) {
      // 分类首次异步到达时仅填空的、未被用户修改的分类。
      if (!categoryDirty.current && !form.getFieldValue("categoryKey")) {
        form.setFieldsValue({ categoryKey: defaultCategoryKey ?? categories[0]?.key ?? "" });
      }
      return;
    }
    initializedSession.current = sessionKey;
    const recoverDraft = restoringDraft.current && draftSession === sessionKey;
    restoringDraft.current = false;
    setDraftSession(sessionKey);
    if (recoverDraft) return;
    setDirty(false);
    categoryDirty.current = false;
    setSavedCategoryDirty(false);
    const serialNo =
      isCopy && source?.serialNo ? `${source.serialNo}-副本` : (source?.serialNo ?? "");
    const fields = { ...source?.fields };
    const existingWinter = Boolean(fields.winter_test_standard?.trim() || fields.winter_spring?.trim());
    const winterPeriod: WinterPeriod | undefined = existingWinter ? standardWinterPeriod(fields) ?? ["", ""] : undefined;
    if (existingWinter) {
      for (const key of ["winter_test_standard", "winter_spring"]) {
        if (fields[key]) fields[key] = splitWinterPeriod(fields[key]).text;
      }
    }
    form.resetFields();
    form.setFieldsValue({
      serialNo,
      inheritDrawings: canInheritDrawings,
      categoryKey: source?.categoryKey ?? defaultCategoryKey ?? categories[0]?.key ?? "",
      standardType: source?.standardType === "temporary" ? "temporary" : "formal",
      customer: source?.customer ?? "",
      vehicleModel: source?.vehicleModel ?? "",
      model: source?.model ?? "",
      customerPartNo: source?.customerPartNo ?? "",
      hasWinter: existingWinter,
      winterPeriod, fields,
    });
  }, [open, initial, copySource, isEdit, isCopy, defaultCategoryKey, categories, form, canInheritDrawings,setDirty,draftSession,setDraftSession,setSavedCategoryDirty]);

  const availableFields = activeStandardFields(activeCategory, pickSource(initial ?? copySource ?? null)?.fields);
  const supportsWinter = availableFields.some(field => field.key === "winter_test_standard");
  const displayedFields = availableFields.filter(field => hasWinter || !["winter_test_standard", "winter_spring"].includes(field.key));
  const testFields = displayedFields.filter(field => torqueFields.includes(field.key));
  const noteKeys = isCord
    ? ["marking", "remark", ...(hasWinter ? ["grease_amount_g"] : [])]
    : ["remark", "import_note"];
  const specs = displayedFields.filter(field => !torqueFields.includes(field.key) && !noteKeys.includes(field.key));
  const notes = displayedFields.filter(field => noteKeys.includes(field.key));
  const groups = groupStandardFields(specs);
  if (notes.length) groups.push({ name: isCord ? "工艺与备注" : "备注与说明", fields: notes });

  const endSession = () => {
    setDraftSession(null);
    setDirty(false);
  };
  const handleClose = () => {
    setWarning(undefined);
    endSession();
    onClose();
  };

  const handleSubmit = async (confirmation?: string) => {
    if (maintenanceBlocked) return;
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const source = pickSource(initial ?? copySource ?? null);
    const existingFields = source?.categoryKey === values.categoryKey ? source.fields : {};
    const fields = { ...existingFields, ...Object.fromEntries(displayedFields.map(field => [field.key, values.fields?.[field.key] ?? ""])) };
    for (const key of torqueFields) {
      const previous = key === "winter_test_standard" ? splitWinterPeriod(existingFields[key]).text : existingFields[key];
      if (fields[key] && fields[key] !== previous) fields[key] = storedTorque(fields[key], columnUnit(values.categoryKey));
    }
    if (supportsWinter && values.hasWinter) {
      applyWinterPeriod(fields, values.winterPeriod, existingFields);
    } else if (supportsWinter) {
      delete fields.winter_test_standard;
      delete fields.winter_spring;
    }
    setSaving(true);
    try {
      const payload = {
        serialNo: values.serialNo.trim(),
        ...(confirmation ? { duplicateConfirmation: confirmation } : {}),
        ...(directPublish ? { directPublish: true } : {}),
        ...(maintenanceEdit ? { maintenance: true } : {}),
        ...(isCopy && canInheritDrawings && values.inheritDrawings ? { copyDrawingSourceId: copySource!.id } : {}),
        customer: values.customer?.trim() ?? "",
        vehicleModel: values.vehicleModel?.trim() ?? "",
        model: values.model?.trim() ?? "",
        customerPartNo: values.customerPartNo?.trim() ?? "",
        categoryKey: values.categoryKey,
        standardType: values.standardType,
        fields,
        ...(isEdit ? { versionId: pickSource(initial)?.id, revision: pickSource(initial)?.revision } : {}),
      };
      const result = isEdit
        ? await api.put<StandardReviewResponse>(`/api/standards/${initial!.id}`, payload)
        : await api.post<StandardReviewResponse>("/api/standards", payload);
      message.success(result.data.versions[0]?.status === "published" ? maintenanceEdit ? "校对更新已生效，未发送企业微信通知" : "已保存并发布" : isEdit ? "已保存草稿" : "已新增标准草稿");
      if (result.notification?.status === "disabled") message.info("标准已生效；推送已关闭，本次公告已跳过");
      else if (result.notification && result.notification.status !== "sent") message.warning(result.notification.status === "not_configured"
        ? "标准已生效，未配置企业微信群；公告已留存，可在详情中补发"
        : "标准已生效，请在详情中核查群公告送达状态，勿重复保存来补发");
      setWarning(undefined);
      endSession();
      onSaved(result.data);
    } catch (err) {
      if (isApiError(err) && err.code === 'STANDARD_DUPLICATE' && err.details) {
        setWarning(err.details as StandardDuplicateWarning);
      } else {
        setWarning(undefined);
        message.error((err as Error).message || "保存失败");
      }
    } finally {
      setSaving(false);
    }
  };

  const title = isEdit
    ? `编辑产品标准${activeCategory ? ` · ${activeCategory.name}` : ""}`
    : isCopy
      ? `复制新增产品标准${activeCategory ? ` · ${activeCategory.name}` : ""}`
      : `新增产品标准${activeCategory ? ` · ${activeCategory.name}` : ""}`;

  return (
    <Modal getContainer={tab.container ?? undefined}
      title={title}
      open={open}
      onCancel={handleClose}
      closable={!saving} keyboard={!saving} mask={{closable:!saving}}
      width={960}
      centered
      destroyOnHidden
      footer={
        <Space>
          <Button disabled={saving} onClick={handleClose}>取消</Button>
          <Button type="primary" loading={saving} disabled={maintenanceBlocked} onClick={() => void handleSubmit()}>
            {maintenanceEdit ? "保存并生效（校对）" : directPublish ? "保存并发布" : "保存草稿"}
          </Button>
        </Space>
      }
    >
      <div className={styles.body}>
        {directPublish && !administrator && <Alert type="info" showIcon title="保存后标准立即生效，并按系统设置发送发布公告。" />}
        {maintenanceEdit && <Alert type={maintenanceBlocked ? "warning" : "info"} showIcon
          title={maintenanceBlocked ? "存在待审内容或其他人的修订草稿，请先处理后再校对" : "校对模式：保存后立即生效，保留历史，不发送企业微信通知"} />}
        {directPublish && pickSource(initial)?.status === "pending_review" && <p>此标准正在待审，保存后将直接发布并结束本次待审流程，操作记录保留。</p>}
        <Form form={form} layout="vertical" onValuesChange={(changed: Partial<FormValues>) => {
          setDirty(true);
          if (changed.hasWinter && !form.getFieldValue("winterPeriod")) {
            form.setFieldValue("winterPeriod", defaultWinterPeriod);
          }
          const winterKey = changed.fields?.winter_spring ? "winter_spring" : "winter_test_standard";
          if (supportsWinter && changed.fields?.[winterKey]) {
            const parsed = splitWinterPeriod(changed.fields[winterKey]);
            if (parsed.dates) {
              form.setFieldValue(["fields", winterKey], parsed.text);
              form.setFieldValue("winterPeriod", parsed.dates);
            }
          }
          if (Object.hasOwn(changed, "categoryKey")) {
            categoryDirty.current = true;
            setSavedCategoryDirty(true);
          }
        }}>
          <section className={styles.fieldGroup}>
            <h4 className={styles.groupTitle}>基础信息</h4>
            <div className={styles.grid}>
              <Form.Item
                name="serialNo"
                label="内部料号"
                tooltip={isEdit ? "修改生效后按新料号关联图纸，原料号图纸不会自动复制。" : undefined}
                rules={[{ required: true, whitespace: true, message: "请输入内部料号" }]}
              >
                <Input placeholder="如 SP0009-A" maxLength={200} />
              </Form.Item>
              <Form.Item name="categoryKey" label="产品分类" rules={[{ required: true, message: "请选择分类" }]}>
                <Select
                  options={categories.map((c) => ({ value: c.key, label: c.name }))}
                  disabled={isEdit}
                />
              </Form.Item>
              <Form.Item name="standardType" label="拟发布性质" rules={[{ required: true }]}>
                <Radio.Group>
                  {Object.entries(STANDARD_TYPE_LABELS).filter(([key]) => key !== "new_pending").map(([value, label]) => (
                    <Radio key={value} value={value}>
                      {label}
                    </Radio>
                  ))}
                </Radio.Group>
              </Form.Item>
            </div>
            <div className={styles.grid} data-pair={categoryKey !== "sanitary_damper"}>
              <Form.Item name="customer" label="客户名" rules={[{ required: true, whitespace: true, message: "请输入客户名" }]}>
                <Input placeholder="客户名称" />
              </Form.Item>
              <Form.Item name="vehicleModel" label="项目代号">
                <Input placeholder="如 URE、VF12（没有可留空）" />
              </Form.Item>
              <Form.Item name="model" label="产品型号" rules={[{ required: true, whitespace: true, message: "请输入产品型号" }]}>
                <Input placeholder="型号" />
              </Form.Item>
              <Form.Item name="customerPartNo" label="客户料号" hidden={categoryKey === "sanitary_damper"}>
                <Input placeholder="客户料号" />
              </Form.Item>
            </div>
            {isCopy && <Form.Item name="inheritDrawings" valuePropName="checked" extra={canInheritDrawings ? "新标准发布后沿用原商品当前有效的通用图纸；不自动带入客户专用图。结构有变化时请取消。" : "来源标准尚未发布，暂不沿用图纸。"}><Checkbox disabled={!canInheritDrawings}>沿用原商品通用图纸</Checkbox></Form.Item>}
          </section>
          {testFields.length > 0 && <section className={styles.fieldGroup}>
            <div className={styles.groupHeader}>
              <h4 className={styles.groupTitle}>扭矩与测试标准</h4>
              {supportsWinter && (
                <div className={styles.toggle}>
                  <label htmlFor="hasWinter">有冬季标准</label>
                  <Form.Item noStyle name="hasWinter" valuePropName="checked">
                    <Switch aria-label="有冬季标准" />
                  </Form.Item>
                </div>
              )}
            </div>
            {supportsWinter && !hasWinter && (form.getFieldValue(["fields", "winter_spring"]) || form.getFieldValue(["fields", "winter_test_standard"])) &&
              <div className={styles.warning}>保存后将移除本版冬季测试标准{isCord && "和冬季弹簧"}，重新打开开关可恢复填写内容。</div>}
            <div className={styles.grid} data-pair={testFields.length === 2}>
              {testFields.map(field => (
                <Form.Item key={field.key} name={["fields", field.key]}
                  label={(field.key === "winter_test_standard" ? "冬季测试标准（选填）" : field.label.replace(/gf\.cm$/i, "")) +
                    (columnUnit(categoryKey) ? "（" + columnUnit(categoryKey) + "）" : "")}
                  extra={columnUnit(categoryKey) ? field.key === "torque_standard"
                    ? "如 15±10% 或 35-45，顺逆时针分行。"
                    : "如 10-20，下限在前，无需写单位。"
                    : field.key === "torque_standard" ? "例如 8N±1。顺时针和逆时针请分行填写。" : "例如 5-7N，或填写测试说明。"}
                  validateTrigger="onBlur"
                  rules={[{ validator: async (_, value?: string) => {
                    if (workingVersion && value === workingVersion.fields[field.key]) return;
                    const error = standardTorqueError(value);
                    if (error) throw new Error(error);
                  } }]}>
                  <StandardTorqueInput key={categoryKey} unit={columnUnit(categoryKey)} range={field.key !== "torque_standard"} />
                </Form.Item>
              ))}
            </div>
            {hasWinter && <Form.Item className={styles.period} name="winterPeriod" label="冬季生效时间"
              extra="每年按北京时间生效，含首尾两天，可跨年。清空后不标记当前季节。"
              rules={[{ validator: async (_, dates?: WinterPeriod) => {
                if (Boolean(dates?.[0]) !== Boolean(dates?.[1])) throw new Error("请选择完整的起止日期，或清空");
              } }]}>
              <WinterPeriodPicker />
            </Form.Item>}
          </section>}
          {groups.map(group => (
            <section key={group.name} className={styles.fieldGroup} aria-label={group.name || "产品规格"}>
              <h4 className={styles.groupTitle}>{group.name === "基本信息" ? "产品信息" : group.name || "产品规格"}</h4>
              <div className={styles.grid} data-pair={group.fields.length === 2 || group.fields.length === 4}>
                {group.fields.map(field => (
                  <Form.Item key={field.key} name={["fields", field.key]} label={isCord && field.key === "spring" ? "夏季／常规弹簧" : field.key === "winter_spring" ? "冬季弹簧（选填）" : field.label} extra={field.key === "grease_amount_g" ? "如 0.4–0.6、0.5±0.05 或 0.5+0.05/-0.02" : field.key === "gear_spec" ? "每行填写一种齿轮规格，按回车换行" : undefined} rules={field.key === "winter_spring" ? [{ validator: async (_, value?: string) => {
                    const error = splitWinterPeriod(value).error;
                    if (error) throw new Error(error);
                  } }] : field.key === "grease_amount_g" ? [{ validator: (_rule, value: string | undefined) => { const error = validateGreaseAmount(value); return error ? Promise.reject(new Error(error)) : Promise.resolve(); } }] : field.key === "part_type" ? [{required:true,message:"请选择盖或座"}] : undefined}>
                  {field.key === "part_type" ? <Select options={[{label:"盖",value:"盖"},{label:"座",value:"座"}]} placeholder="请选择盖或座" /> : <Input.TextArea autoSize={{ minRows: field.key === "gear_spec" ? 3 : 1, maxRows: field.key === "gear_spec" ? 8 : 4 }} placeholder={field.label} />}
                  </Form.Item>
                ))}
              </div>
            </section>
          ))}
        </Form>
      </div>
      {warning && <Modal closable={!saving} keyboard={!saving} mask={{closable:false}} cancelButtonProps={{disabled:saving}} title="请核对可能重复的产品标准" open={open} width={850}
        getContainer={tab.container ?? undefined} confirmLoading={saving}
        onCancel={() => setWarning(undefined)} cancelText="返回修改"
        okText={directPublish || maintenanceEdit ? '确认继续并生效' : '确认继续保存'}
        onOk={() => void handleSubmit(warning.token)}>
        <Alert showIcon type={warning.hits.some(row=>row.exact) ? 'error' : 'warning'}
          title={warning.hits.some(row=>row.exact) ? '已有相同料号、客户和规格，请重点核对。' : '请核对是否共用料号或重复建档。'} />
        <Table size="small" rowKey="id" dataSource={warning.hits} pagination={{pageSize:6,showSizeChanger:false}}
          scroll={{x:760}} columns={[
            {title:'内部料号',dataIndex:'serialNo'}, {title:'客户',dataIndex:'customer'},
            {title:'型号',dataIndex:'model'}, {title:'扭矩标准',dataIndex:'torque'},
            {title:'状态',render:(_,r)=>r.status==='published'?'已发布':r.status==='draft'?'草稿':'待审核'},
            {title:'核对项',dataIndex:'match',width:190},
          ]}/>
      </Modal>}
    </Modal>
  );
}
