import {useAccess,confirmExportAccess} from '../lib/useAccess'
import { useTabState, useTabPageAdapter, useTabBusy, useTabInitialEffect } from "../lib/tabPageContext";
import { useCallback } from "react";
import {
  Button, Tag, Input, Select, Space, Typography,
  Popconfirm, message, Tabs, Alert,
} from "antd";
import {
  PlusOutlined, SearchOutlined, ExportOutlined, UploadOutlined,
} from "@ant-design/icons";
import type { TableColumnsType } from "antd";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import { organizationApi } from "../lib/organization";
import type { EmployeeWecomBinding } from "../types/organization";
import type { Employee } from "../types/employee";
import { EmployeeFormModal } from "../components/EmployeeFormModal";
import { WecomDirectoryImport } from "../components/admin/WecomDirectoryImport";
import { EmployeeImportModal } from "../components/EmployeeImportModal";
import { ResponsiveTable } from "../components/ResponsiveTable";
import styles from "./EmployeePage.module.css";

const { Title } = Typography;
const accountLabels = {
  linked: "已关联", unlinked: "待关联", pending: "待审核", unregistered: "未注册", disabled: "已停用",
};

const DEPARTMENT_OPTIONS = [
  "装配部", "注塑部", "品质部", "生管部", "工程部",
  "行政部", "业务部", "财务部", "总经办", "其他",
];

export function EmployeePage() {
  const canEdit = useAccess("employee_edit");
  const canResign = useAccess("employee_resign");
  const canExport = useAccess("employee_export");
  const isAdmin = useAuthStore(state => state.user?.role === "admin");
  const [bindings, setBindings] = useTabState<EmployeeWecomBinding[]>("employee.wecom.bindings", []);
  const bindingsByEmployeeId = new Map(bindings.map(row => [
    row.employeeId ? `id:${row.employeeId}` : `number:${row.employeeNo}`, row,
  ]));
  const [employees, setEmployees] = useTabState<Employee[]>("EmployeePage.employees", []);
  const [loaded, setLoaded] = useTabState("EmployeePage.loaded", false);
  useTabPageAdapter(loaded);
  const [loading, setLoading] = useTabState("EmployeePage.loading", false);
  const [activeTab, setActiveTab] = useTabState<string>("EmployeePage.activeTab", "active");
  const [search, setSearch] = useTabState("EmployeePage.search", "");
  const [deptFilter, setDeptFilter] = useTabState<string | null>("EmployeePage.deptFilter", null);
  const [modalOpen, setModalOpen] = useTabState("EmployeePage.modalOpen", false);
  const [editingEmployee, setEditingEmployee] = useTabState<Employee | null>("EmployeePage.editingEmployee", null);
  const [importOpen, setImportOpen] = useTabState("EmployeePage.importOpen", false);
  const [reminders, setReminders] = useTabState<{ expired: number; expiring: number } | null>("EmployeePage.reminders", null);

  const [remindersPending, setRemindersPending] = useTabState("employee.reminders.pending", true);
  const [deleting, setDeleting] = useTabState("employee.deleting", false);
  useTabBusy(remindersPending || deleting);
  useTabInitialEffect("employees.reminders", () => {
    api.get<{ expired: { length: number }; expiring: { length: number } }>("/api/employees/reminders")
      .then((r) => setReminders({ expired: r.expired.length, expiring: r.expiring.length }))
      .catch((err) => console.error("获取合同提醒失败:", err))
      .finally(() => setRemindersPending(false));
  }, [], !remindersPending);

  useTabBusy(loading);

  const fetchEmployees = useCallback(async () => {
    setLoading(true);
    try {
      const [roster, accounts] = await Promise.allSettled([
        api.get<Employee[]>("/api/employees"),
        organizationApi.bindings(),
      ]);
      if (roster.status === "fulfilled") setEmployees(roster.value);
      else message.error(roster.reason instanceof Error ? roster.reason.message : "员工资料读取失败");
      if (accounts.status === "fulfilled" && Array.isArray(accounts.value?.data)) {
        setBindings(accounts.value.data);
      } else {
        message.error("企微账号关联读取失败");
      }
    } finally {
      setLoaded(true);
      setLoading(false);
    }
  }, [setBindings, setEmployees, setLoaded, setLoading]);

  useTabInitialEffect("employees.initial", () => {
    fetchEmployees();
  }, [], loaded);

  const bindingFor = (employee: Employee) => bindingsByEmployeeId.get(`id:${employee.id}`) ??
    (employee.employeeNo ? bindingsByEmployeeId.get(`number:${employee.employeeNo}`) : undefined);

  const handleAdd = () => {
    setEditingEmployee(null);
    setModalOpen(true);
  };

  const handleEdit = (emp: Employee) => {
    setEditingEmployee(emp);
    setModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    setDeleting(true);
    try {
      const result = await api.delete<{ accountStatus: "disabled" | "not_registered" | "already_resigned" }>(`/api/employees/${id}`);
      message.success(result.accountStatus === "disabled" ? "已登记离职并停用平台账号" : "已标记为离职");
      fetchEmployees();
    } catch (err) {
      message.error((err as Error).message);
    } finally { setDeleting(false); }
  };

  const handleModalClose = () => {
    setModalOpen(false);
    setEditingEmployee(null);
  };

  const handleModalSuccess = () => {
    handleModalClose();
    fetchEmployees();
  };

  const handleExport = async () => {
    if (!await confirmExportAccess("employee_export")) return;
    const headers = ["姓名","工号","部门","职位","性别","手机号","入职日期","工龄","学历","合同到期","合同类型","出生日期","身份证号","是否住宿","合同起始","合同结束","家庭地址","身份证有效期"];
    const keys = ["name","employeeNo","department","position","gender","phone","entryDate","yearsOfService","education","contractEndDate","contractType","birthDate","idCard","dormitory","contractStartDate","contractEndDate","address","idCardExpiry"];

    const rows = filtered.map((e) =>
      keys.map((k) => {
        const v = (e as unknown as Record<string, unknown>)[k];
        if (typeof v === "boolean") return v ? "是" : "否";
        return v ?? "";
      })
    );

    const csv = [headers.join(","), ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))].join("\n");
    const BOM = "﻿";
    const blob = new Blob([BOM + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `员工名单_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    message.success("导出成功");
  };

  // Sort by employee number (TA-004 → extract numeric part)
  const sortedByNo = [...employees].sort((a, b) => {
    const numA = parseInt((a.employeeNo || "").replace(/\D/g, "")) || 9999;
    const numB = parseInt((b.employeeNo || "").replace(/\D/g, "")) || 9999;
    return numA - numB;
  });

  const filteredByStatus = sortedByNo.filter((e) => e.status === activeTab);

  const filtered = filteredByStatus.filter((e) => {
    if (search) {
      const s = search.toLowerCase();
      if (
        !e.name.toLowerCase().includes(s) &&
        !(e.employeeNo || "").toLowerCase().includes(s) &&
        !e.phone.includes(s)
      ) return false;
    }
    if (deptFilter && e.department !== deptFilter) return false;
    return true;
  });

  const columns: TableColumnsType<Employee> = [
    { title: "姓名", dataIndex: "name", key: "name", width: 80, fixed: "left" },
    { title: "工号", dataIndex: "employeeNo", key: "employeeNo", width: 90 },
    { title: "部门", dataIndex: "department", key: "department", width: 80,
      render: (d: string) => <Tag>{d}</Tag>,
    },
    { title: "职位", dataIndex: "position", key: "position", width: 110 },
    ...(activeTab === "active" ? [{
      title: "企业微信账号", key: "wecom", width: 165,
      render: (_: unknown, employee: Employee) => {
        const binding = bindingFor(employee);
        if (!binding) return "—";
        const canEditBinding = binding.status === "unregistered" || (isAdmin && Boolean(binding.userId));
        return <Space size={4} wrap>
          <Tag color={binding.status === "linked" ? "success" : undefined}>{accountLabels[binding.status]}</Tag>
          {canEdit && canEditBinding ? <Button type="link" size="small" onClick={() => handleEdit(employee)}>{binding.wecomUserid || "填写企微账号"}</Button> : binding.wecomUserid}
        </Space>;
      },
    }] : []),
    { title: "性别", dataIndex: "gender", key: "gender", width: 55 },
    { title: "出生日期", dataIndex: "birthDate", key: "birthDate", width: 105 },
    { title: "手机号", dataIndex: "phone", key: "phone", width: 125 },
    { title: "入职日期", dataIndex: "entryDate", key: "entryDate", width: 105 },
    { title: "工龄", dataIndex: "yearsOfService", key: "yearsOfService", width: 85 },
    { title: "学历", dataIndex: "education", key: "education", width: 65 },
    {
      title: "合同到期", dataIndex: "contractEndDate", key: "contractEndDate", width: 155,
      render: (_: string, record: Employee) => {
        const days = record.contractRemainingDays;
        if (days < 0) return <span className={styles.contractExpired}>⚠ 过期 {Math.abs(days)}天</span>;
        if (days <= 60) return <span className={styles.contractExpiring}>⚠ {record.contractEndDate} ({days}天)</span>;
        return <span className={styles.contractNormal}>{record.contractEndDate}</span>;
      },
    },
    { title: "合同类型", dataIndex: "contractType", key: "contractType", width: 85 },
    {
      title: "操作", key: "action", width: 130, fixed: "right",
      render: (_: unknown, record: Employee) => (
        <Space>
          <Button type="link" size="small" disabled={!canEdit} onClick={() => handleEdit(record)}>编辑</Button>
          {canResign && record.status === "active" && (
            <Popconfirm
              title="确认将该员工标记为离职？"
              description="如能确认关联的平台账号，将一并停用账号并注销已有会话。"
              okText="确认离职" cancelText="取消"
              onConfirm={() => handleDelete(record.id)}
            >
              <Button type="link" danger size="small" disabled={deleting}>离职</Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const tabItems = [
    { key: "active", label: "在职员工" },
    { key: "resigned", label: "离职员工" },
  ];

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <Title level={4} style={{ margin: 0 }}>员工管理</Title>
        <Space>
          <Button icon={<ExportOutlined />} disabled={!canExport} onClick={handleExport}>导出</Button>
          <Button onClick={() => void fetchEmployees()} loading={loading}>刷新</Button>
          {isAdmin && <WecomDirectoryImport onImported={fetchEmployees} />}
          <Button icon={<UploadOutlined />} disabled={!canEdit} onClick={() => setImportOpen(true)}>导入</Button>
          <Button type="primary" icon={<PlusOutlined />} disabled={!canEdit} onClick={handleAdd}>
            新增员工
          </Button>
        </Space>
      </div>

      {reminders && (reminders.expired > 0 || reminders.expiring > 0) && (
        <Alert
          type={reminders.expired > 0 ? "error" : "warning"}
          showIcon
          title={
            reminders.expired > 0
              ? `合同到期提醒：${reminders.expired} 人合同已过期，${reminders.expiring} 人即将到期（60天内），请及时处理`
              : `合同到期提醒：${reminders.expiring} 人合同即将到期（60天内），请及时处理`
          }
          style={{ marginBottom: 16 }}
        />
      )}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems.map((t) => ({
          key: t.key,
          label: `${t.label} (${employees.filter(e => e.status === t.key).length})`,
        }))}
      />

      <div className={styles.filterBar}>
        <Input
          placeholder="搜索姓名/工号/手机号"
          prefix={<SearchOutlined />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 240 }}
          allowClear
        />
        <Select
          placeholder="部门筛选"
          value={deptFilter}
          onChange={setDeptFilter}
          allowClear
          style={{ width: 140 }}
          options={DEPARTMENT_OPTIONS.map((d) => ({ label: d, value: d }))}
        />
      </div>

      <ResponsiveTable
        fitViewport
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        minWidth={1400}
        size="middle"
        pagination={{ pageSize: 50, showSizeChanger: false, showTotal: (t) => `共 ${t} 人` }}
      />

      <EmployeeFormModal
        open={modalOpen}
        employee={editingEmployee}
        wecomBinding={editingEmployee ? bindingFor(editingEmployee) : undefined}
        canManageWecom={isAdmin}
        onClose={handleModalClose}
        onSuccess={handleModalSuccess}
      />
      <EmployeeImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSuccess={() => {
          setImportOpen(false);
          void fetchEmployees();
        }}
      />
    </div>
  );
}
