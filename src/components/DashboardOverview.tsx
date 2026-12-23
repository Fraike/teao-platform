import { useEffect, useState, type ReactNode } from "react";
import { ArrowRightOutlined, ReloadOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { ChangeStateTag } from "./engineeringChange/ChangeStateTag";
import type { DashboardSummary } from "../types/dashboard";
import styles from "./DashboardOverview.module.css";

const count = new Intl.NumberFormat("zh-CN");
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

function Metrics({ values }: { values: [string, number | string][] }) {
  return <dl className={styles.metrics}>{values.map(([label, value]) => {
    const text = typeof value === "number" ? count.format(value) : value;
    return <div key={label}><dt>{label}</dt><dd title={text} data-long-value={text.length >= 9 || undefined}>{text}</dd></div>;
  })}</dl>;
}

interface CardProps {
  title: string;
  to: string;
  tone: "people" | "standards" | "engineering" | "production" | "quotes";
  children: ReactNode;
}

function OverviewCard({ title, to, tone, children }: CardProps) {
  return (
    <section className={`${styles.card} ${styles[tone]}`}>
      <div className={styles.cardHeading}>
        <h2>{title}</h2>
        <Link to={to} aria-label={`查看${title}`}>查看详情 <ArrowRightOutlined /></Link>
      </div>
      {children}
    </section>
  );
}

function ReportContent({ report }: { report: DashboardSummary["cards"]["assembly" | "injection"] }) {
  if (report === "unavailable") return <p className={styles.note}>暂不可用</p>;
  if (!report) return <p className={styles.note}>暂无日报</p>;
  const rate = report.rate === null ? "—" : percent.format(report.rate);
  const values: [string, number | string][] = "plan" in report
    ? [["实际产量", report.actual], ["计划量", report.plan], ["达成率", rate], ["不良数", report.defects]]
    : [["产量", report.actual], ["合格率", rate], ["不良数", report.defects]];
  return <>
    <p className={styles.note}>日报日期 <time dateTime={report.date}>{report.date}</time></p>
    <Metrics values={values} />
  </>;
}

export function DashboardOverview({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ revision: number; data: DashboardSummary | null; failed: boolean }>();
  const completedRevision = result?.revision;

  useEffect(() => {
    if (completedRevision === revision) return;
    const controller = new AbortController();
    // Let the development Strict Mode replay clean up before starting a request.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      try {
        const data = await api.get<DashboardSummary>("/api/dashboard/summary", { signal: controller.signal });
        if (typeof data?.period?.from !== "string" || typeof data.period.to !== "string"
          || !data.cards || typeof data.cards !== "object" || Array.isArray(data.cards)) {
          throw new Error("经营看板汇总响应格式无效");
        }
        if (!controller.signal.aborted) setResult({ revision, data, failed: false });
      } catch {
        if (!controller.signal.aborted) setResult(previous => ({ revision, data: previous?.data ?? null, failed: true }));
      }
    });
    return () => controller.abort();
  }, [revision, completedRevision]);

  const data = result?.data;
  const loading = completedRevision !== revision;
  const { hr, standards, engineeringChanges, assembly, injection, quotations } = data?.cards ?? {};
  return (
    <section className={styles.overview} aria-labelledby="overview-heading" aria-busy={loading}>
      <header className={styles.header}>
        <div>
          <h1 id="overview-heading">经营看板</h1>
          {data && <p className={styles.period}>本月 {data.period.from} 至 {data.period.to}（北京时间）</p>}
        </div>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => setRevision(value => value + 1)}>刷新</Button>
      </header>
      {children}
      {loading && !data && <p className={styles.note} role="status">正在加载概况…</p>}
      {result?.failed && <p className={styles.note} role="status">{data ? "刷新失败，当前显示上次读取的概况。" : "暂时无法加载概况，请刷新重试。"}</p>}
      {data && <>
        <div className={styles.primaryGrid}>
          {standards !== undefined && <OverviewCard title="产品标准" to="/product-standards" tone="standards">
            {standards === "unavailable" || !standards ? <p className={styles.note}>暂不可用</p> : <>
              <Metrics values={[["本月首次发布", standards.firstPublished], ["当前有效", standards.active]]} />
              {standards.recent.length > 0 ? (
                <ul className={styles.records} aria-label="最近首次发布的标准">
                  {standards.recent.slice(0, 3).map(item => <li key={item.id}>
                    <Link to={`/product-standards?${new URLSearchParams({ standardId: item.id })}`}>
                      <span className={styles.recordText}>
                        <strong title={item.customer?.trim()}>
                          {item.customer === undefined ? "客户信息暂不可用" : item.customer?.trim() || "未填写客户"}
                        </strong>
                        <span title={`${item.serialNo} · ${item.model || "—"}`}>{item.serialNo} · {item.model || "—"}</span>
                      </span>
                      <time dateTime={item.firstPublishedOn}>{item.firstPublishedOn}</time>
                    </Link>
                  </li>)}
                </ul>
              ) : <p className={styles.note}>暂无已发布的产品标准</p>}
            </>}
          </OverviewCard>}
          {engineeringChanges !== undefined && (
            <OverviewCard title="工程变更" to="/engineering-changes" tone="engineering">
              {engineeringChanges === "unavailable" ? <p className={styles.note}>暂不可用</p> : <>
                <Link className={styles.pendingLink} to="/engineering-changes">
                  <span>待我处理</span>
                  <strong>{count.format(engineeringChanges.pending)}</strong>
                  <ArrowRightOutlined />
                </Link>
                {engineeringChanges.recent.length ? (
                  <ul className={styles.records} aria-label="最近更新的工程变更">
                    {engineeringChanges.recent.map(item => <li key={item.id}>
                      <Link to={`/engineering-changes?${new URLSearchParams({ changeId: item.id })}`}>
                        <span className={styles.recordText}>
                          <strong>{item.title || "未填写标题"}</strong>
                          <span>{item.number}</span>
                        </span>
                        <ChangeStateTag status={item.status} />
                      </Link>
                    </li>)}
                  </ul>
                ) : <p className={styles.note}>暂无可查看的工程变更</p>}
              </>}
            </OverviewCard>
          )}
        </div>
        <div className={styles.grid}>
          {hr !== undefined && <OverviewCard title="人事" to="/employees" tone="people">
            {hr === "unavailable" ? <p className={styles.note}>暂不可用</p> :
              <Metrics values={[["当前在职", hr.active], ["本月入职", hr.joined], ["本月离职", hr.resigned]]} />}
          </OverviewCard>}
          {assembly !== undefined && <OverviewCard title="装配部日报" to="/production-entry" tone="production">
            <ReportContent report={assembly} />
          </OverviewCard>}
          {injection !== undefined && <OverviewCard title="注塑部日报" to="/production-entry-injection" tone="production">
            <ReportContent report={injection} />
          </OverviewCard>}
          {quotations !== undefined && <OverviewCard title="报价" to="/quotation-management" tone="quotes">
            {quotations === "unavailable" ? <p className={styles.note}>暂不可用</p> :
              <Metrics values={[["本月新增", quotations.total], ["国内报价", quotations.domestic], ["国际报价", quotations.international]]} />}
          </OverviewCard>}
        </div>
      </>}
    </section>
  );
}
