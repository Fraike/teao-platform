import { useIsMobile } from '../../lib/useIsMobile';
import styles from './EntryDrawer.module.css';
import {normalizeAssemblyLine} from '../../../server/shared/assembly-lines';
import { useTabPage, useTabState, useTabBusy, useTabForm, useTabInitialEffect, } from "../../lib/tabPageContext";
import { useEffect, useCallback } from "react";
import {
  Modal, Form, Select, Input, InputNumber, DatePicker, Divider,
  Button, Space, message, Descriptions, Row, Col,
} from "antd";
import type { Dayjs } from "dayjs";
import dayjs from "dayjs";
import { api } from "../../lib/api";
import {
  getCustomerOptions,
  getEmployeeOptions,
  getFinishedProductOptions,
  subscribeToProductionMaterialUpdates,
} from "../../lib/productionReferenceData";
import { useAuthStore } from "../../lib/authStore";
import type { ProductionRecord } from "../../types/production";
import { ASSEMBLY_LINES, PROCESS_FIELDS } from "../../types/production";
import { normalizePersonnel, personnelToTags } from "../../lib/productionEntry";
import { buildAssemblyCopyValues } from "../../lib/productionCopy";
import { ProductionProductSelect } from "./ProductionProductSelect";
import type { ProductionProductOption } from "../../lib/productionProductSearch";
import { resolveProductionProductForSubmit, validateProductionProductSelection } from "../../lib/productionProductSearch";

interface EntryDrawerProps {
  open: boolean;
  record: ProductionRecord | null;
  copyFrom: ProductionRecord | null;
  defaultDate: string;
  onClose: (saved: boolean) => void;
}

interface SelectOption {
  value: string;
  label: string;
  spec?: string;
}

interface FormValues {
  date: Dayjs;
  line: string;
  customer: string;
  spec: string;
  productName: string;
  productId: string;
  productNumber: string;
  materialBatch: string;
  workHours: number;
  productionBatch: string;
  orderQty: number;
  dailyQty: number;
  planQty: number;
  cumulativeQty: number;
  defects: number;
  oilInjection: string[];
  rubberRing: string[];
  capping: string[];
  shaftCore: string[];
  ultrasonic: string[];
  testing: string[];
  gear: string[];
  filler: string;
  remark: string;
}

export function EntryDrawer({ open, record, copyFrom, defaultDate, onClose }: EntryDrawerProps) {
  const isMobile = useIsMobile();
  const { container } = useTabPage();
  const [form] = Form.useForm<FormValues>();
  const [loading, setLoading] = useTabState("drawer.loading", false);
  const [materials, setMaterials] = useTabState<ProductionProductOption[]>("drawer.materials", []);
  const [customers, setCustomers] = useTabState<SelectOption[]>("drawer.customers", []);
  const [employees, setEmployees] = useTabState<SelectOption[]>("drawer.employees", []);
  const [pendingPersonnel, setPendingPersonnel] = useTabState<Record<string, string>>("drawer.personnel", {});
  const [dataLoaded, setDataLoaded] = useTabState("drawer.dataLoaded", false);
  const currentUser = useAuthStore((s) => s.user);
  const [initialized, setInitialized] = useTabState("assembly.entry.initialized", false);
  useTabForm(form, "assembly.entry", { dirty: open });
  useTabBusy(loading);
  const isEdit = !!record;
  const isCopy = !record && !!copyFrom;

  useEffect(() => {
    let cancelled = false;
    const loadReferenceData = () => {
      Promise.allSettled([
        getFinishedProductOptions(),
        getCustomerOptions(),
        getEmployeeOptions(),
      ]).then(([mRes, cRes, eRes]) => {
        if (cancelled) return;
        if (mRes.status === "fulfilled") setMaterials(mRes.value);
        if (cRes.status === "fulfilled") setCustomers(cRes.value);
        if (eRes.status === "fulfilled") setEmployees(eRes.value);
        setDataLoaded(true);
      });
    };
    if (!dataLoaded) loadReferenceData();
    const unsubscribe = subscribeToProductionMaterialUpdates(loadReferenceData);
    return () => { cancelled = true; unsubscribe(); };
  }, [dataLoaded, setCustomers, setDataLoaded, setEmployees, setMaterials]);

  useTabInitialEffect("assembly.entry.defaults", () => {
    setInitialized(true);
    if (!open) return;
    form.setFields([{ name: "productName", errors: [] }]);
    setPendingPersonnel({});
    const fillRecord = record || copyFrom;
    const defaultFiller = currentUser?.name || currentUser?.username || "";
    if (fillRecord) {
      const copiedQuantities = copyFrom ? buildAssemblyCopyValues(fillRecord) : null;
      let line = '';
      try { line = normalizeAssemblyLine(fillRecord.line); }
      catch { message.warning('原产线无法识别，请重新选择固定产线'); }
      form.setFieldsValue({
        date: copyFrom ? dayjs() : dayjs(fillRecord.date),
        line,
        productName: fillRecord.productName,
        productId: fillRecord.productId || "",
        productNumber: fillRecord.productNumber || "",
        customer: fillRecord.customer,
        spec: fillRecord.spec || "",
        productionBatch: fillRecord.productionBatch || "",
        materialBatch: fillRecord.materialBatch || "",
        workHours: fillRecord.workHours || 10,
        orderQty: copiedQuantities?.orderQty ?? fillRecord.orderQty ?? 0,
        planQty: copiedQuantities?.planQty ?? fillRecord.planQty ?? 0,
        dailyQty: copiedQuantities?.dailyQty ?? fillRecord.dailyQty ?? 0,
        cumulativeQty: copiedQuantities?.cumulativeQty ?? fillRecord.cumulativeQty ?? 0,
        defects: copiedQuantities?.defects ?? fillRecord.defects ?? 0,
        oilInjection: personnelToTags(fillRecord.oilInjection),
        rubberRing: personnelToTags(fillRecord.rubberRing),
        capping: personnelToTags(fillRecord.capping),
        shaftCore: personnelToTags(fillRecord.shaftCore),
        ultrasonic: personnelToTags(fillRecord.ultrasonic),
        testing: personnelToTags(fillRecord.testing),
        gear: personnelToTags(fillRecord.gear),
        filler: fillRecord.filler || defaultFiller,
        remark: fillRecord.remark || "",
      });
    } else {
      form.resetFields();
      form.setFieldsValue({
        date: defaultDate ? dayjs(defaultDate) : dayjs(),
        workHours: 10,
        filler: defaultFiller,
      } as Partial<FormValues>);
    }
  }, [open, record?.id, copyFrom?.id, defaultDate], initialized, { synchronous: true });

  const handleProductSelect = useCallback((product: ProductionProductOption) => {
    form.setFieldValue("productId", product.value);
    form.setFieldValue("productNumber", product.productNumber);
    form.setFieldValue("spec", product.spec || "");
    form.setFields([{ name: "productName", errors: [] }]);
  }, [form]);

  const handleProductClear = useCallback(() => {
    form.setFieldValue("productId", "");
    form.setFieldValue("productNumber", "");
  }, [form]);

  const commitPersonnelText = (key: keyof FormValues) => {
    const typedValue = pendingPersonnel[key]?.trim();
    if (!typedValue) return;
    const current = form.getFieldValue(key) as string[] | undefined;
    form.setFieldValue(key, [...new Set([...(current || []), ...personnelToTags(typedValue)])]);
    setPendingPersonnel((current) => ({ ...current, [key]: "" }));
  };

  const commitAllPersonnelText = () => {
    PROCESS_FIELDS.forEach(({ key }) => commitPersonnelText(key as keyof FormValues));
  };

  const handleSubmit = async () => {
    try {
      commitAllPersonnelText();
      const values = await form.validateFields();
      const selectedProduct = resolveProductionProductForSubmit(materials, values, {
        productId: form.getFieldValue("productId"),
        productNumber: form.getFieldValue("productNumber"),
      });
      const mode = isEdit ? "edit" : isCopy ? "copy" : "create";
      const productError = validateProductionProductSelection(mode, values.productName, selectedProduct);
      if (productError) {
        form.setFields([{ name: "productName", errors: [productError] }]);
        return;
      }
      setLoading(true);
      const payload: Record<string, unknown> = {
        date: values.date.format("YYYY-MM-DD"),
        line: values.line,
        customer: values.customer,
        spec: values.spec || "",
        productName: values.productName,
        productId: selectedProduct?.value || values.productId || "",
        productNumber: selectedProduct?.productNumber || values.productNumber || "",
        materialBatch: values.materialBatch || "",
        workHours: values.workHours ?? 0,
        productionBatch: values.productionBatch || "",
        orderQty: values.orderQty ?? 0,
        dailyQty: values.dailyQty ?? 0,
        planQty: values.planQty ?? 0,
        cumulativeQty: values.cumulativeQty ?? 0,
        defects: values.defects ?? 0,
        oilInjection: normalizePersonnel(values.oilInjection),
        rubberRing: normalizePersonnel(values.rubberRing),
        capping: normalizePersonnel(values.capping),
        shaftCore: normalizePersonnel(values.shaftCore),
        ultrasonic: normalizePersonnel(values.ultrasonic),
        testing: normalizePersonnel(values.testing),
        gear: normalizePersonnel(values.gear),
        filler: values.filler || "",
        remark: values.remark || "",
      };
      if (isEdit) {
        await api.put(`/api/production/entries/${record!.id}`, payload);
        message.success("更新成功");
      } else {
        await api.post("/api/production/entries", payload);
        message.success("新增成功");
      }
      onClose(true);
    } catch (err: unknown) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      console.error("Save error:", err);
      message.error((err as Error).message || "保存失败");
    } finally {
      setLoading(false);
    }
  };

  const dailyQty = Form.useWatch("dailyQty", form) || 0;
  const planQty = Form.useWatch("planQty", form) || 0;
  const defects = Form.useWatch("defects", form) || 0;
  const cumulativeQty = Form.useWatch("cumulativeQty", form) || 0;
  const orderQty = Form.useWatch("orderQty", form) || 0;
  const productId = Form.useWatch("productId", { form, preserve: true }) || "";
  const productNumber = Form.useWatch("productNumber", { form, preserve: true }) || "";
  const achievementRate = planQty > 0 ? dailyQty / planQty : null;
  const qualifiedRate = dailyQty > 0 ? (dailyQty - defects) / dailyQty : null;
  const ppm = cumulativeQty > 0 ? Math.round((defects / cumulativeQty) * 1000000) : null;
  const backorder = orderQty - cumulativeQty;

  return (
    <Modal
      getContainer={container ?? undefined}
      title={isEdit ? "编辑生产记录" : isCopy ? "复制生产记录（今日）" : "新增生产记录"}
      open={open}
      onCancel={() => onClose(false)}
      width={isMobile ? "100%" : 820}
      footer={
        <Space>
          <Button onClick={() => onClose(false)}>取消</Button>
          <Button type="primary" size="large" onClick={handleSubmit} loading={loading}>保存</Button>
        </Space>
      }
    >
      <Form form={form} layout="vertical" size="middle" className={styles.entryForm}>
        {/* 基本信息 — 2列 */}
        <Row gutter={16}>
          <Col xs={24} sm={8}>
            <Form.Item label="日期" name="date" rules={[{ required: true, message: "必填" }]}>
              <DatePicker style={{ width: "100%" }} format="YYYY-MM-DD" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item label="产线" name="line" rules={[{ required: true, message: "必填" }]}>
              <Select
                showSearch optionFilterProp="label"
                placeholder="请选择产线"
                options={ASSEMBLY_LINES.map((l) => ({ value: l, label: l }))}
                filterOption={(input, option) => (option?.label as string)?.toLowerCase().includes(input?.toLowerCase() ?? "")}
              />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item label="工作时间（小时）" name="workHours">
              <InputNumber style={{ width: "100%" }} min={0} max={24} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Form.Item label="品名" name="productName" rules={[{ required: true, message: "必填" }]}>
              <ProductionProductSelect placeholder="搜索并选择商品（成品）"
                loading={!dataLoaded}
                options={materials} productId={productId} productNumber={productNumber}
                onProductClear={handleProductClear} onProductSelect={handleProductSelect} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item label="客户" name="customer" rules={[{ required: true, message: "必填" }]}>
              <Select showSearch placeholder="搜索并选择客户"
                loading={!dataLoaded}
                filterOption={(input, option) => (option?.label as string)?.toLowerCase().includes(input.toLowerCase())}
                options={customers} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Form.Item label="规格" name="spec">
              <Input disabled placeholder="选品名后自动带入" />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item label="生产批号" name="productionBatch">
              <Input />
            </Form.Item>
          </Col>
        </Row>

        <Form.Item label="原材料批号" name="materialBatch">
          <Input.TextArea rows={3} placeholder="可输入多行批号信息" />
        </Form.Item>

        <Divider style={{ margin: "12px 0" }}>生产数据</Divider>

        <Row gutter={16}>
          <Col xs={24} sm={8}>
            <Form.Item label="订单数量" name="orderQty">
              <InputNumber style={{ width: "100%" }} min={0} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item label="计划生产数量" name="planQty">
              <InputNumber style={{ width: "100%" }} min={0} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item label="当天生产数量 *" name="dailyQty" rules={[{ required: true, message: "必填" }]}>
              <InputNumber style={{ width: "100%" }} min={0} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col xs={24} sm={8}>
            <Form.Item label="累计生产数量" name="cumulativeQty">
              <InputNumber style={{ width: "100%" }} min={0} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            <Form.Item label="不良数" name="defects">
              <InputNumber style={{ width: "100%" }} min={0} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={8}>
            {/* 计算预览 */}
            <div style={{ background: "#fafafa", borderRadius: 6, padding: "8px 12px", fontSize: 12, lineHeight: "22px" }}>
              <div>达成率: <b style={{ color: (achievementRate ?? 0) >= 1 ? "#52c41a" : "#ff4d4f" }}>{achievementRate != null ? `${(achievementRate * 100).toFixed(0)}%` : "-"}</b></div>
              <div>合格率: <b style={{ color: (qualifiedRate ?? 1) >= 0.95 ? "#52c41a" : "#ff4d4f" }}>{qualifiedRate != null ? `${(qualifiedRate * 100).toFixed(1)}%` : "-"}</b></div>
              <div>PPM: <b>{ppm != null ? ppm.toLocaleString() : "-"}</b> 欠数: <b style={{ color: backorder > 0 ? "#faad14" : "#333" }}>{backorder.toLocaleString()}</b></div>
            </div>
          </Col>
        </Row>

        <Divider style={{ margin: "12px 0" }}>工序人员</Divider>

        <Row gutter={[12, 0]}>
          {PROCESS_FIELDS.map(({ key, label }) => (
            <Col xs={24} sm={8} key={key}>
              <Form.Item label={label} name={key as keyof FormValues}>
                <Select mode="tags" showSearch placeholder={`选${label}`}
                  loading={!dataLoaded}
                  filterOption={(input, option) => (option?.label as string)?.toLowerCase().includes(input.toLowerCase())}
                  options={employees} maxTagCount={3} tokenSeparators={[",", "，", "、"]}
                  searchValue={pendingPersonnel[key] || ""}
                  onSearch={(value) => setPendingPersonnel((current) => ({ ...current, [key]: value }))}
                  onBlur={() => commitPersonnelText(key as keyof FormValues)} />
              </Form.Item>
            </Col>
          ))}
        </Row>

        <Divider style={{ margin: "12px 0" }}>其他</Divider>

        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <Form.Item label="填表人" name="filler">
              <Input disabled placeholder={currentUser?.name || currentUser?.username || ""} />
            </Form.Item>
          </Col>
          <Col xs={24} sm={12}>
            <Form.Item label="备注" name="remark">
              <Input.TextArea rows={2} placeholder="可选填" />
            </Form.Item>
          </Col>
        </Row>

        {isEdit && record && (
          <>
            <Divider style={{ margin: "12px 0" }} />
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="最后编辑">{record.updatedBy}，{dayjs(record.updatedAt).format("YYYY-MM-DD HH:mm")}</Descriptions.Item>
            </Descriptions>
          </>
        )}
      </Form>
    </Modal>
  );
}
