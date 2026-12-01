import {
  DatabaseOutlined, FileTextOutlined, FormOutlined, ReadOutlined, TeamOutlined, ToolOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { DashboardOverview } from "../components/DashboardOverview";
import { useAuthStore } from "../lib/authStore";
import { getVisibleNavigationItems } from "../lib/navigation";
import { useTabPageAdapter } from "../lib/tabPageContext";
import styles from "./Dashboard.module.css";

const shortcuts = [
  { to: "/materials", label: "查商品资料", Icon: DatabaseOutlined },
  { to: "/engineering-changes", label: "处理工程变更", Icon: ToolOutlined },
  { to: "/production-entry", label: "录入装配日报", Icon: FormOutlined },
  { to: "/production-entry-injection", label: "录入注塑日报", Icon: FormOutlined },
  { to: "/quotation", label: "新建国内报价", Icon: FileTextOutlined },
  { to: "/employees", label: "管理员工", Icon: TeamOutlined },
  { to: "/product-standards", label: "查产品标准", Icon: ReadOutlined },
];

export function Dashboard() {
  useTabPageAdapter();
  const user = useAuthStore(state => state.user);
  if (!user) return null;
  const allowed = new Set(getVisibleNavigationItems(user).map(item => item.key));
  const visibleShortcuts = shortcuts.filter(item => allowed.has(item.to)).slice(0, 5);

  return (
    <div className={styles.container}>
      <DashboardOverview key={JSON.stringify([user.id, user.username, user.role, user.permissions])}>
        <nav className={styles.shortcuts} aria-label="快捷操作">
          <h2>快捷操作</h2>
          <ul>
            {visibleShortcuts.map(({ to, label, Icon }) => (
              <li key={to}><Link to={to}><Icon aria-hidden="true" />{label}</Link></li>
            ))}
          </ul>
        </nav>
      </DashboardOverview>
    </div>
  );
}
