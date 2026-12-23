import { PermissionGroups } from "../components/admin/PermissionGroups"
import { useTabState, useTabPageAdapter, useTabBusy, useTabInitialEffect, useTabForm, useTabPage } from "../lib/tabPageContext";
import { useCallback, useState } from "react";
import { Button, Tag, message, Popconfirm, Popover, Radio, Typography, Tooltip, Modal, Form, Input, Select } from "antd";
import { ArrowLeftOutlined } from "@ant-design/icons";
import type { TableColumnsType } from "antd";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import type { User } from "../types/auth";
import styles from "./AdminPage.module.css";
import { ResponsiveTable } from "../components/ResponsiveTable";
import { AccessEditor } from "../components/admin/AccessEditor";
import {accountRole, canManageAccount, accessRows,expanded} from "../../server/shared/access.ts";
import type {AccessEdit,AccessState,AccountRole} from "../../server/shared/access.ts";
import { UserRegistrationReviewModal } from "../components/admin/UserRegistrationReviewModal";


const { Title } = Typography;
const roleLabels = { super_admin: "超级管理员", manager: "管理员", user: "普通用户" };

export function AdminPage() {
  const actor = useAuthStore(state => state.user);
  const ownId = actor?.id;
  const [roleTarget, setRoleTarget] = useState<User>();
  const [nextRole, setNextRole] = useState<AccountRole>("user");
  const [confirmSuper, setConfirmSuper] = useState(false);
  const [users, setUsers] = useTabState<User[]>("AdminPage.users", []);
  const [loaded, setLoaded] = useTabState("AdminPage.loaded", false);
  useTabPageAdapter(loaded);
  const [loading, setLoading] = useTabState("AdminPage.loading", false);
  const [resetTarget, setResetTarget] = useTabState<User | null>("AdminPage.resetTarget", null);
  const [resetting, setResetting] = useTabState("AdminPage.resetting", false);
  const [resetForm] = Form.useForm<{ newPassword: string; confirmPassword: string }>();
  const [reviewingId, setReviewingId] = useTabState<string | null>("AdminPage.reviewingId", null);
  const [approvalTargetId, setApprovalTargetId] = useTabState<string | null>("AdminPage.approvalTargetId", null);
  const approvalUser = users.find(user => user.id === approvalTargetId) ?? null;
  const superAdmin = accountRole(actor) === 'super_admin';
  const [access,setAccess]=useTabState<AccessState>('AdminPage.access',{groups:[],users:[],revision:''});
  const [groupsOpen,showGroups]=useState(false);
  const [edit,setEdit]=useState<AccessEdit>();
  const [selected,select]=useState<string[]>([]);
  const [query,search]=useState('');
  const [dept,setDept]=useState<string>();
  const [group,setGroup]=useState<string>();
  const accounts=new Map(access.users.map(u=>[u.id,u]));
  const canManage = accountRole(actor) !== "user";
  const eligible = (u: User) => u.role === "user" && accounts.has(u.id) && canManageAccount(actor, u);
  const filtered=users.filter(u=>{
    const a=accounts.get(u.id);
    return (u.name+' '+u.username).toLowerCase().includes(query.trim().toLowerCase())
      && (!dept||a?.department===dept)&&(!group||a?.access?.groups.includes(group));
  });
  const ids=filtered.filter(u=>eligible(u)&&selected.includes(u.id)).map(u=>u.id);
  const current=access.groups.find(g=>g.id===group);
  const preset=dept && access.groups.find(g=>g.department===dept);
  function showUsers(department?: string, groupId?: string) {
    showGroups(false);
    select([]);
    search("");
    setDept(department);
    setGroup(groupId);
  }
  const tab = useTabPage();
  const [resetDirty, setResetDirty] = useTabState("admin.reset.dirty", false);
  const [writing, setWriting] = useTabState("admin.writing", 0);
  useTabForm(resetForm, "admin.reset", {dirty: !!resetTarget && resetDirty});
  useTabBusy(loading || resetting || reviewingId !== null || writing > 0);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const [snapshot,data]=await Promise.all([api.get<AccessState>('/api/admin/access'),api.get<User[]>('/api/admin/users')]);
      if (!Array.isArray(snapshot?.users) || !Array.isArray(snapshot.groups)
        || !snapshot.revision || !Array.isArray(data)) {
        throw new Error("账号权限数据异常，请刷新重试");
      }
      setAccess(snapshot);
      setUsers(data);
      select([]);
      setLoaded(true);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [setAccess,setLoaded, setLoading, setUsers]);

  useTabInitialEffect("AdminPage.initial", () => {
    fetchUsers();
  }, [], loaded);

  const handleApprove = async (id: string, wecomUserid: string) => {
    setWriting(count => count + 1);
    try {
      await api.post(`/api/admin/users/${id}/approve`, { wecomUserid });
      setApprovalTargetId(null);
      message.success("已通过审核");
      fetchUsers();
    } catch (err) {
      message.error((err as Error).message);
    } finally { setWriting(count => count - 1); }
  };

  const handleRecoveryReview = async (record: User, approve: boolean) => {
    if (!record.passwordResetRequest) return;
    setReviewingId(record.id);
    try {
      await api.post(`/api/admin/users/${record.id}/password-recovery/review`, { requestId: record.passwordResetRequest.id, approve });
      message.success(approve ? "已通过，新密码已生效" : "已驳回，原密码保持有效");
      await fetchUsers();
    } catch (err) {
      message.error((err as Error).message);
      await fetchUsers();
    } finally {
      setReviewingId(null);
    }
  };

  const handleReject = async (id: string) => {
    setWriting(count => count + 1);
    try {
      await api.post(`/api/admin/users/${id}/reject`);
      message.success("已驳回");
      fetchUsers();
    } catch (err) {
      message.error((err as Error).message);
    } finally { setWriting(count => count - 1); }
  };

  const handleDisable = async (id: string) => {
    setWriting(count => count + 1);
    try {
      await api.post(`/api/admin/users/${id}/disable`);
      setUsers(current => current.map(user => user.id === id ? { ...user, status: "disabled", passwordResetRequest: undefined } : user));
      message.success("账号已停用");
      await fetchUsers();
    } catch (err) {
      message.error((err as Error).message);
    } finally { setWriting(count => count - 1); }
  };

  const openResetModal = (user: User) => {
    setResetDirty(false);
    resetForm.resetFields();
    setResetTarget(user);
  };

  const handleResetPassword = async () => {
    if (!resetTarget) return;
    const values = await resetForm.validateFields();
    if (values.newPassword !== values.confirmPassword) {
      resetForm.setFields([{ name: "confirmPassword", errors: ["两次输入的密码不一致"] }]);
      return;
    }
    setResetting(true);
    try {
      await api.post(`/api/admin/users/${resetTarget.id}/reset-password`, { newPassword: values.newPassword });
      message.success("密码已重置");
      setResetDirty(false);
      setResetTarget(null);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setResetting(false);
    }
  };

  const saveRole = async () => {
    if (!roleTarget || writing) return;
    if (nextRole === "super_admin" && !confirmSuper) {
      setConfirmSuper(true);
      return;
    }
    setWriting(count => count + 1);
    try {
      await api.put(`/api/admin/users/${encodeURIComponent(roleTarget.id)}/role`, {
        expectedRole: accountRole(roleTarget), role: nextRole, confirmSuper,
      });
      setRoleTarget(undefined);
      message.success("角色已更新，该用户需重新登录");
      await fetchUsers();
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setWriting(count => count - 1);
    }
  };

  const columns: TableColumnsType<User> = [
    { title: "姓名", dataIndex: "name", key: "name" },
    { title: "用户名", dataIndex: "username", key: "username" },
    {title:'部门',key:'department',render:(_,u)=>accounts.get(u.id)?.department||'—'},
    {title:'手动加入的组',key:'groups',render:(_,u)=>access.groups.filter(g=>accounts.get(u.id)?.access?.groups.includes(g.id)).map(g=><Tag key={g.id}>{g.name}</Tag>)},
    {
      title: "角色",
      dataIndex: "role",
      key: "role",
      width: superAdmin ? 200 : 130,
      render: (_, record) => (
        <div className={styles.permissionRow}>
          <Tag color={record.role === "admin" ? "red" : accountRole(record) === "manager" ? "blue" : undefined}>
            {roleLabels[accountRole(record)]}
          </Tag>
          {superAdmin && record.status === "active" && record.id !== ownId && (
            <Button type="link" size="small" onClick={() => {
              setRoleTarget(record);
              setNextRole(accountRole(record));
              setConfirmSuper(false);
            }}>设置角色</Button>
          )}
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      render: (status: User["status"]) => (
        <Tag color={status === "active" ? "green" : status === "pending" ? "orange" : undefined}>
          {{ active: "已激活", pending: "待审核", disabled: "已停用" }[status]}
        </Tag>
      ),
    },
    {
      title: "权限配置",
      key: "permissions",
      width: 230,
      render: (_: React.Key, record: User) => {
        if (record.status === "disabled") return <Tag>已保留</Tag>;
        if (record.role === "admin") return <Tag color="red">全部权限</Tag>;
        if (record.status !== "active") return <Tag>待审核</Tag>;
        const keys=expanded(accounts.get(record.id)?.permissions??record.permissions);
        const labels=accessRows.filter(r=>keys.includes(r.key)).map(r=>r.label);
        return <div className={styles.permissionRow}>
          <Tooltip title={labels.join("、")||"未配置"}><Tag color="blue">{labels.length} 项</Tag></Tooltip>
          {eligible(record)&&<Button type="link" size="small" onClick={()=>setEdit({kind:'personal',ids:[record.id],changes:{}})}>配置权限</Button>}
        </div>;
      },
    },
    {
      title: "密码找回申请",
      key: "passwordRecovery",
      width: 210,
      render: (_: React.Key, record: User) => eligible(record) && record.passwordResetRequest ? (
        <div className={styles.recoveryCell}>
          <Tag color="orange">待审核</Tag>
          <span>{new Date(record.passwordResetRequest.requestedAt).toLocaleString("zh-CN", { hour12: false })}</span>
          <div className={styles.actionRow}>
            <Popconfirm title={`确认已核实 ${record.name}（${record.username}）本人申请？`} description="通过后申请中的新密码生效，旧登录会话失效。" okText="确认通过" cancelText="取消" onConfirm={() => handleRecoveryReview(record, true)}>
              <Button size="small" type="primary" disabled={reviewingId !== null}>通过</Button>
            </Popconfirm>
            <Popconfirm title="驳回此密码找回申请？原密码继续有效。" okText="确认驳回" cancelText="取消" onConfirm={() => handleRecoveryReview(record, false)}>
              <Button size="small" danger disabled={reviewingId !== null}>驳回</Button>
            </Popconfirm>
          </div>
        </div>
      ) : "—",
    },
    {
      title: "操作",
      key: "action",
      render: (_: React.Key, record: User) => {
        if (record.status === "disabled" || !canManageAccount(actor, record)) return null;
        return (
          <div className={styles.actionRow}>
            {record.role !== "admin" && (record.status === "pending" ? (
              <>
                <Button type="link" size="small" onClick={() => setApprovalTargetId(record.id)}>通过</Button>
                <Popconfirm
                  title="确认驳回该用户的注册申请？此操作不可撤销。"
                  onConfirm={() => handleReject(record.id)}
                >
                  <Button type="link" danger size="small">
                    驳回
                  </Button>
                </Popconfirm>
              </>
            ) : (
              <Button type="link" size="small" onClick={() => openResetModal(record)}>
                重置密码
              </Button>
            ))}
            {record.id !== ownId && <Popconfirm
              title={`确认停用 ${record.name}（${record.username}）？`}
              description={`${roleLabels[accountRole(record)]}账号，停用后已有会话将失效。`}
              okText="确认停用" cancelText="取消" onConfirm={() => handleDisable(record.id)}
            >
              <Button type="link" size="small" danger disabled={writing > 0}>停用</Button>
            </Popconfirm>}
          </div>
        );
      },
    },
  ];

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        {(dept || group || query) && (
          <Button icon={<ArrowLeftOutlined />} onClick={() => showUsers()}>返回全部用户</Button>
        )}
        <Title level={4}>
          {dept || current ? [dept, current?.name].filter(Boolean).join(" / ") + "（" + filtered.length + " 人）" : "用户管理"}
        </Title>
        {users.some(user => user.status === "active" && user.passwordResetRequest) && <Tag color="orange">{users.filter(user => user.status === "active" && user.passwordResetRequest).length} 条密码找回待审核</Tag>}
        <Button size="small" loading={loading} onClick={() => void fetchUsers()}>刷新</Button>
      </div>
      <div className={styles.header}>
        <Input className={styles.filter} placeholder="姓名或用户名" allowClear value={query} onChange={e=>{search(e.target.value);select([])}}/>
        <Select className={styles.filter} placeholder="全部部门" allowClear value={dept} onChange={v=>{setDept(v);select([])}}
          options={[...new Set(access.users.map(u=>u.department).filter(Boolean))].map(value=>({value,label:value}))}/>
        <Select className={styles.filter} placeholder="手动加入的组" allowClear value={group} onChange={v=>{setGroup(v);select([])}}
          options={access.groups.filter(g=>access.users.some(u=>u.access?.groups.includes(g.id))||!g.department).map(g=>({value:g.id,label:g.name}))}/>
        <Button onClick={()=>showGroups(true)}>权限组管理</Button>
        {canManage&&preset&&<Button onClick={()=>setEdit({kind:'group',groupId:preset.id,name:preset.name,permissions:preset.permissions})}>编辑部门默认权限</Button>}
        {canManage&&current&&<Button onClick={()=>setEdit({kind:'group',groupId:current.id,name:current.name,permissions:current.permissions})}>编辑组权限</Button>}
      </div>
      {dept && (
        <div className={styles.header}>
          <Typography.Text type="secondary">部门成员按在职花名册自动同步，调岗不改变已有权限。</Typography.Text>
          <Popover
            trigger="click"
            title="如何添加成员"
            content={<div className={styles.memberHelp}>
              确认员工在花名册中属于{dept}、在职且账号已启用，再刷新用户列表。
              如果重名或姓名不一致，请管理员在「组织架构 → 核对企微通讯录与平台账号」中关联账号。
              「加入权限组」用于授权，不会变更部门。
            </div>}
          >
            <Button type="link" size="small">如何添加成员</Button>
          </Popover>
        </div>
      )}
      {current && !current.department && canManage && (
        <div className={styles.header}>
          <Typography.Text type="secondary">添加成员请返回全部用户，勾选人员后点击「加入权限组」。移除成员可直接在下方勾选。</Typography.Text>
        </div>
      )}
      {canManage&&<div className={styles.header}>
        已选 {ids.length} 人
        {preset&&<Button disabled={!ids.length} onClick={()=>setEdit({kind:'applyDepartment',ids,groupId:preset.id})}>应用{preset.department}默认权限</Button>}
        <Button type="primary" disabled={!ids.length} onClick={()=>setEdit({kind:'personal',ids,changes:{}})}>批量设置权限</Button>
        <Button disabled={!ids.length||!access.groups.length} onClick={()=>setEdit({kind:'join',ids,groupId:group??''})}>加入权限组</Button>
        <Button disabled={!ids.length||!access.groups.length} onClick={()=>setEdit({kind:'leave',ids,groupId:group??''})}>移出权限组</Button>
      </div>}
      <ResponsiveTable<User>
        rowSelection={canManage?{selectedRowKeys:ids,onChange:keys=>select(keys.map(String)),getCheckboxProps:u=>({disabled:!eligible(u)})}:undefined}
        fitViewport
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={false}
        minWidth={1370}
      />
      {superAdmin && roleTarget && <Modal
        open
        title={confirmSuper ? "确认授予超级管理员权限" : "设置角色"}
        getContainer={tab.container ?? undefined}
        okText={confirmSuper ? "确认授予全部权限" : nextRole === "super_admin" ? "下一步" : "确认保存"}
        okButtonProps={{ danger: confirmSuper, disabled: nextRole === accountRole(roleTarget) }}
        confirmLoading={writing > 0}
        cancelText={confirmSuper ? "返回调整" : "取消"}
        onCancel={() => { if (!writing) { if (confirmSuper) setConfirmSuper(false); else setRoleTarget(undefined); } }}
        onOk={saveRole}
      >
        <Typography.Paragraph>{roleTarget.name}（{roleTarget.username}） · 当前为{roleLabels[accountRole(roleTarget)]}</Typography.Paragraph>
        {confirmSuper ? (
          <Typography.Paragraph type="danger">此账号将获得全部业务数据、系统设置和任命管理员的权限。</Typography.Paragraph>
        ) : (
          <Radio.Group aria-label="选择角色" value={nextRole} onChange={event => setNextRole(event.target.value)}
            options={Object.entries(roleLabels).map(([value, label]) => ({value, label}))} />
        )}
        <p>{nextRole === "manager" ? "可管理普通账号、重置密码和配置权限组。业务权限单独设置。" :
          nextRole === "user" ? "仅保留该账号的业务授权。" : "超级管理员可以管理所有账号。"}</p>
        <Typography.Text type="secondary">保存后该用户需要重新登录，未处理的密码找回申请将失效。</Typography.Text>
      </Modal>}
      {approvalUser && <UserRegistrationReviewModal key={approvalUser.id} user={approvalUser} busy={writing > 0}
        onClose={() => setApprovalTargetId(null)} onApprove={value => void handleApprove(approvalUser.id, value)} />}
      {groupsOpen&&!edit&&<PermissionGroups state={access} admin={canManage} close={()=>showGroups(false)} back={()=>showUsers()}
        members={id=>{
          const department=access.groups.find(g=>g.id===id)?.department;
          showUsers(department, department ? undefined : id);
        }}
        configure={g=>setEdit({kind:'group',groupId:g?.id,name:g?.name??'',permissions:g?.permissions??[]})}/>}
      {edit&&<AccessEditor state={access} edit={edit} close={()=>setEdit(undefined)} saved={()=>{setEdit(undefined);void fetchUsers()}}/>}
      <Modal
        getContainer={tab.container ?? undefined}
        title={`重置密码：${resetTarget?.name || ""}`}
        open={!!resetTarget}
        confirmLoading={resetting}
        onOk={handleResetPassword}
        onCancel={() => setResetTarget(null)}
        okText="确认重置"
        cancelText="取消"
      >
        <Form onValuesChange={() => setResetDirty(true)} form={resetForm} layout="vertical">
          <Form.Item
            name="newPassword"
            label="新密码"
            rules={[
              { required: true, message: "请输入新密码" },
              { min: 6, message: "密码至少 6 位" },
              { pattern: /^(?=.*[a-zA-Z])(?=.*\d)/, message: "需同时包含字母和数字" },
            ]}
          >
            <Input.Password placeholder="新密码" />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="确认密码"
            rules={[{ required: true, message: "请确认新密码" }]}
          >
            <Input.Password placeholder="确认密码" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
