import { Button, Modal, Table, Typography } from "antd";
import { accessRows } from "../../../server/shared/access.ts";
import type { AccessGroup, AccessState } from "../../../server/shared/access.ts";
import { useTabPage } from "../../lib/tabPageContext";

type Props = {
  state: AccessState;
  admin: boolean;
  close: () => void;
  back: () => void;
  members: (id: string) => void;
  configure: (group?: AccessGroup) => void;
};
export function PermissionGroups({ state, admin, close, back, members, configure }: Props) {
  const { container } = useTabPage();
  const memberCount = (group: AccessState["groups"][number]) =>
    state.users.filter((user) =>
      group.department ? user.department === group.department : user.access?.groups.includes(group.id),
    ).length;
  return (
    <Modal
      open
      title="权限组管理"
      width={760}
      getContainer={container ?? undefined}
      onCancel={close}
      footer={
        <>
          <Button onClick={back}>返回用户管理</Button>
          {admin && <Button type="primary" onClick={() => configure()}>新建权限组</Button>}
        </>
      }
    >
      <Typography.Paragraph type="secondary">
        部门人数来自在职花名册。点击人数查看账号，勾选后可应用部门默认权限。自动归类和调岗均保留已有权限。
      </Typography.Paragraph>
      <Table<AccessState["groups"][number]>
        rowKey="id"
        size="small"
        dataSource={state.groups}
        pagination={{ pageSize: 10, hideOnSinglePage: true }}
        locale={{ emptyText: "暂无权限组" }}
        columns={[
          {
            title: "部门 / 权限组",
            width: 155,
            render: (_, g) => (
              <Button type="link" onClick={() => members(g.id)}>
                {g.name}
              </Button>
            ),
          },
          {
            title: "成员",
            width: 92,
            render: (_, g) => (
              <Button type="link" onClick={() => members(g.id)}>
                {memberCount(g)} 人
              </Button>
            ),
          },
          {
            title: "默认权限",
            render: (_, g) => (
              <Typography.Paragraph ellipsis={{ rows: 2, expandable: true, symbol: "展开" }}>
                {accessRows
                  .filter((r) => g.permissions.includes(r.key))
                  .map((r) => r.label)
                  .join("、") || "暂无授权"}
              </Typography.Paragraph>
            ),
          },
          {
            title: "",
            width: admin ? 90 : 0,
            render: (_, g) =>
              admin && (
                <Button size="small" onClick={() => configure(g)}>
                  {g.department ? "编辑默认" : "编辑权限"}
                </Button>
              ),
          },
        ]}
      />
    </Modal>
  );
}
