import { useEffect, useState } from "react";
import { App, Badge, Button, Drawer, Empty, Popover } from "antd";
import { BellOutlined, RightOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import { api, getToken, isApiError } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import { useIsMobile } from "../lib/useIsMobile";
import type { NotificationItem, WecomAcknowledgement } from "../types/notification";
import { DeliveryDetailModal } from "./DeliveryDetailModal";
import styles from "./NotificationBell.module.css";

function urgent(item: NotificationItem) {
  return item.type === "wecom_delivery" || item.overdue || item.title.includes("逾期");
}

function groupNotifications(items: NotificationItem[]) {
  const groups = new Map<string, NotificationItem[]>();
  for (const item of items) {
    const key = JSON.stringify([item.type, item.title]);
    const entries = groups.get(key);
    if (entries) entries.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups, ([key, rows]) => ({
    key, title: rows[0].title, rows, priority: rows.some(urgent),
  })).sort((a, b) => Number(b.priority) - Number(a.priority));
}

interface Actions {
  go: (link: string) => void;
  inspect: (item: NotificationItem) => void;
  acknowledge: (target: WecomAcknowledgement) => void;
  busy: boolean;
}

function Entries({ rows, go, inspect, acknowledge, busy }: Actions & { rows: NotificationItem[] }) {
  const [limit, setLimit] = useState(10);
  return <>
    {rows.slice(0, limit).map(item => <div key={item.id} className={styles.entry}>
      <div>{item.overdue && <strong className={styles.urgent}>已逾期 · </strong>}{item.description}</div>
      <div className={styles.meta}>
        <time>{item.time && new Date(item.time).toLocaleString("zh-CN", { hour12: false })}</time>
        <Button type="link" size="small" onClick={() => item.type === "wecom_delivery" ? inspect(item) : go(item.link)}>
          {item.type === "wecom_delivery" ? "查看失败详情" : "去处理"}
        </Button>
        {item.type === "wecom_delivery" && <Button size="small" disabled={busy}
          onClick={() => acknowledge({ id: item.id })}>已知晓</Button>}
      </div>
    </div>)}
    {rows.length > limit && <Button type="link" block onClick={() => setLimit(limit + 10)}>查看更多</Button>}
  </>;
}

function GroupPage({ first, ...actions }: Actions & { first: NotificationItem }) {
  const [requested, setOffset] = useState(0);
  const offset = Math.min(requested, Math.floor(((first.groupSize ?? 1) - 1) / 10) * 10);
  const [data, setData] = useState<NotificationItem[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ type: first.type, title: first.title, offset: String(offset) });
    void api.get<{ data: NotificationItem[] }>('/api/notifications?' + query, { signal: controller.signal })
      .then(res => { if (!controller.signal.aborted) { setData(res.data); setFailed(false); } })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [first, offset, retry]);
  const changePage = (next: number) => { setData(undefined); setOffset(next); };
  if (failed) return <Button onClick={() => { setFailed(false); setRetry(n => n + 1); }}>加载失败，点击重试</Button>;
  if (!data) return <span role="status">加载中…</span>;
  return <>
    {data.length ? <Entries rows={data} {...actions} /> : <span>暂无待处理通知</span>}
    {offset > 0 && <Button type="link" onClick={() => changePage(offset - 10)}>上一页</Button>}
    {offset + data.length < (first.groupSize ?? 0) && data.length === 10 &&
      <Button type="link" onClick={() => changePage(offset + 10)}>下一页</Button>}
  </>;
}

function NotificationGroup({ title, rows, priority, ...actions }: Actions & {
  title: string; rows: NotificationItem[]; priority: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = <strong className={priority ? styles.urgent : undefined}>{title}</strong>;
  const count = rows[0].groupSize ?? rows.length;
  if (count === 1) return <section className={styles.group}>
    {label}<Entries rows={rows} {...actions} />
  </section>;
  const through = Math.max(...rows.map(item => item.alertSequence ?? 0));
  return <section className={styles.group}>
    <div className={styles.groupHeader}>
      <button type="button" className={styles.toggle} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {label}<span className={styles.count}>{count}</span><RightOutlined rotate={expanded ? 90 : 0} />
      </button>
      {rows[0].type === "wecom_delivery" && through > 0 &&
        <Button size="small" type="link" disabled={actions.busy}
          onClick={() => actions.acknowledge({ title, through })}>全部知晓</Button>}
    </div>
    {expanded && (rows[0].groupSize ? <GroupPage first={rows[0]} {...actions} /> : <Entries rows={rows} {...actions} />)}
  </section>;
}

/**
 * 右上角通用通知铃铛：聚合各业务线的待审核/待办/提醒，点击跳转到对应页面。
 * 对所有登录用户可见，具体能看到哪些通知由后端按权限过滤。
 */
export function NotificationBell() {
  const navigate = useNavigate();
  const { notification, message } = App.useApp();
  const [saving, setSaving] = useState(false);
  const user = useAuthStore((state) => state.user);
  const token = getToken();
  const sessionKey = JSON.stringify([token, user?.id, user?.role, user?.status, user?.name, user?.username, user?.permissions]);
  const [snapshot, setSnapshot] = useState<{
    owner: typeof user; sessionKey: string; items: NotificationItem[]; total: number;
  } | null>(null);
  const current = snapshot?.owner === user && snapshot?.sessionKey === sessionKey ? snapshot : null;
  const items = current?.items ?? [];
  const total = current?.total ?? 0;
  const [selected, setSelected] = useState<{ item: NotificationItem; sessionKey: string }>();
  const inspect = (item: NotificationItem) => { setOpen(false); setSelected({ item, sessionKey }); };
  const [open, setOpen] = useState(false);
  const mobile = useIsMobile();
  const detailed = open && total > 20;
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let disposed = false;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    const cancel = () => { controller?.abort(); controller = null; };
    const clear = () => setSnapshot({ owner: null, sessionKey: "", items: [], total: 0 });
    const fetchNotifications = async () => {
      if (disposed || useAuthStore.getState().user !== user) return;
      if (getToken() !== token) { clear(); return; }
      if (!user || !token || document.visibilityState === "hidden" || controller) return;
      const request = new AbortController();
      controller = request;
      try {
        const res = await api.get<{ ok: boolean; data: NotificationItem[]; total: number }>(
          detailed ? "/api/notifications?groups=true" : "/api/notifications", { signal: request.signal },
        );
        if (disposed || request.signal.aborted || useAuthStore.getState().user !== user) return;
        if (getToken() !== token) { clear(); return; }
        setFailed(false);
        if (res.ok) setSnapshot({ owner: user, sessionKey, items: res.data, total: res.total });
      } catch (err) {
        if (!disposed && !request.signal.aborted) setFailed(true);
        if (!disposed && !request.signal.aborted && useAuthStore.getState().user === user
          && isApiError(err) && (err.status === 401 || err.status === 403)) clear();
      } finally {
        if (controller === request) controller = null;
      }
    };
    const updateVisibility = () => {
      clearInterval(timer);
      timer = undefined;
      if (getToken() !== token) clear();
      if (document.visibilityState === "hidden") { cancel(); return; }
      void fetchNotifications();
      timer = setInterval(() => void fetchNotifications(), 30_000);
    };
    document.addEventListener("visibilitychange", updateVisibility);
    window.addEventListener("storage", updateVisibility);
    updateVisibility();
    return () => {
      disposed = true;
      cancel();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", updateVisibility);
      window.removeEventListener("storage", updateVisibility);
    };
  }, [user, token, sessionKey, detailed, retry]);

  useEffect(() => {
    if (!user || !notification) return;
    const key = `teao:wecom-alerts-seen:${user.id}`;
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      const seen = Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
      const unseen = current?.items.filter(item => item.type === "wecom_delivery" && item.toast && !seen.includes(item.id));
      if (!unseen?.length) return;
      const first = unseen[0];
      localStorage.setItem(key, JSON.stringify([...seen, ...unseen.map(item => item.id)].slice(-200)));
      notification.warning({
        title: unseen.length === 1 ? first.title : `${unseen.length} 条企业微信推送需要核查`,
        description: unseen.length === 1 ? first.description : "请打开站内铃铛，查看每条通知的失败原因和处理入口。",
      });
    } catch { /* 浏览器禁用本地存储时，铃铛仍显示失败记录。 */ }
  }, [current, user, notification]);

  const go = (link: string) => {
    setOpen(false);
    navigate(link);
  };

  const acknowledge = async (target: WecomAcknowledgement) => {
    if (saving || getToken() !== token || useAuthStore.getState().user !== user) return;
    setSaving(true);
    try {
      await api.post("/api/notifications/wecom/acknowledge", target);
      setSelected(undefined);
      setRetry(n => n + 1);
    } catch {
      message.error("未能标记已知晓，请重试");
    } finally {
      setSaving(false);
    }
  };

  const title = total ? `通知中心 · 共 ${total} 条` : "通知中心";
  const content = <div className={styles.list} key={user?.id}>
    {failed && <Button block onClick={() => { setFailed(false); setRetry(n => n + 1); }}>加载失败，点击重试</Button>}
    {!failed && total > items.length && !items.some(item => item.groupSize) && <div role="status">正在加载全部通知…</div>}
    {!failed && !total && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无通知" />}
    {open && groupNotifications(items).map(({ key, ...group }) =>
      <NotificationGroup key={key} {...group} go={go} inspect={inspect} acknowledge={acknowledge}
        busy={saving || (total > items.length && !group.rows[0].groupSize)} />)}
  </div>;
  const bell = <Badge count={total} size="small" offset={[-2, 2]}>
    <Button type="text" aria-label="通知" icon={<BellOutlined />} onClick={mobile ? () => setOpen(true) : undefined} />
  </Badge>;
  const details = selected?.sessionKey === sessionKey && <DeliveryDetailModal item={selected.item} busy={saving}
    onClose={() => setSelected(undefined)} onAcknowledge={() => acknowledge({ id: selected.item.id })}
    onQueued={() => { setSelected(undefined); setRetry(n => n + 1); }}
    go={link => { setSelected(undefined); go(link); }} />;
  if (mobile) return <>
    {details}
    {bell}
    <Drawer placement="bottom" size="80dvh" title={title} open={open} onClose={() => setOpen(false)}
      classNames={{ body: styles.drawerBody }}>{content}</Drawer>
  </>;
  return <>{details}<Popover trigger="click" open={open} onOpenChange={setOpen} placement="bottomRight"
    title={title} content={<div className={styles.panel}>{content}</div>}>{bell}</Popover></>;
}
