import { lazy, Suspense, useState } from "react";
import { Button, Modal, Tooltip, Typography } from "antd";
import { QuestionCircleOutlined } from "@ant-design/icons";
import { useLocation } from "react-router-dom";
import { useAuthStore } from "../../lib/authStore";
import { getNavigationItem } from "../../lib/navigation";
import releases from "../../platformReleases.json" with { type: "json" };
import styles from "./Feedback.module.css";

const FeedbackDrawer = lazy(() => import("./FeedbackDrawer").then(module => ({ default: module.FeedbackDrawer })));

function versionLabel(version: string) {
  return "V" + version.replace(/^(\d+\.\d+)\.0$/, "$1");
}

export function FeedbackEntry({ collapsed }: { collapsed: boolean }) {
  const [showReleases, setShowReleases] = useState(false);
  const currentVersion = versionLabel(releases[0].version);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const user = useAuthStore(state => state.user);
  const location = useLocation();
  if (!user) return null;
  return <div className={collapsed ? styles.compactEntry : styles.entry}>
    <Tooltip title={collapsed ? "帮助和支持" : undefined} placement="right">
      <Button className={`${styles.entryButton} ${collapsed ? styles.collapsed : ""}`} type="text" icon={<QuestionCircleOutlined />} aria-label="帮助和支持" onClick={() => { setMounted(true); setOpen(true); }}>
        {!collapsed && "帮助和支持"}
      </Button>
    </Tooltip>
    <Button type="text" className={styles.version} aria-label={`查看版本更新记录 ${currentVersion}`}
      onClick={() => setShowReleases(true)}>{currentVersion}</Button>
    <Modal title="版本更新记录" open={showReleases} footer={null} onCancel={() => setShowReleases(false)}>
      {releases.map(release => <section key={release.version} className={styles.release}>
        <Typography.Title level={5}>{versionLabel(release.version)} · {release.title}</Typography.Title>
        <Typography.Text type="secondary">{release.date}</Typography.Text>
        {release.groups.map(group => <div key={group.label} className={styles.releaseGroup}>
          <Typography.Text strong>{group.label}</Typography.Text>
          <ul>{group.items.map(item => <li key={item}>{item}</li>)}</ul>
        </div>)}
      </section>)}
    </Modal>
    {mounted && <Suspense fallback={null}><FeedbackDrawer key={user.id} open={open} onClose={() => setOpen(false)}
      pagePath={location.pathname} pageTitle={getNavigationItem(location.pathname)?.title || "当前页面"} /></Suspense>}
  </div>;
}
