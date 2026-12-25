import {useTabBusy,useTabState,useTabInitialEffect,useTabPage} from "../../lib/tabPageContext";
import { useRef } from "react";
import { Button, Drawer, Empty, Pagination, Select, Spin, Tag } from "antd";
import { api } from "../../lib/api";
import type { StandardPendingReviewDrawerProps, StandardPendingReviewPage } from "../../types/standard";
import styles from "./StandardPendingReviewDrawer.module.css";

export function StandardPendingReviewDrawer({ open, category, scope, version, admin, onClose, onOpen }: StandardPendingReviewDrawerProps) {
  const tab=useTabPage();
  const [filter, setFilter] = useTabState(`standard:StandardPendingReviewDrawer:${category}:filter`,category);
  const [page, setPage] = useTabState(`standard:StandardPendingReviewDrawer:${category}:page`,1);
  const [retry, setRetry] = useTabState(`standard:StandardPendingReviewDrawer:${category}:retry`,0);
  const [snapshot, setSnapshot] = useTabState<{ scope: string; key: string; data?: StandardPendingReviewPage; error?: string } | null>(`standard:StandardPendingReviewDrawer:${category}:snapshot`,null);
  const currentRequest = useRef<AbortController | null>(null);
  const key = `${filter}:${page}:${version}:${retry}`;
  const completionQuery=JSON.stringify([open,scope,key,page,filter]);
  const [completedQuery,setCompletedQuery]=useTabState<string|null>(`standard:StandardPendingReviewDrawer:${category}:completion`,null);
  useTabInitialEffect(`StandardPendingReviewDrawer:load:${category}`, () => {
    setCompletedQuery(null);
    if (!open) return;
    const controller = new AbortController(); currentRequest.current = controller;
    const query = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (filter) query.set("category", filter);
    void api.get<StandardPendingReviewPage>(`/api/standards/pending-reviews?${query}`, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted && currentRequest.current === controller) {
        const lastPage = Math.max(1, Math.ceil(data.total / 20));
        if (page > lastPage) { setPage(lastPage); return; }
        setSnapshot({ scope, key, data });
        setCompletedQuery(completionQuery);
      }
    }).catch(error => {
      if (!controller.signal.aborted && currentRequest.current === controller) { setSnapshot({ scope, key, error: error instanceof Error ? error.message : "加载失败" }); setCompletedQuery(completionQuery); }
    });
    return () => controller.abort();
  }, [open, scope, key, page, filter], completedQuery===completionQuery);
  useTabBusy(open && !(snapshot?.scope===scope&&snapshot.key===key));
  const current = snapshot?.scope === scope && snapshot.key === key ? snapshot : null;
  const options = snapshot?.scope === scope ? snapshot.data?.categories ?? [] : [];
  return <Drawer getContainer={tab.container ?? undefined} open={open} onClose={onClose} title={admin ? "全部待审事项" : "我的待审事项"} size="min(720px, 100vw)" className={styles.drawer}>
    <div className={styles.toolbar}>
      <Select aria-label="待审分类" value={filter} className={styles.filter} onChange={value => { setFilter(value); setPage(1); }}
        options={[{ value: "", label: "全部分类" }, ...options.map(item => ({ value: item.categoryKey, label: `${item.categoryName}（${item.total}）` }))]} />
      <span>{current?.data ? `当前 ${current.data.total} 项 · 全部 ${current.data.overallTotal} 项` : "加载中…"}</span>
    </div>
    <div className={styles.list}>
      {current?.error ? <div role="alert">待审清单加载失败 <Button onClick={() => setRetry(value => value + 1)}>重试</Button></div>
        : <Spin spinning={!current}>
          {current?.data?.data.length ? <ul aria-label="待审事项" className={styles.items}>
            {current.data.data.map(item => <li key={item.taskId} className={styles.item}>
              <div className={styles.meta}>
                <div className={styles.title}>
                  <Tag color={item.kind === "retirement" ? "orange" : "blue"}>{item.kind === "retirement" ? "停用申请" : "标准审核"}</Tag>
                  <strong>{item.serialNo}</strong><span>{item.categoryName}</span>
                </div>
                <div className={styles.description}>
                  <span>{item.customer} · {item.model}</span>{admin && <span>审核人：{item.reviewerName}</span>}
                  <span>提交于：{new Date(item.submittedAt).toLocaleString("zh-CN", { hour12: false })}</span>
                </div>
              </div>
              <Button size="small" type="primary" onClick={() => onOpen(item)}>查看 / 处理</Button>
            </li>)}
          </ul> : current ? <Empty description="暂无待审事项" /> : null}
        </Spin>}
    </div>
    <Pagination current={page} pageSize={20} total={current?.data?.total ?? 0} showSizeChanger={false} onChange={setPage} size="small" />
  </Drawer>;
}
