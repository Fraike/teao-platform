import { AiAssistant } from './components/AiAssistant';
import { ENGINEERING_CHANGE_PERMISSION } from '../server/shared/engineering-change-content.ts';
import { INVENTORY_COUNT_PATH, STOCK_PATH, STOCK_PERMISSION, INVENTORY_COUNT_PERMISSION } from "../server/shared/inventory-count-access.ts";
import { SAMPLE_ACCESS, SAMPLE_PATH } from '../server/shared/sample-access.ts';
import {lazyWithFallback as lazy} from './lib/lazyWithFallback';
import type {Location} from 'react-router-dom';
import {TabPageHost} from './components/TabPageHost';
import {guardTabClose,disposeTabPage,getTabPage} from './lib/tabPageCache';
import {api} from './lib/api';
import {productPdfResources} from './lib/productPdfResources';
import { useState, useEffect, useContext, Suspense, useMemo } from "react";
import { BrowserRouter, Routes, Route, Link, useLocation, useNavigate, UNSAFE_LocationContext } from "react-router-dom";
import { App as AntApp, Layout, Menu, Typography, Button, Drawer, Dropdown, Modal, Select, Tabs, Tooltip, Space } from "antd";
import {
  HomeOutlined,
  UserOutlined,
  LogoutOutlined,
  SettingOutlined,
  TeamOutlined,
  ShopOutlined,
  ToolOutlined,
  AppstoreOutlined,
  DatabaseOutlined,
  ReadOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from "@ant-design/icons";
import { useIsMobile } from "./lib/useIsMobile";
import { AuthGuard } from "./components/AuthGuard";
import { useAuthStore } from "./lib/authStore";
import { MAX_OPEN_TABS, useTabStore } from "./lib/tabStore";
import { AdminPasswordModal } from "./components/AdminPasswordModal";
import { NotificationBell } from "./components/NotificationBell";
import { AppLocaleProvider } from "./components/AppLocaleProvider";
import { FeedbackEntry } from "./components/feedback/FeedbackEntry";
import { getNavigationItem, getVisibleMenuItems, NAVIGATION_GROUPS } from "./lib/navigation";
import { CUSTOMER_ACCOUNT_PATH, CUSTOMER_ACCOUNT_PERMISSION } from "./lib/customerSystemAccount";
import { getSidebarLayout } from "./lib/sidebarLayout";
import styles from "./App.module.css";
import "./components/PageLoader.css";

// ---- public pages (no header) ----
const LoginPage = lazy<Record<string,never>>(() => import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy<Record<string,never>>(() => import("./pages/RegisterPage").then((m) => ({ default: m.RegisterPage })));

// ---- protected pages ----
const Dashboard = lazy<Record<string,never>>(() => import("./pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const QuotationPage = lazy<{headerHeight:number}>(() => import("./pages/QuotationPage"));
const QuotationPageIntl = lazy<{headerHeight:number}>(() => import("./pages/QuotationPageIntl"));
const QuotationManagementPage = lazy<Record<string,never>>(() => import("./pages/QuotationManagementPage"));
const CostCalculatorPage = lazy<{headerHeight:number}>(() => import("./pages/CostCalculatorPage"));
const CustomerSystemAccountsPage = lazy<Record<string, never>>(() => import("./pages/CustomerSystemAccountsPage").then(m => ({ default: m.CustomerSystemAccountsPage })));
const ProcessCenter = lazy<Record<string,never>>(() => import("./pages/ProcessCenter"));
const AssemblySchedulingPage = import.meta.env?.DEV === true
  ? lazy<Record<string,never>>(() => import("./pages/AssemblySchedulingPage").then(m => ({default:m.AssemblySchedulingPage})))
  : null;
const ProductionReportPage = lazy<Record<string,never>>(() => import("./pages/ProductionReportPage").then((m) => ({ default: m.ProductionReportPage })));
const ProductionEntryPage = lazy<Record<string,never>>(() => import("./pages/ProductionEntryPage").then((m) => ({ default: m.ProductionEntryPage })));
const AutomationDataPage = lazy<Record<string, never>>(() => import("./pages/AutomationDataPage").then(m => ({ default: m.AutomationDataPage })));
const ProductionEntryInjectionPage = lazy<Record<string,never>>(() => import("./pages/ProductionEntryInjectionPage").then((m) => ({ default: m.ProductionEntryInjectionPage })));
const SystemSettingsPage = lazy<Record<string,never>>(() => import("./pages/SystemSettingsPage").then((m) => ({ default: m.SystemSettingsPage })));
const AdminPage = lazy<Record<string,never>>(() => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })));
const OrganizationPage = lazy<Record<string,never>>(() => import("./pages/OrganizationPage").then(m => ({ default: m.OrganizationPage })));
const EmployeePage = lazy<Record<string,never>>(() => import("./pages/EmployeePage").then((m) => ({ default: m.EmployeePage })));
const MaterialDataPage = lazy<Record<string,never>>(() => import("./pages/MaterialDataPage").then((m) => ({ default: m.MaterialDataPage })));
const MaterialDetailPage = lazy<Record<string,never>>(() => import("./pages/MaterialDetailPage").then((m) => ({ default: m.MaterialDetailPage })));
const CustomerDataPage = lazy<Record<string,never>>(() => import("./pages/CustomerDataPage").then((m) => ({ default: m.CustomerDataPage })));
const SupplierDataPage = lazy<Record<string,never>>(() => import("./pages/SupplierDataPage").then((m) => ({ default: m.SupplierDataPage })));
const CustomerProductPage = lazy<Record<string,never>>(() => import("./pages/CustomerProductPage").then((m) => ({ default: m.CustomerProductPage })));
const EngineeringChangePage = lazy<Record<string,never>>(() => import("./pages/EngineeringChangePage").then(m => ({ default: m.EngineeringChangePage })));
const InventoryQueryPage = lazy<Record<string, never>>(() => import("./pages/InventoryQueryPage").then(m => ({ default: m.InventoryQueryPage })));
const InventoryCountPage = lazy<Record<string, never>>(() => import("./pages/InventoryCountPage").then(m => ({ default: m.InventoryCountPage })));
const SampleManagementPage = lazy<Record<string,never>>(() => import("./pages/SampleManagementPage").then(m => ({ default: m.SampleManagementPage })));
const ProductStandardPage = lazy<Record<string,never>>(() => import("./pages/ProductStandardPage").then((m) => ({ default: m.ProductStandardPage })));

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const NAV_GROUP_ICONS: Record<string, React.ReactNode> = {
  business: <ShopOutlined />,
  production: <ToolOutlined />,
  "production-control": <DatabaseOutlined />,
  injection: <ToolOutlined />,
  hr: <TeamOutlined />,
  tools: <AppstoreOutlined />,
  "basic-data": <DatabaseOutlined />,
  engineering: <ReadOutlined />,
};

function PageLoader() {
  return <div className="page-loader" />;
}


function renderTabPage(location:Location) {
  return <Suspense fallback={<PageLoader />}>
              <Routes location={location}>
                <Route path="/" element={<Dashboard />} />
                <Route path="/system-settings" element={<AuthGuard manageSession={false} requireAdmin><SystemSettingsPage /></AuthGuard>} />
                <Route path="/admin" element={<AuthGuard manageSession={false} permission="access_manage"><AdminPage /></AuthGuard>} />
                <Route path="/quotation" element={<AuthGuard manageSession={false} permission="domestic"><QuotationPage headerHeight={56} /></AuthGuard>} />
                <Route path="/quotation-intl" element={<AuthGuard manageSession={false} permission="international"><QuotationPageIntl headerHeight={56} /></AuthGuard>} />
                <Route path="/quotation-management" element={<AuthGuard manageSession={false} permission="quotes"><QuotationManagementPage /></AuthGuard>} />
                <Route path="/cost" element={<AuthGuard manageSession={false} permission="cost"><CostCalculatorPage headerHeight={56} /></AuthGuard>} />
                {AssemblySchedulingPage && <Route path="/assembly-scheduling" element={<AuthGuard manageSession={false} permission="schedule"><AssemblySchedulingPage /></AuthGuard>} />}
                <Route path="/production-report" element={<AuthGuard manageSession={false} permission="reports"><ProductionReportPage /></AuthGuard>} />
                <Route path="/production-entry" element={<AuthGuard manageSession={false} permission="assembly"><ProductionEntryPage /></AuthGuard>} />
                <Route path="/automation-data" element={<AuthGuard manageSession={false} permission="automation"><AutomationDataPage /></AuthGuard>} />
                <Route path="/production-entry-injection" element={<AuthGuard manageSession={false} permission="injection"><ProductionEntryInjectionPage /></AuthGuard>} />
                <Route path={CUSTOMER_ACCOUNT_PATH} element={<AuthGuard manageSession={false} permission={CUSTOMER_ACCOUNT_PERMISSION}><CustomerSystemAccountsPage /></AuthGuard>} />
                <Route path="/process" element={<AuthGuard manageSession={false} permission="tools"><ProcessCenter /></AuthGuard>} />
                <Route path="/organization" element={<OrganizationPage />} />
                <Route path="/employees" element={<AuthGuard manageSession={false} permission="employee_view"><EmployeePage /></AuthGuard>} />
                <Route path="/materials" element={<AuthGuard manageSession={false} permission="materials"><MaterialDataPage /></AuthGuard>} />
                <Route path="/materials/:id" element={<AuthGuard manageSession={false} permission="materials"><MaterialDetailPage /></AuthGuard>} />
                <Route path="/customers" element={<AuthGuard manageSession={false} permission="customers"><CustomerDataPage /></AuthGuard>} />
                <Route path="/suppliers" element={<AuthGuard manageSession={false} permission="suppliers"><SupplierDataPage /></AuthGuard>} />
                <Route path="/customer-products" element={<AuthGuard manageSession={false} permission="customer_products"><CustomerProductPage /></AuthGuard>} />
                <Route path="/engineering-changes" element={<AuthGuard manageSession={false} permission={ENGINEERING_CHANGE_PERMISSION}><EngineeringChangePage /></AuthGuard>} />
                <Route path={STOCK_PATH} element={<AuthGuard manageSession={false} permission={STOCK_PERMISSION}><InventoryQueryPage /></AuthGuard>} />
                <Route path={INVENTORY_COUNT_PATH} element={<AuthGuard manageSession={false} permission={INVENTORY_COUNT_PERMISSION}><InventoryCountPage /></AuthGuard>} />
                <Route path={SAMPLE_PATH} element={<AuthGuard manageSession={false} permission={SAMPLE_ACCESS}><SampleManagementPage /></AuthGuard>} />
                <Route path="/product-standards" element={<AuthGuard manageSession={false} permission="standards"><ProductStandardPage /></AuthGuard>} />
              </Routes>
  </Suspense>;
}

function isNotificationDestination(location: Location) {
  const params = new URLSearchParams(location.search);
  switch (location.pathname) {
    case SAMPLE_PATH: return Boolean(params.get("sampleId"));
    case "/engineering-changes": return Boolean(params.get("changeId"));
    case INVENTORY_COUNT_PATH: return Boolean(params.get("task"));
    case "/production-report":
    case "/production-entry": return true;
    default: return false;
  }
}

function AppLayout() {
  const requestedLocation = useLocation();
  const routerContext = useContext(UNSAFE_LocationContext);
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [replacement, setReplacement] = useState<{ destination: string; tab: string }>();
  const [replacing, setReplacing] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const { tabs, activeKey, openTab, closeTab, closeOthers, setActiveKey } = useTabStore();
  const {modal,message:appMessage}=AntApp.useApp();
  // Reject before the host sees the route: even a temporary switch can evict an edited page.
  const [acceptedLocation, setAcceptedLocation] = useState<Location>(() => {
    const tab = tabs.find(tab => tab.key === activeKey);
    return tab?.location ?? { ...requestedLocation, pathname: tab?.key ?? '/', search: '', hash: '', state: null };
  });
  const routeBlocked = !!getNavigationItem(requestedLocation.pathname)
    && !tabs.some(tab => tab.key === requestedLocation.pathname)
    && tabs.length >= MAX_OPEN_TABS;
  const needsTabForNotification = routeBlocked && isNotificationDestination(requestedLocation);
  const destination = requestedLocation.pathname + requestedLocation.search + requestedLocation.hash;
  const selectedReplacement = replacement?.destination === destination ? replacement.tab : undefined;
  if (!routeBlocked && acceptedLocation !== requestedLocation) setAcceptedLocation(requestedLocation);
  const location = routeBlocked ? acceptedLocation : requestedLocation;
  const showTabLimit = () => appMessage.info({ key: 'tab-limit', content: '最多打开 10 个标签页（含首页），请先关闭一个标签页再打开新页面' });
  useEffect(() => {
    if (!routeBlocked || needsTabForNotification) return;
    const controller = new AbortController();
    const restore = () => navigate(acceptedLocation.pathname + acceptedLocation.search + acceptedLocation.hash, { replace: true, state: acceptedLocation.state });
    const reject = () => {
      void appMessage.info({ key: 'tab-limit', content: '最多打开 10 个标签页（含首页），请先关闭一个标签页再打开新页面' });
      restore();
    };
    // At capacity resolve only the ID; keep the current page mounted until admission succeeds.
    if (requestedLocation.pathname === '/materials/number') {
      const number = new URLSearchParams(requestedLocation.search).get('number') ?? '';
      void api.get<{ data: { id: string } }>(`/api/products/resolve?number=${encodeURIComponent(number)}`, { signal: controller.signal }).then(result => {
        if (controller.signal.aborted) return;
        const key = `/materials/${encodeURIComponent(result.data.id)}`;
        const current = useTabStore.getState();
        if (current.tabs.some(tab => tab.key === key) || current.tabs.length < MAX_OPEN_TABS) {
          navigate(key + requestedLocation.search + requestedLocation.hash, { replace: true, state: requestedLocation.state });
        } else reject();
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        void appMessage.error(error instanceof Error ? error.message : '获取商品详情失败');
        restore();
      });
    } else reject();
    return () => controller.abort();
  }, [routeBlocked, needsTabForNotification, requestedLocation, acceptedLocation, navigate, appMessage]);
  const cacheScope=`${user?.id||''}:${user?.role||''}:${[...(user?.permissions||[])].sort().join(',')}`;
  const cachedTabs=useMemo(()=>tabs.flatMap(tab=>{
    const saved=tab.key===location.pathname?location:tab.location;
    return saved?[{key:tab.key,location:saved}]:[];
  }),[tabs,location]);
  useEffect(()=>()=>productPdfResources.reset(),[cacheScope]);
  const tabHref=(key:string)=>{const saved=useTabStore.getState().tabs.find(tab=>tab.key===key)?.location;return saved?saved.pathname+saved.search+saved.hash:key;};
  const allowClose=async(keys:string[])=>{
    const busy=()=>keys.some(key=>[...getTabPage(cacheScope,key).busy.values()].some(Boolean));
    if(busy()){appMessage.info('页面正在保存或处理文件，请完成后再关闭');return false;}
    return guardTabClose(cacheScope,keys,dirty=>new Promise<boolean>(resolve=>{
      modal.confirm({title:'存在未保存内容',content:`${dirty.length} 个标签页有未保存内容，确认丢弃并关闭？`,okText:'丢弃并关闭',cancelText:'继续编辑',onOk:()=>{resolve(true);},onCancel:()=>{resolve(false);}});
    }));
  };

  async function replaceTabForNotification() {
    if (replacing || !selectedReplacement || selectedReplacement === "/") return;
    const tab = selectedReplacement;
    setReplacing(true);
    try {
      if (!await allowClose([tab])) return;
      if (window.location.pathname + window.location.search + window.location.hash !== destination) return;
      closeTab(tab);
      disposeTabPage(cacheScope, tab);
      setReplacement(undefined);
    } finally { setReplacing(false); }
  }

  function cancelNotificationNavigation() {
    setReplacement(undefined);
    navigate(acceptedLocation.pathname + acceptedLocation.search + acceptedLocation.hash,
      { replace: true, state: acceptedLocation.state });
  }

  // 路由变化 → 同步标签
  useEffect(() => {
    const pathname = location.pathname;
    if(pathname==="/materials/number")return;
    const item = getNavigationItem(pathname);
    if (!item) return;
    document.title = `${item.title} | 特澳科技后台`;
    openTab({ key: pathname, label: item.title,location });
  }, [location, openTab]);

  // 标签 activeKey 变化 → 导航
  const handleTabChange = (key: string) => {
    setActiveKey(key);
    navigate(tabHref(key));
  };

  // 关闭标签
  const handleTabEdit = async (key: string | React.MouseEvent | React.KeyboardEvent, action: "add" | "remove") => {
    if (action === "remove" && typeof key === "string") {
      const { tabs: currentTabs, activeKey: currentActive } = useTabStore.getState();
      if(!await allowClose([key]))return;
      closeTab(key);disposeTabPage(cacheScope,key);
      // 如果关闭的是当前标签，导航到新激活的标签
      if (currentActive === key) {
        const idx = currentTabs.findIndex((t) => t.key === key);
        const remaining = currentTabs.filter((t) => t.key !== key);
        const target = remaining[Math.min(idx, remaining.length - 1)];
        if (target) navigate(tabHref(target.key));
      }
    }
  };

  // 构建 antd Menu items
  const menuItems = useMemo(() => {
    const visibleItems = getVisibleMenuItems(user);
    const home = visibleItems.find((item) => item.key === "/");
    const createMenuLabel = (title: string) => (
      <Tooltip title={collapsed ? title : undefined} placement="right">
        <span className={styles.menuLabel}>{title}</span>
      </Tooltip>
    );
    const groupedItems = NAVIGATION_GROUPS.map((group) => {
      const children = visibleItems.filter((item) => item.group === group.key);
      return children.length === 0 ? null : {
        key: group.key,
        icon: NAV_GROUP_ICONS[group.key],
        label: group.title,
        children: children.map((item) => ({ key: item.key, label: createMenuLabel(item.title) })),
      };
    }).filter(Boolean);
    return home ? [{ key: home.key, icon: <HomeOutlined />, label: createMenuLabel(home.title) }, ...groupedItems] : groupedItems;
  }, [collapsed, user]);

  // 找到当前选中菜单的 openKey（用于展开子菜单）
  const selectedKey = (() => {
    const item = getNavigationItem(location.pathname);
    if (!item || item.key === "/") return "/";
    return item.menu ? item.key : "/materials";
  })();

  const defaultOpenKeys = (() => {
    const group = getVisibleMenuItems(user).find((item) => item.key === selectedKey)?.group;
    return NAVIGATION_GROUPS.filter((item) => item.key === group || (user?.role === "admin" && item.key === "tools")).map((item) => item.key);
  })();

  const sidebarLayout = getSidebarLayout(isMobile);

  async function closeOtherTabs() {
    const keys = tabs.filter(tab => tab.key !== activeKey && tab.key !== "/").map(tab => tab.key);
    if (!await allowClose(keys)) return;
    closeOthers(activeKey);
    keys.forEach(key => disposeTabPage(cacheScope, key));
  }

  const navigation = <>
    {/* Logo */}
    <div className={`${styles.logo} ${!isMobile && collapsed ? styles.logoCollapsed : ""}`}>
      <div className={styles.logoMark}>T</div>
      {(isMobile || !collapsed) && (
        <Text className={styles.logoTitle}>特澳科技后台</Text>
      )}
    </div>

    <Menu
      key={user?.role === "admin" ? "admin" : "default"}
      theme="dark"
      mode="inline"
      selectedKeys={[selectedKey]}
      defaultOpenKeys={defaultOpenKeys}
      items={menuItems}
      onClick={({ key }) => {
        const item = getNavigationItem(key);
        if (!item?.menu) return;
        if (!openTab({ key, label: item.title })) { void showTabLimit(); return; }
        navigate(key);
        if (isMobile) setMobileMenu(false);
      }}
      className={styles.menu}
    />
    <FeedbackEntry collapsed={!isMobile && collapsed} />
  </>;

  return (
    <UNSAFE_LocationContext.Provider value={{ ...routerContext, location }}>
    <Layout className={styles.rootLayout}>
      {/* 左侧菜单 */}
      {isMobile ? <Drawer title="导航" placement="left" size={270} open={mobileMenu && isMobile}
        onClose={() => setMobileMenu(false)} destroyOnHidden className={styles.mobileNavigation}>
        {navigation}
      </Drawer> : <Sider
        width={sidebarLayout.expandedWidth}
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        trigger={null}
        className={styles.sider}
        breakpoint="lg"
        collapsedWidth={sidebarLayout.collapsedWidth}
      >
        {navigation}
      </Sider>}

      {/* 右侧内容区 */}
      <Layout className={styles.mainLayout}>
        {/* 顶部 Header + 标签栏 */}
        <Header className={styles.header}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
            {/* 折叠按钮 */}
            <Button
              type="text"
              aria-label="导航菜单"
              icon={isMobile || collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => isMobile ? setMobileMenu(true) : setCollapsed(!collapsed)}
              style={{ fontSize: 16, flexShrink: 0 }}
            />

            {/* 标签栏 */}
            {isMobile ? <Text ellipsis className={styles.mobilePageTitle}>{tabs.find(tab => tab.key === activeKey)?.label ?? "首页"}</Text> : tabs.length > 0 && (
              <div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                <Tabs
                  type="editable-card"
                  hideAdd
                  activeKey={activeKey}
                  onChange={handleTabChange}
                  onEdit={handleTabEdit}
                  items={tabs.map((tab) => ({
                    key: tab.key,
                    label: tab.subtitle ? <span className={styles.productTabLabel}><span>{tab.label}</span><small>{tab.subtitle}</small></span> : tab.label,
                    closable: tab.key !== "/",
                  }))}
                  style={{ marginBottom: 0 }}
                  tabBarStyle={{ marginBottom: 0, borderBottom: "none" }}
                  size="small"
                />
              </div>
            )}

            {/* 右键菜单：关闭其他 */}
            {!isMobile && tabs.length > 1 && (
              <Button
                type="text"
                size="small"
                onClick={() => void closeOtherTabs()}
                style={{ fontSize: 12, color: "#999", flexShrink: 0 }}
              >
                关闭其他
              </Button>
            )}
          </div>

          {/* 用户区域 */}
          {user && (
            <Space size={4} className={styles.headerUserArea}>
              <AiAssistant compact={isMobile} />
              <NotificationBell />
              <Dropdown
              menu={{
                items: [
                  ...(isMobile ? [{ key: "open-tabs", label: "已打开页面", children: tabs.map(tab => ({
                    key: "tab:" + tab.key, label: tab.label, onClick: () => handleTabChange(tab.key),
                  })) }, ...(tabs.length > 1 ? [{ key: "close-other-tabs", label: "关闭其他页面",
                    onClick: () => void closeOtherTabs() }] : [])] : []),
                  ...(user.role === "admin"
                    ? [{ key: "system-settings", icon: <SettingOutlined />, label: <Link to="/system-settings">系统设置</Link> }, { key: "admin", icon: <SettingOutlined />, label: <Link to="/admin">用户管理</Link> }]
                    : []),
                  ...(user.role !== "admin" && user.permissions.includes("access_manage") ? [{key:"admin",icon:<SettingOutlined/>,label:<Link to="/admin">用户管理</Link>}] : []),
                  ...(user.role === "admin" ? [{ key: "change-password", label: "修改我的密码", onClick: () => setPasswordModalOpen(true) }] : []),
                  { key: "divider", type: "divider" as const },
                  {
                    key: "logout",
                    icon: <LogoutOutlined />,
                    danger: true,
                    label: "退出登录",
                    onClick: () => {
                      logout();
                      navigate("/login");
                    },
                  },
                ],
              }}
            >
              <Button type="text" style={{ flexShrink: 0 }}>
                <UserOutlined /> {!isMobile && user.name}
              </Button>
              </Dropdown>
            </Space>
          )}
        </Header>
        <Modal open={needsTabForNotification} title="标签页已满" okText="关闭并打开链接" cancelText="稍后处理"
          onOk={replaceTabForNotification} onCancel={cancelNotificationNavigation}
          mask={{ closable: false }} keyboard={!replacing} closable={!replacing} confirmLoading={replacing}
          cancelButtonProps={{ disabled: replacing }} okButtonProps={{ disabled: !selectedReplacement }}>
          <Typography.Paragraph>
            请选择一个标签页关闭，系统将打开「{getNavigationItem(requestedLocation.pathname)?.title}」的原链接。
          </Typography.Paragraph>
          <Select aria-label="选择要关闭的标签页" placeholder="选择要关闭的标签页"
            value={selectedReplacement} disabled={replacing}
            onChange={tab => setReplacement({ destination, tab })}
            options={tabs.filter(tab => tab.key !== "/").map(tab => ({
              value: tab.key, label: [tab.label, tab.subtitle].filter(Boolean).join(" · "),
            }))} />
        </Modal>
        <AdminPasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />

        {/* 内容区 */}
        <Content className={styles.content}>
          <TabPageHost scope={cacheScope} tabs={cachedTabs} activeKey={location.pathname==='/materials/number'?'__resolver__':location.pathname} renderPage={renderTabPage} />
          {location.pathname==='/materials/number'&&renderTabPage(location)}
        </Content>

      </Layout>
    </Layout>
    </UNSAFE_LocationContext.Provider>
  );
}

export function App() {
  return (
    <AppLocaleProvider>
      <BrowserRouter>
        <AntApp className={styles.appShell}>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="*" element={<AuthGuard><AppLayout /></AuthGuard>} />
            </Routes>
          </Suspense>
        </AntApp>
      </BrowserRouter>
    </AppLocaleProvider>
  );
}
