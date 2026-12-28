import dayjs from 'dayjs';
import { sampleBrief } from '../../server/shared/sample-message.ts';
import { isRandomTorque, randomTorque } from '../../server/shared/sample-torque.ts';
import { useIsMobile } from '../lib/useIsMobile';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, DatePicker, Drawer, Dropdown, Input, Modal, Pagination, Empty, Segmented, Select, Space, Spin, Tag, Typography } from 'antd';
import { ArrowLeftOutlined, CopyOutlined, DownOutlined, FilterOutlined, LinkOutlined, PlusOutlined, ReloadOutlined, SendOutlined, UndoOutlined } from '@ant-design/icons';
import type { MenuProps, TableProps } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { ResponsiveTable } from '../components/ResponsiveTable';
import { SampleActionDialog } from '../components/samples/SampleActionDialog';
import { SampleDetailView } from '../components/samples/SampleDetailView';
import { SampleRequestForm } from '../components/samples/SampleRequestForm';
import { SampleRowActions } from '../components/samples/SampleRowActions';
import { SampleArchives } from '../components/samples/SampleArchives';
import { SampleHistoryDetailView } from '../components/samples/SampleHistoryDetailView';
import { SampleTutorial } from '../components/samples/SampleTutorial';
import { SampleShipmentRegistrationDialog } from '../components/samples/SampleShipmentRegistrationDialog';
import { DEFAULT_SAMPLE_CARRIER, SAMPLE_ENGINEERING, SAMPLE_SALES, SAMPLE_STAGE_LABELS, sampleLink, sampleStatusLabel } from '../../server/shared/sample-access.ts';
import { sampleError, samplesApi } from '../lib/samples';
import { useAuthStore } from '../lib/authStore';
import { useTabPage } from '../lib/tabPageContext';
import { isApiError } from '../lib/api';
import type { SampleAction, SampleDetail, SampleDraft, SampleDraftInput, SampleListRow, SampleOptions, SampleRequest, SampleView } from '../types/samples';
import type { SampleHistoryDetail } from '../types/sampleHistory';
import styles from '../components/samples/Samples.module.css';

interface Filters { customer?: string; model?: string; owner?: string; status?: string; origin?: string; date?: string; from?: string; to?: string }
type RequestDraft = SampleRequest & { sourceNumber?: string; draftId?: string; draftText?: string };
const initialRequest = (salesId?: string, source?: SampleDetail): RequestDraft => ({
  salesId, sourceId: source?.id, sourceNumber: source?.number, customer: source?.customer,
  project: source?.project, reason: source?.reason,
  recipient: source?.recipient ?? {}, items: source?.items.map(({ model, requestedTorque, torqueSource, spec, quantity, productId, productName, productNumber }, index) =>
    ({ sourceLine: String(index + 1), model, requestedTorque, torqueSource, spec, quantity, productId, productName, productNumber })) ?? [{ model: '' }],
});

function CopyInfo({ text, label }: { text: string; label: string }) {
  const { message, modal } = App.useApp();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      void message.success(label + '已复制');
    } catch {
      modal.info({ title: '请手动复制' + label, okText: '关闭',
        content: <Input.TextArea aria-label={label} readOnly autoSize value={text}
          onFocus={event => event.currentTarget.select()} /> });
    }
  }
  return <Button type="link" size="small" icon={<CopyOutlined />} aria-label={'复制' + label}
    title={'复制' + label} onClick={copy} />;
}

function CustomerInfo({ row }: { row: SampleListRow }) {
  const { address, name, phone } = row.contact ?? {};
  const person = [name, phone].map(value => value?.trim()).filter(Boolean).join(' ');
  const text = [person, address?.trim(), row.customer?.trim()].filter(Boolean).join('\n');
  return <div className={styles.customerName}>
    <div><strong>{row.customer || (!text && '—')}</strong>
      {text && <CopyInfo text={text} label="收件信息" />}</div>
    {address && <span>{address}</span>}
    {person && <span>{person}</span>}
  </div>;
}

function SampleNumber({ row, open }: { row: SampleListRow; open: (id: string) => void }) {
  return <div translate="no" className={styles.sampleNumber}>
    <Button type="link" size="small" onClick={() => open(row.id)}>{row.number}</Button>
    {row.historical ? <Tag>历史档案</Tag> : row.engineeringRegistration
      ? <Tag color="orange">工程寄样登记</Tag> : <Tag color="blue">新建样品单</Tag>}
  </div>;
}

function torqueSummary(item: SampleListRow['itemSummaries'][number], row: SampleListRow) {
  const value = item.requestedTorque || (row.historical ? item.spec : undefined);
  if (!isRandomTorque(value)) return value || '—';
  if (item.actualTorque) return randomTorque + ' · 实测 ' + item.actualTorque;
  return randomTorque + (['completed', 'shipped', 'cancelled'].includes(row.status) ? ' · 未记录' : ' · 待测量');
}

type ShipmentEdit = (row: SampleListRow, action: SampleAction) => void;

function ShipmentTracking({ row, edit }: { row: SampleListRow; edit: ShipmentEdit }) {
  if (row.historical || !['shipped', 'completed'].includes(row.status)) return null;
  const action = row.engineeringRegistration ? 'editRegistration' : 'editShipment';
  const canEdit = row.actions?.includes(action) && (row.engineeringRegistration || row.actions.includes('correctShipment'));
  return <div className={styles.waybill}>
    {row.trackingNo && <><span translate="no">{row.carrier ?? DEFAULT_SAMPLE_CARRIER} · {row.trackingNo}</span><CopyInfo text={row.trackingNo} label={row.carrier ? '快递单号' : '顺丰单号'} /></>}
    {canEdit && !row.trackingNo && <Button color="primary" variant="filled" size="small" icon={<PlusOutlined />} onClick={() => edit(row, action)}>
      补录快递单号</Button>}
  </div>;
}

function columns(view: SampleView, page: number, pageSize: number, open: (id: string) => void, tracking: (row: SampleListRow) => React.ReactNode): NonNullable<TableProps<SampleListRow>['columns']> {
  return [
    { title: '序号', key: 'index', fixed: 'left', width: 56, align: 'center', render: (_, _row, index) => (page - 1) * pageSize + index + 1 },
    { title: '样品单号', key: 'number', width: 160, render: (_, row) =>
      <SampleNumber row={row} open={open} /> },
    { title: '客户信息', dataIndex: 'customer',
      render: (_, row) => <CustomerInfo row={row} /> },
    { title: <div className={styles.specQuantity}><span>型号</span><span>扭矩</span><span>数量</span></div>,
      key: 'specQuantity', render: (_, row) =>
        <ul translate="no" className={styles.shipmentItems}>{row.itemSummaries?.length ? row.itemSummaries.map((item, index) =>
          <li className={styles.specQuantity} key={index}>
            <span>{item.model || row.models[index] || '—'}</span>
            <span>{torqueSummary(item, row)}</span>
            <span>{item.quantity ?? '—'}</span>
          </li>) : row.models.map((model, index) => <li key={index}>{model}</li>)}</ul> },
    { title: '状态', key: 'status', width: 104, render: (_, row) => <Space size={3} wrap>
      <Tag color={row.historical ? undefined : row.status === 'shipped' || row.status === 'completed' ? 'green' : 'blue'}>
        {row.historical ? '历史已结束' : sampleStatusLabel(row.status, row.engineeringRegistration)}
      </Tag>
      {row.overdue && <Tag color="red">逾期</Tag>}
    </Space> },
    { title: view === 'sales' ? '跟单负责人' : '当前处理人', dataIndex: 'owner', width: 110, ellipsis: true,
      render: value => value || '—' },
    { title: '实际送样日期', dataIndex: 'shippedOn', width: 184,
      render: (value, row) => <>{value || '—'}{tracking(row)}</> },
    ...(view === 'sales' ? [{ title: '客户项目号', dataIndex: 'project', width: 112, ellipsis: true, responsive: ['xl' as const] }] : []),
  ];
}

function useSamplePolling(active: boolean, revision: number, refresh: (signal: AbortSignal) => Promise<void>) {
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let pending = false;
    async function update() {
      if (controller.signal.aborted || document.visibilityState === 'hidden' || pending) return;
      pending = true;
      try { await refresh(controller.signal); }
      finally { pending = false; }
    }
    void update();
    const timer = window.setInterval(() => void update(), 15_000);
    const onFocus = () => void update();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [active, revision, refresh]);
}

export function SampleManagementPage() {
  const isMobile = useIsMobile();
  const { message, modal } = App.useApp();
  const user = useAuthStore(state => state.user);
  const { active } = useTabPage();
  const [search, setSearch] = useSearchParams();
  const [showArchives, setShowArchives] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [chosenSize, setChosenSize] = useState<number>();
  const pageSize = chosenSize ?? (isMobile ? 20 : 50);
  const changePage = (next: number, size: number) => {
    if (size !== pageSize) setChosenSize(size);
    setPage(size === pageSize ? next : 1);
  };
  const [options, setOptions] = useState<SampleOptions>();
  const [optionsError, setOptionsError] = useState('');
  const [list, setList] = useState<{ query: string; rows: SampleListRow[]; total: number }>();
  const [listError, setListError] = useState('');
  const [detail, setDetail] = useState<SampleDetail | SampleHistoryDetail>();
  const [detailError, setDetailError] = useState('');
  const [request, setRequest] = useState<RequestDraft>();
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [draft, setDraft] = useState<{ ownerId: string; value: SampleDraft | null }>();
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [loadingSource, setLoadingSource] = useState<string>();
  const resendLoad = useRef<AbortController>(null);
  const [actionDialog, setActionDialog] = useState<{ detail: SampleDetail; action: SampleAction }>();
  const [loadingRowAction, setLoadingRowAction] = useState<string>();
  const rowActionLoad = useRef<AbortController>(null);
  const actionSubmitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const admin = user?.role === 'admin';
  const businessOwner = user?.permissions.includes(SAMPLE_SALES) ?? false;
  const salesAccess = admin || businessOwner;
  const engineeringAccess = admin || (user?.permissions.includes(SAMPLE_ENGINEERING) ?? false);
  const archiveAccess = salesAccess || engineeringAccess;
  const archive = archiveAccess && showArchives;
  const view: SampleView = salesAccess ? 'sales' : engineeringAccess ? 'engineering' : 'mine';
  const selected = search.get('sampleId');
  const pending = search.get('pending') === '1';
  const savedDraft = draft?.ownerId === user?.id ? draft?.value : undefined;
  const [debounced, setDebounced] = useState({ customer: '', model: '' });

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced({ customer: filters.customer?.trim() || '', model: filters.model?.trim() || '' }), 250);
    return () => window.clearTimeout(timer);
  }, [filters.customer, filters.model]);

  useEffect(() => {
    const controller = new AbortController();
    void samplesApi.options(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) { setOptions(data); setOptionsError(''); }
    }).catch(error => { if (!controller.signal.aborted) setOptionsError(sampleError(error)); });
    return () => controller.abort();
  }, [user?.id]);

  useEffect(() => () => {
    resendLoad.current?.abort();
    resendLoad.current = null;
    rowActionLoad.current?.abort();
    rowActionLoad.current = null;
  }, []);

  useEffect(() => {
    const ownerId = user?.id;
    if (!ownerId) return;
    const controller = new AbortController();
    void samplesApi.draft(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setDraft({ ownerId, value: data });
    }).catch(() => { /* 暂存与继续草稿时会显示具体错误。 */ });
    return () => controller.abort();
  }, [user?.id]);

  const dateFilter = filters.date ?? 'shipped';
  const query = new URLSearchParams({ view, page: String(page), pageSize: String(pageSize), date: dateFilter, ...(pending ? { pending: 'true' } : {}) });
  for (const [key, value] of Object.entries({ ...filters, ...debounced })) if (value) query.set(key, value);
  const listQuery = query.toString();
  const bump = () => setRefresh(value => value + 1);

  const listRefresh = useCallback(async (signal: AbortSignal) => {
    try {
      const { data } = await samplesApi.list(listQuery, signal);
      if (signal.aborted) return;
      const last = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > last) { setPage(last); return; }
      setList({ query: listQuery, ...data });
      setListError('');
    } catch (error) {
      if (signal.aborted) return;
      setListError(sampleError(error));
      if (isApiError(error) && (error.status === 401 || error.status === 403)) setList(undefined);
    }
  }, [listQuery, page, pageSize]);
  const detailRefresh = useCallback(async (signal: AbortSignal) => {
    if (!selected) return;
    try {
      const { data } = await samplesApi.get(selected, signal);
      if (signal.aborted) return;
      setDetail(current => current?.id === data.id && 'version' in current && 'version' in data
        && current.version > data.version ? current : data);
      setDetailError('');
    } catch (error) {
      if (signal.aborted) return;
      if (isApiError(error) && [401, 403, 404].includes(error.status)) setDetail(undefined);
      setDetailError(sampleError(error));
    }
  }, [selected]);
  useSamplePolling(active && !archive, refresh, listRefresh);
  useSamplePolling(active && Boolean(selected) && !actionDialog, refresh, detailRefresh);

  const pick = (id?: string) => {
    const next = new URLSearchParams(search);
    if (id) next.set('sampleId', id);
    else next.delete('sampleId');
    setDetailError('');
    setActionDialog(undefined);
    setSearch(next);
  };
  const togglePending = () => {
    if (archive) setShowArchives(false);
    const next = new URLSearchParams(search);
    if (pending) next.delete('pending');
    else next.set('pending', '1');
    setPage(1);
    if (!pending) setFilters(previous => ({ ...previous, origin: undefined,
      status: previous.status === 'historical' ? undefined : previous.status }));
    setSearch(next);
  };
  function resetFilters() {
    setFilters({});
    setDebounced({ customer: '', model: '' });
    setPage(1);
  }
  const changeFilter = (update: Partial<Filters>) => {
    setFilters(previous => ({ ...previous, ...update }));
    setPage(1);
  };
  const openDraft = (source?: SampleDetail) => {
    const originalOwner = source && (!options || options.sales.some(person => person.id === source.salesId)) ? source.salesId : undefined;
    setRequest(initialRequest(originalOwner ?? (businessOwner ? user?.id : undefined), source));
    setFormError('');
  };
  async function resendFrom(id: string) {
    if (resendLoad.current) return;
    const controller = new AbortController();
    resendLoad.current = controller;
    setLoadingSource(id);
    try {
      const { data } = await samplesApi.get(id, controller.signal);
      if (controller.signal.aborted) return;
      if ('version' in data && (data.status === 'shipped' || data.status === 'completed')) openDraft(data);
      else void message.warning('请选择已寄出的样品单');
    } catch (error) {
      if (!controller.signal.aborted) void message.error(sampleError(error));
    } finally {
      if (resendLoad.current === controller) {
        resendLoad.current = null;
        setLoadingSource(undefined);
      }
    }
  }
  async function create(values: SampleRequest) {
    setBusy(true);
    setFormError('');
    try {
      const draftId = request?.draftId;
      const { data } = await samplesApi.create({ ...values, draftId });
      if (draftId && user?.id) {
        const ownerId = user.id;
        setDraft(previous => previous?.ownerId === ownerId && previous.value?.id === draftId
          ? { ownerId, value: null } : previous);
      }
      setDetail(data);
      setRequest(undefined);
      setShowArchives(false);
      pick(data.id);
      bump();
      void message.success('样品需求已提交');
    } catch (error) { setFormError(sampleError(error)); }
    finally { setBusy(false); }
  }
  async function continueDraft() {
    if (!user?.id) return;
    const ownerId = user.id;
    setLoadingDraft(true);
    try {
      const { data } = await samplesApi.draft();
      if (useAuthStore.getState().user?.id !== ownerId) return;
      setDraft({ ownerId, value: data });
      if (!data) { void message.info('暂无样品草稿'); return; }
      setFormError('');
      setRequest({ ...data.request, items: data.request.items.length ? data.request.items : [{ model: '' }],
        sourceNumber: data.sourceNumber, draftId: data.id, draftText: data.text });
    } catch (error) { void message.error(sampleError(error)); }
    finally { setLoadingDraft(false); }
  }
  async function saveDraft(value: SampleDraftInput) {
    if (!user?.id) return;
    const ownerId = user.id;
    if (savedDraft && !request?.draftId && !await modal.confirm({
      title: '替换已有样品草稿？', content: '每个账号可以暂存一份样品草稿。', okText: '替换草稿', cancelText: '取消',
    })) return;
    setBusy(true);
    setFormError('');
    try {
      const { data } = await samplesApi.saveDraft({ ...value, expectedId: request?.draftId ?? savedDraft?.id });
      setDraft({ ownerId, value: data });
      setRequest(undefined);
      void message.success('样品草稿已暂存，可从「更多操作」继续填写');
    } catch (error) { setFormError(sampleError(error)); }
    finally { setBusy(false); }
  }

  const opened = detail?.id === selected ? detail : undefined;
  const current = opened && 'version' in opened ? opened : undefined;
  async function run(target: SampleDetail, operation: SampleAction, values: Record<string, unknown>, inline = false) {
    if (busy || actionSubmitting.current) return;
    actionSubmitting.current = true;
    setBusy(true);
    setFormError('');
    try {
      const { data } = await samplesApi.act(target.id, target.version, operation, values);
      setDetail(previous => previous?.id === data.id ? data : previous);
      setActionDialog(undefined);
      bump();
      void message.success('样品单已更新');
    } catch (error) {
      if (isApiError(error) && [401, 403, 404, 409].includes(error.status)) {
        setActionDialog(undefined);
        bump();
        void message.warning(error.message);
      } else if (inline) void message.error(sampleError(error));
      else setFormError(sampleError(error));
    } finally {
      actionSubmitting.current = false;
      setBusy(false);
    }
  }

  function startAction(target: SampleDetail, action: SampleAction) {
    if (action === 'assign') return run(target, action, { confirm: true }, true);
    setFormError('');
    setActionDialog({ detail: target, action });
  }
  const approveSample = (snapshot: SampleDetail) => run(snapshot, 'approve', { confirm: true }, true);
  async function copyReviewLink(sample: SampleDetail) {
    if (sample.status !== 'pending_review' || sample.creatorId !== user?.id) return;
    const url = new URL(sampleLink(sample.id), window.location.origin).href;
    const text = [`请审核样品单 ${sample.number}`, sampleBrief(sample),
      sample.dueOn && '预计送样日期：' + sample.dueOn, url].filter(Boolean).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      void message.success('已复制审核链接，可粘贴到企业微信');
    } catch {
      modal.info({ title: '复制审核链接', okText: '关闭',
        content: <Input.TextArea aria-label="样品审核链接" value={text} readOnly autoSize
          onFocus={event => event.currentTarget.select()} /> });
    }
  }

  async function openRowAction(row: SampleListRow, action: SampleAction) {
    if (busy || actionSubmitting.current || rowActionLoad.current || actionDialog) return;
    const controller = new AbortController();
    rowActionLoad.current = controller;
    setLoadingRowAction(row.id);
    try {
      const { data } = await samplesApi.get(row.id, controller.signal);
      if (controller.signal.aborted || useAuthStore.getState().user?.id !== user?.id) return;
      if (!('version' in data) || !data.actions.includes(action)) {
        bump();
        void message.warning('单据当前为「' + (data.historical ? '历史已结束' : sampleStatusLabel(data.status, data.engineeringRegistration)) + '」，该操作已不可用');
        return;
      }
      await startAction(data, action);
    } catch (error) {
      if (!controller.signal.aborted) {
        bump();
        void message.error(sampleError(error));
      }
    } finally {
      if (rowActionLoad.current === controller) {
        rowActionLoad.current = null;
        setLoadingRowAction(undefined);
      }
    }
  }

  const result = list?.query === listQuery ? list : undefined;
  const owners = view === 'sales' ? options?.sales ?? [] :
    [...new Map([...(options?.engineers ?? []), ...(options?.sales ?? [])].map(person => [person.id, person])).values()];
  const moreActions: MenuProps['items'] = [
    { key: 'draft', label: '继续草稿', disabled: loadingDraft, onClick: () => void continueDraft() },
    ...(archiveAccess && !archive
      ? [{ key: 'archive', label: '原表档案', onClick: () => setShowArchives(true) }] : []),
  ];
  const rowActions = (row: SampleListRow) => <SampleRowActions row={row} busy={busy || Boolean(loadingRowAction || loadingSource || actionDialog)}
              loading={loadingRowAction === row.id || loadingSource === row.id}
              onOpen={() => pick(row.id)} onAction={action => openRowAction(row, action)}
              onApprove={approveSample} onResend={() => void resendFrom(row.id)} />;

  return <section className={archive ? styles.page : styles.page + ' ' + styles.shipmentPage}>
    <header className={styles.pageHeader}>
      <div className={styles.pageHeading}>
        {archive && <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setShowArchives(false)}>
          返回样品寄送清单
        </Button>}
        <Typography.Title level={3} className={styles.pageTitle}>{archive ? '样品原表档案' : '样品寄送清单'}</Typography.Title>
        <Button type="primary" icon={<PlusOutlined />} loading={!options && !optionsError} onClick={() => openDraft()}>新建样品单</Button>
        {engineeringAccess && !archive && <Button icon={<SendOutlined />} onClick={() => setRegistrationOpen(true)}>
          工程寄样登记
        </Button>}
      </div>
      <Space className={styles.pageActions} size={8} wrap>
        {!archive && <Button icon={<ReloadOutlined />} onClick={bump}>刷新清单</Button>}
        <SampleTutorial archiveAccess={archiveAccess} />
        <Dropdown trigger={['click']} menu={{ items: moreActions }}>
          <Button loading={loadingDraft}>更多操作 <DownOutlined /></Button>
        </Dropdown>
      </Space>
    </header>
    {!archive && <Card size="small" className={styles.controls}>
        <div className={styles.listViews}>
          <Segmented aria-label="样品清单视图" value={pending ? 'pending' : 'all'}
            options={[{ label: '全部样品', value: 'all' }, { label: '我的待办', value: 'pending' }]}
            onChange={value => { if ((value === 'pending') !== pending) togglePending(); }} />
        </div>
        <div className={styles.filterBar}>
          <div className={styles.primaryFilters}>
            <label className={styles.filter}><span className={styles.filterLabel}>综合搜索</span>
              <Input allowClear maxLength={160} placeholder="客户、联系人、电话、地址、单号…" title="支持客户、联系人、电话、地址、客户项目号、邮箱、样品单号及快递单号，多个关键词用空格分隔" value={filters.customer}
                onChange={event => changeFilter({ customer: event.target.value })} /></label>
            <label className={styles.filter}><span className={styles.filterLabel}>产品型号</span>
              <Input allowClear placeholder="搜索型号" value={filters.model}
                onChange={event => changeFilter({ model: event.target.value })} /></label>
            <div className={styles.filter}><span className={styles.filterLabel} id="sample-status-label">状态</span>
              <Select aria-labelledby="sample-status-label" allowClear placeholder="全部状态" value={filters.status}
                onChange={status => changeFilter({ status })}
                options={[...Object.entries(SAMPLE_STAGE_LABELS).map(([value, label]) => ({ value: value === 'sent' ? 'shipped' : value, label })),
                  { value: 'completed', label: '已结案' },
                  { value: 'historical', label: '历史已结束' }]} /></div>
          </div>
          <Button icon={<UndoOutlined />} onClick={resetFilters}>重置筛选</Button>
          <Button icon={<FilterOutlined />} aria-expanded={showAdvancedFilters} aria-controls="sample-advanced-filters"
            onClick={() => setShowAdvancedFilters(value => !value)}>{showAdvancedFilters ? '收起筛选' : '更多筛选'}</Button>
        </div>
        <div id="sample-advanced-filters" className={styles.advancedFilters} hidden={!showAdvancedFilters}>
          <div className={styles.filter}><span className={styles.filterLabel} id="sample-origin-label">单据来源</span>
            <Select aria-labelledby="sample-origin-label" value={filters.origin ?? 'all'} onChange={origin => changeFilter({ origin })}
              options={[{ value: 'all', label: '全部' }, { value: 'current', label: '现办' },
                { value: 'request', label: '新建样品单' }, { value: 'registration', label: '工程寄样登记' }, { value: 'history', label: '历史' }]} /></div>
          <div className={styles.filter}><span className={styles.filterLabel} id="sample-owner-label">负责人</span>
            <Select aria-labelledby="sample-owner-label" allowClear placeholder="全部负责人" value={filters.owner}
              onChange={owner => changeFilter({ owner })} showSearch={{ optionFilterProp: 'label' }}
              options={owners.map(person => ({ value: person.id, label: person.name }))} /></div>
          <div className={styles.filter}><span className={styles.filterLabel} id="sample-date-label">日期类型</span>
            <Select aria-labelledby="sample-date-label" value={dateFilter} onChange={date => changeFilter({ date })}
              options={[{ value: 'shipped', label: '实际送样日期' }, { value: 'created', label: '申请日期' }, { value: 'due', label: '预计送样日期' }]} /></div>
          <div className={styles.filter}><span className={styles.filterLabel}>日期区间</span>
            <DatePicker.RangePicker aria-label="日期区间"
              value={filters.from && filters.to ? [dayjs(filters.from), dayjs(filters.to)] : null}
              onChange={(_, dates) => changeFilter({ from: dates[0], to: dates[1] })} /></div>
        </div>
    </Card>}
    {archive ? <SampleArchives /> : <>
      {(listError || optionsError) && <Alert type="error" showIcon title={listError || optionsError} />}
      {(!listError || result) && <div className={styles.listPanel}>
        {isMobile ? <>
          {!result && !listError ? <Spin /> : !result?.rows.length ? <Empty description="暂无样品单" /> :
            <div className={styles.mobileRecords}>{result.rows.map((row, index) => <Card key={row.id} size="small"
              title={<Space>{(page - 1) * pageSize + index + 1}<SampleNumber row={row} open={pick} /></Space>} extra={<Tag>{row.historical ? "历史已结束" : sampleStatusLabel(row.status, row.engineeringRegistration)}</Tag>}>
              <CustomerInfo row={row} />
              <Typography.Text type="secondary">{[row.owner, row.shippedOn, row.overdue && "逾期"].filter(Boolean).join(" · ")}</Typography.Text>
              <ShipmentTracking row={row} edit={openRowAction} />
              <ul translate="no" className={styles.shipmentItems}>{row.itemSummaries?.length ? row.itemSummaries.map((item, index) =>
                <li key={index}>{[item.model || row.models[index], torqueSummary(item, row),
                  item.quantity == null ? undefined : `数量 ${item.quantity}`].filter(Boolean).join(" · ")}</li>) :
                row.models.map((model, index) => <li key={index}>{model}</li>)}</ul>
              {rowActions(row)}
            </Card>)}</div>}
          <Pagination simple current={page} pageSize={pageSize} total={result?.total ?? 0} onChange={changePage} showSizeChanger pageSizeOptions={[20, 50, 100]} />
        </> : <ResponsiveTable cacheKey="sample-list" bottomScrollbar={false} minWidth={1300} tableLayout="fixed" size="small" rowKey="id"
          loading={!result && !listError} dataSource={result?.rows ?? []}
          columns={[...columns(view, page, pageSize, pick, row => <ShipmentTracking row={row} edit={openRowAction} />), { title: '操作', width: 160,
            render: (_, row) => rowActions(row) }]}
          pagination={{ current: page, pageSize, total: result?.total ?? 0, showSizeChanger: true, pageSizeOptions: [20, 50, 100], onChange: changePage }} />}
      </div>}
    </>}
    <Drawer open={Boolean(selected)} title={opened ? '样品单 ' + opened.number : '样品单'} size={isMobile ? '100%' : 880}
      extra={<Button type="primary" icon={<ArrowLeftOutlined />} onClick={() => { setShowArchives(false); pick(); }}>返回清单</Button>}
      closable={false} onClose={() => pick()} destroyOnHidden>
      {detailError && <Alert type="error" showIcon title={detailError} />}
      {current?.status === 'pending_review' && current.creatorId === user?.id &&
        <Button icon={<LinkOutlined />} onClick={() => void copyReviewLink(current)} className={styles.copyReviewLink}>复制审核链接</Button>}
      {current ? <SampleDetailView detail={current} engineeringAccess={engineeringAccess} busy={busy}
        onAction={value => startAction(current, value)} onApprove={approveSample}
        onNewRelated={() => openDraft(current)} onSource={pick} /> :
        opened && 'sources' in opened ? <SampleHistoryDetailView detail={opened} /> : !detailError && <Spin />}
    </Drawer>
    {(registrationOpen || actionDialog?.action === 'editRegistration') && <SampleShipmentRegistrationDialog people={options?.sales ?? []}
      existing={actionDialog?.action === 'editRegistration' ? actionDialog.detail : undefined} onConflict={bump}
      onClose={() => { setRegistrationOpen(false); setActionDialog(undefined); }} onSaved={sample => {
        if (actionDialog?.action === 'editRegistration') {
          setActionDialog(undefined);
          setDetail(previous => previous?.id === sample.id ? sample : previous);
          bump();
          void message.success('寄样记录已更新');
          return;
        }
        setRegistrationOpen(false);
        setDetail(sample);
        pick(sample.id);
        bump();
        void message.success('已登记工程寄样');
      }} />}
    <Modal open={Boolean(request)} width={1080} centered title={request?.sourceId ? '复寄样品' : '新建样品单'} footer={null}
      destroyOnHidden onCancel={() => { if (!busy) setRequest(undefined); }} closable={!busy} mask={{ closable: !busy }}>
      {request && <SampleRequestForm key={request.draftId ?? request.sourceId ?? 'new'} initial={request} sourceNumber={request.sourceNumber}
        draftId={request.draftId} draftText={request.draftText} onSaveDraft={value => void saveDraft(value)}
        busy={busy} error={formError} people={options?.sales ?? []}
        onCancel={() => setRequest(undefined)} onSave={values => void create(values)} />}
    </Modal>
    {actionDialog && actionDialog.action !== 'editRegistration' && <SampleActionDialog key={actionDialog.detail.id + actionDialog.action}
      detail={actionDialog.detail} action={actionDialog.action} options={options}
      userId={user?.id} admin={admin} busy={busy} error={formError} onClose={() => setActionDialog(undefined)}
      onSubmit={values => run(actionDialog.detail, actionDialog.action, values)} />}
  </section>;
}
