import { PageAccessMatrix } from "./PageAccessMatrix";
import { useState } from "react";
import { Alert, Button, Drawer, Input, Modal, Select, Space, message } from "antd";
import { accessRows, accountRole } from "../../../server/shared/access.ts";
import type { AccessEdit, AccessState } from "../../../server/shared/access.ts";
import { useAuthStore } from "../../lib/authStore";
import { api } from "../../lib/api";
import { useTabBusy, useTabPage } from "../../lib/tabPageContext";
import styles from "./AccessEditor.module.css";

type Impact = {
  id: string;
  name: string;
  username: string;
  taken: string[];
  added: string[];
  removed: string[];
  kept: string[];
};
type Props = { state: AccessState; edit: AccessEdit; close: () => void; saved: () => void };
const labels = new Map(accessRows.map((r) => [r.key, r.label]));
const describe = (keys: string[]) => keys.map((k) => labels.get(k) ?? k).join("、");
const titles = {
  applyDepartment: "应用部门默认权限",
  group: "权限组配置",
  personal: "设置个人权限",
  join: "加入权限组",
  leave: "移出权限组",
};
const labelsForChoice = { allow: "允许", deny: "禁止", inherit: "恢复组权限" };

export function AccessEditor({ state, edit: initial, close, saved }: Props) {
  const [edit, setEdit] = useState(initial);
  const [preview, setPreview] = useState<Impact[]>();
  const [busy, setBusy] = useState(false);
  const { container } = useTabPage();
  useTabBusy(busy);
  const targets = state.users.filter((u) =>
    edit.kind === "group" ? edit.groupId && u.access?.groups.includes(edit.groupId) : edit.ids.includes(u.id),
  );
  const group = edit.kind === "group";
  const manager = useAuthStore(state => accountRole(state.user) === "manager");
  const protectedGroup = group && manager && targets.some(user => accountRole(user) !== "user");
  const department = group ? state.groups.find((g) => g.id === edit.groupId)?.department : undefined;
  const valid = group
    ? !protectedGroup && !!edit.name.trim()
    : edit.kind === "personal"
      ? Object.keys(edit.changes).length > 0
      : !!edit.groupId;
  const submit = async (save: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const body = { edit, revision: state.revision };
      if (save) {
        await api.put("/api/admin/access", body);
        message.success("已保存权限配置");
        saved();
      } else setPreview((await api.post<{ impact: Impact[] }>("/api/admin/access/preview", body)).impact);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open
      size={group || edit.kind === "personal" ? 940 : 540}
      getContainer={container ?? undefined}
      title={edit.kind === "personal" && targets.length > 1 ? "批量设置权限" : titles[edit.kind]}
      onClose={close}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
      extra={
        <Space>
          <Button disabled={busy} onClick={close}>
            返回上一步
          </Button>
          <Button type="primary" disabled={!valid} loading={busy} onClick={() => void submit(false)}>
            预览变更
          </Button>
        </Space>
      }
    >
      <div className={styles.body}>
        {group ? (
          <div className={styles.identity}>
            <span>权限组</span>
            <Input
              placeholder="权限组名称"
              maxLength={50}
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
            <span>
              {department
                ? "部门 " + state.users.filter((u) => u.department === department).length
                : "成员 " + targets.length}{" "}
              人
            </span>
          </div>
        ) : (
          <div>
            涉及 {targets.length} 人{" "}
            {targets
              .slice(0, 6)
              .map((u) => u.name)
              .join("、")}
            {targets.length > 6 ? "…" : ""}
          </div>
        )}
        {protectedGroup && (
          <Alert type="warning" title="该组有管理员手动加入，修改会影响管理员权限，请由超级管理员处理。" />
        )}
        {department && (
          <Alert
            title={`新注册账号使用此默认权限。自动归类的账号保持原权限。${targets.length ? "手动加入该组的 " + targets.length + " 人会同步更新。" : ""}`}
          />
        )}
        {edit.kind === "applyDepartment" && (
          <>
            <Alert title="替换所选人员上次应用的部门权限，保留原个人授权、禁止项和手动加入的组。请预览后确认。" />
            <strong>{state.groups.find((g) => g.id === edit.groupId)?.name}</strong>
            {describe(state.groups.find((g) => g.id === edit.groupId)?.permissions ?? []) || "暂无默认权限"}
          </>
        )}
        {(edit.kind === "join" || edit.kind === "leave") && (
          <>
            <Select
              placeholder="选择权限组"
              value={edit.groupId || undefined}
              onChange={(groupId) => setEdit({ ...edit, groupId })}
              options={state.groups.map((g) => ({ value: g.id, label: g.name }))}
            />
            <Alert
              title={
                edit.kind === "join"
                  ? "重复的个人允许项将改由组管理，其他授权和个人禁止保留。"
                  : "退出后，组接管的个人权限不会自动恢复。其他来源仍有效。"
              }
            />
            {describe(state.groups.find((g) => g.id === edit.groupId)?.permissions ?? [])}
          </>
        )}
        {(edit.kind === "group" || edit.kind === "personal") && (
          <PageAccessMatrix edit={edit} targets={targets} groups={state.groups} change={setEdit} />
        )}
      </div>
      <Modal
        getContainer={container ?? undefined}
        open={!!preview}
        title={"确认变更 · " + (preview?.length ?? 0) + " 人"}
        confirmLoading={busy}
        onCancel={() => {
          if (!busy) setPreview(undefined);
        }}
        onOk={() => void submit(true)}
        okText="确认保存"
        cancelText="返回调整"
      >
        {(edit.kind === "join" || edit.kind === "leave" || edit.kind === "applyDepartment") && (
          <p>
            {titles[edit.kind]} · {state.groups.find((g) => g.id === edit.groupId)?.name}
          </p>
        )}
        {group && (
          <p>
            {edit.name} · {describe(edit.permissions) || "空权限组"}
          </p>
        )}
        {edit.kind === "personal" && (
          <p>
            {Object.entries(edit.changes)
              .map(([k, v]) => labels.get(k) + " → " + labelsForChoice[v])
              .join("、")}
          </p>
        )}
        <div className={styles.impact}>
          {preview?.map((i) => (
            <div key={i.id} className={styles.row}>
              <Space orientation="vertical" size={2}>
                <strong>
                  {i.name} · {i.username}
                </strong>
                {!!i.taken.length && <div>组接管 · {describe(i.taken)}</div>}
                {!!i.added.length && <div>新增 · {describe(i.added)}</div>}
                {!!i.removed.length && <div>收回 · {describe(i.removed)}</div>}
                {!i.added.length && !i.removed.length && <div>没有新增或收回权限</div>}
                {!!i.kept.length && (
                  <details>
                    <summary>保留访问 {i.kept.length} 项</summary>
                    {describe(i.kept)}
                  </details>
                )}
              </Space>
            </div>
          ))}
        </div>
      </Modal>
    </Drawer>
  );
}
