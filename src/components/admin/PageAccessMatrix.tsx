import { useId, useState } from "react";
import { Button, Checkbox, Radio, Tooltip } from "antd";
import { accessRows, effective, personal, personalChanges } from "../../../server/shared/access.ts";
import type { AccessEdit, AccessState, Choice, AccessRow } from "../../../server/shared/access.ts";
import { assemblySchedulingAvailable } from "../../lib/navigation";
import styles from "./AccessEditor.module.css";

type Edit = Extract<AccessEdit, { kind: "group" | "personal" }>;
type Props = {
  edit: Edit;
  targets: AccessState["users"];
  groups: AccessState["groups"];
  change: (edit: Edit) => void;
};
const parent = new Map(accessRows.map((row) => [row.key, row.parent]));
const actionsFor = (page: string) =>
  accessRows.filter((r) => r.parent === page || (r.parent && parent.get(r.parent) === page));
const pageOptions = [
  { label: "禁止", value: "deny" },
  { label: "允许", value: "allow" },
];

export function PageAccessMatrix({ edit, targets, groups, change }: Props) {
  const matrixId = useId();
  const [active, setActive] = useState("报价与成本");
  const pages = accessRows.filter((r) => !r.parent && (r.key !== "schedule" || assemblySchedulingAvailable));
  const modules = [...new Set(pages.map((row) => row.module))];
  const visible = pages.filter((page) => page.module === active);
  const counts = new Map<string, number>();
  const values =
    edit.kind === "group"
      ? [effective({ allow: edit.permissions, deny: [], groups: [] }, [])]
      : targets.map((u) => effective(personalChanges(u, edit.changes), groups));
  for (const keys of values) for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  const enabled = (key: string) => counts.get(key) === values.length;
  const mixed = (key: string) => !!counts.get(key) && !enabled(key);
  const source = (key: string) => {
    if (edit.kind !== "personal") return "";
    if (mixed(key)) return (counts.get(key) ?? 0) + " / " + targets.length + " 人允许";
    if (targets.length !== 1) return "";
    if (edit.changes[key]) return edit.changes[key] === "inherit" ? "按组设置" : "待保存";
    const a = personal(targets[0]);
    if (a.deny.includes(key)) return "个人禁止";
    if (a.allow.includes(key)) return "个人允许";
    if (a.departmentPermissions?.includes(key)) return "已应用的部门权限";
    return groups
      .filter((g) => a.groups.includes(g.id) && g.permissions.includes(key))
      .map((g) => g.name)
      .join("、");
  };
  function apply(keys: string[], allow: boolean) {
    if (edit.kind === "group") {
      const permissions = new Set(edit.permissions);
      for (const key of keys) {
        if (allow) permissions.add(key);
        else {
          permissions.delete(key);
          for (const child of actionsFor(key)) permissions.delete(child.key);
        }
      }
      change({ ...edit, permissions: [...permissions] });
    } else {
      const changes = { ...edit.changes };
      for (const key of keys) {
        changes[key] = allow ? "allow" : "deny";
      }
      change({ ...edit, changes });
    }
  }
  function sensitive(page: AccessRow) {
    const actions = actionsFor(page.key);
    if (!actions.length) return <span className={styles.note}>—</span>;
    return (
      <div className={styles.checks}>
        {actions.map((row) => {
          const blocked = !enabled(row.parent!);
          return (
            <Tooltip
              key={row.key}
              title={blocked ? "先允许" + accessRows.find((r) => r.key === row.parent)?.label : source(row.key)}
            >
              <Checkbox
                disabled={blocked}
                checked={enabled(row.key)}
                indeterminate={mixed(row.key)}
                onChange={(e) => apply([row.key], e.target.checked)}
              >
                {row.label.replace(page.label, "") || row.label}
              </Checkbox>
            </Tooltip>
          );
        })}
      </div>
    );
  }
  const canRestore = edit.kind === "personal" && targets.length === 1 && personal(targets[0]).groups.length > 0;
  const normal = visible.filter((p) => !p.sensitive).map((p) => p.key);
  return (
    <>
      <div className={styles.summary}>
        <span>允许页面后即可用普通功能，敏感操作需单独勾选。</span>
        {canRestore && edit.kind === "personal" && (
          <Button
            size="small"
            onClick={() => {
              const changes: Record<string, Choice> = {};
              const a = personal(targets[0]);
              for (const { key } of accessRows)
                if (!key.startsWith("access_") && (a.allow.includes(key) || a.deny.includes(key)))
                  changes[key] = "inherit";
              change({ ...edit, changes });
            }}
          >
            恢复组权限
          </Button>
        )}
      </div>
      <div className={styles.layout}>
        <nav className={styles.nav} aria-label="权限模块">
          {modules.map((name) => {
            const list = pages.filter((p) => p.module === name);
            return (
              <button key={name} type="button" aria-pressed={active === name} onClick={() => setActive(name)}>
                {name}
                <small>
                  {list.filter((p) => enabled(p.key)).length}/{list.length}
                </small>
              </button>
            );
          })}
        </nav>
        <section className={styles.section}>
          <div className={styles.heading}>
            <strong>{active}</strong>
            {normal.length > 0 && (
              <Button size="small" type="link" onClick={() => apply(normal, true)}>
                允许全部普通页面
              </Button>
            )}
          </div>
          <div className={styles.columns}>
            <span>页面名称</span>
            <span>页面访问</span>
            <span>敏感操作</span>
          </div>
          {visible.map((page) => (
            <div key={page.key} className={styles.page}>
              <div>
                <strong>{page.label}</strong>
                {source(page.key) && <div className={styles.note}>{source(page.key)}</div>}
              </div>
              <Radio.Group
                name={matrixId + "-" + page.key}
                className={!mixed(page.key) && !enabled(page.key) ? styles.denied : undefined}
                aria-label={page.label}
                optionType="button"
                buttonStyle="solid"
                options={pageOptions}
                value={mixed(page.key) ? null : enabled(page.key) ? "allow" : "deny"}
                onChange={(e) => apply([page.key], e.target.value === "allow")}
              />
              {sensitive(page)}
            </div>
          ))}
        </section>
      </div>
      {edit.kind === "personal" && targets.length > 1 && (
        <span className={styles.note}>只保存你点选的项目。未选中任一选项表示所选人员的权限不同。</span>
      )}
    </>
  );
}
