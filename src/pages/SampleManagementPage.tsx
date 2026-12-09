import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, DatePicker, Drawer, Dropdown, Input, Modal, Segmented, Select, Space, Spin, Tag, Typography } from 'antd';
import { ArrowLeftOutlined, DownOutlined, FilterOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { MenuProps, TableProps } from 'antd';
import { useSearchParams } from 'react-router-dom';
import { ResponsiveTable } from '../components/ResponsiveTable';
import { SampleActionDialog } from '../components/samples/SampleActionDialog';
import { SampleDetailView } from '../components/samples/SampleDetailView';
import { SampleRequestForm } from '../components/samples/SampleRequestForm';
import { SampleArchives } from '../components/samples/SampleArchives';
import { SampleHistoryDetailView } from '../components/samples/SampleHistoryDetailView';
import { SampleTutorial } from '../components/samples/SampleTutorial';
import { SampleShipmentRegistrationDialog } from '../components/samples/SampleShipmentRegistrationDialog';
import { SAMPLE_ENGINEERING, SAMPLE_SALES, SAMPLE_STAGE_LABELS, sampleStatusLabel } from '../../server/shared/sample-access.ts';
import { displaySampleTime, sampleError, samplesApi } from '../lib/samples';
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
  recipient: source?.recipient ?? {}, items: source?.items.map(({ model, requestedTorque, torqueSource, spec, quantity, productId, productName, productNumber }) =>
    ({ model, requestedTorque, torqueSource, spec, quantity, productId, productName, productNumber })) ?? [{ model: '' }],
});

function columns(view: SampleView, open: (id: string) => void): NonNullable<TableProps<SampleListRow>['columns']> {
  return [
    { title: '样品单号', key: 'number', width: 160, render: (_, row) =>
      <Button type="link" size="small" onClick={() => open(row.id)}>{row.number}</Button> },
    { title: '客户', dataIndex: 'customer', width: 132, ellipsis: true, render: value => value || '—' },
    { title: '型号', dataIndex: 'models', width: 145, render: (models: string[]) =>
      <span className={styles.modelSummary} title={models.join('、')}>{models.join('、')}</span> },
    { title: '状态', key: 'status', width: 124, render: (_, row) => <Space size={3} wrap>
      <Tag color={row.historical ? undefined : row.status === 'shipped' || row.status === 'completed' ? 'green' : 'blue'}>
        {row.historical ? '历史已结束' : sampleStatusLabel(row.status)}
      </Tag>
      {row.status === 'pending_inspection' && <Typography.Text type="secondary">等检验</Typography.Text>}
      {row.status === 'pending_review' && <Typography.Text type="secondary">等审核</Typography.Text>}
      {row.engineeringRegistration && <Tag>工程补登</Tag>}
      {row.overdue && <Tag color="red">逾期</Tag>}
    </Space> },
    { title: view === 'sales' ? '跟单负责人' : '当前处理人', dataIndex: 'owner', width: 110, ellipsis: true,
      render: value => value || '—' },
    { title: '寄送日期', width: 130,
      render: (_, row) => row.shippedOn ? '已寄 ' + row.shippedOn : row.dueOn ? '预计 ' + row.dueOn : '—' },
    ...(view === 'sales' ? [{ title: '客户项目号', dataIndex: 'project', width: 112, ellipsis: true, responsive: ['xl' as const] }] : []),
    { title: '记录时间', dataIndex: 'createdAt', width: 154, responsive: ['lg'],
      render: (value: string, row) => row.historical ? value || '—' : displaySampleTime(value) },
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
  const { message, modal } = App.useApp();
  const user = useAuthStore(state => state.user);
  const { active } = useTabPage();
  const [search, setSearch] = useSearchParams();
  const [showArchives, setShowArchives] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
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
  const [action, setAction] = useState<SampleAction>();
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

  const query = new URLSearchParams({ view, page: String(page), ...(pending ? { pending: 'true' } : {}) });
  for (const [key, value] of Object.entries({ ...filters, ...debounced })) if (value) query.set(key, value);
  const listQuery = query.toString();
  const bump = () => setRefresh(value => value + 1);

  const listRefresh = useCallback(async (signal: AbortSignal) => {
    try {
      const { data } = await samplesApi.list(listQuery, signal);
      if (signal.aborted) return;
      setList({ query: listQuery, ...data });
      setListError('');
    } catch (error) {
      if (signal.aborted) return;
      setListError(sampleError(error));
      if (isApiError(error) && (error.status === 401 || error.status === 403)) setList(undefined);
    }
  }, [listQuery]);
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
  useSamplePolling(active && Boolean(selected) && !action, refresh, detailRefresh);

  const pick = (id?: string) => {
    const next = new URLSearchParams(search);
    if (id) next.set('sampleId', id);
    else next.delete('sampleId');
    setDetailError('');
    setAction(undefined);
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
  async function run(values: Record<string, unknown>) {
    if (!current || !action) return;
    setBusy(true);
    setFormError('');
    try {
      const { data } = await samplesApi.act(current.id, current.version, action, values);
      setDetail(data);
      setAction(undefined);
      bump();
      void message.success('样品单已更新');
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        setAction(undefined);
        bump();
        void message.warning(error.message);
      } else setFormError(sampleError(error));
    } finally { setBusy(false); }
  }

  const result = list?.query === listQuery ? list : undefined;
  const owners = view === 'sales' ? options?.sales ?? [] :
    [...new Map([...(options?.engineers ?? []), ...(options?.sales ?? [])].map(person => [person.id, person])).values()];
  const moreActions: MenuProps['items'] = [
    { key: 'draft', label: '继续草稿', disabled: loadingDraft, onClick: () => void continueDraft() },
    ...(engineeringAccess && !archive
      ? [{ key: 'register', label: '工程补登寄出', onClick: () => setRegistrationOpen(true) }] : []),
    ...(archiveAccess && !archive
      ? [{ key: 'archive', label: '原表档案', onClick: () => setShowArchives(true) }] : []),
  ];
  if (!archive) moreActions.push(
    { type: 'divider' },
    { key: 'refresh', label: '刷新清单', icon: <ReloadOutlined />, onClick: bump },
  );
  return <section className={styles.page}>
    <header className={styles.pageHeader}>
      <div className={styles.pageHeading}>
        {archive && <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setShowArchives(false)}>
          返回样品寄送清单
        </Button>}
        <Typography.Title level={3} className={styles.pageTitle}>{archive ? '样品原表档案' : '样品寄送清单'}</Typography.Title>
        <Button type="primary" icon={<PlusOutlined />} loading={!options && !optionsError} onClick={() => openDraft()}>新建样品单</Button>
      </div>
      <Space className={styles.pageActions} size={8} wrap>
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
            <label className={styles.filter}><span className={styles.filterLabel}>客户</span>
              <Input allowClear placeholder="搜索客户" value={filters.customer}
                onChange={event => changeFilter({ customer: event.target.value })} /></label>
            <label className={styles.filter}><span className={styles.filterLabel}>产品型号</span>
              <Input allowClear placeholder="搜索型号" value={filters.model}
                onChange={event => changeFilter({ model: event.target.value })} /></label>
            <div className={styles.filter}><span className={styles.filterLabel} id="sample-status-label">状态</span>
              <Select aria-labelledby="sample-status-label" allowClear placeholder="全部状态" value={filters.status}
                onChange={status => changeFilter({ status })}
                options={[...Object.entries(SAMPLE_STAGE_LABELS).map(([value, label]) => ({ value, label })),
                  { value: 'historical', label: '历史已结束' }]} /></div>
          </div>
          <Button icon={<FilterOutlined />} aria-expanded={showAdvancedFilters} aria-controls="sample-advanced-filters"
            onClick={() => setShowAdvancedFilters(value => !value)}>{showAdvancedFilters ? '收起筛选' : '更多筛选'}</Button>
        </div>
        <div id="sample-advanced-filters" className={styles.advancedFilters} hidden={!showAdvancedFilters}>
          <div className={styles.filter}><span className={styles.filterLabel} id="sample-origin-label">记录来源</span>
            <Select aria-labelledby="sample-origin-label" value={filters.origin ?? 'all'} onChange={origin => changeFilter({ origin })}
              options={[{ value: 'all', label: '全部' }, { value: 'current', label: '现办' },
                { value: 'history', label: '历史' }]} /></div>
          <div className={styles.filter}><span className={styles.filterLabel} id="sample-owner-label">负责人</span>
            <Select aria-labelledby="sample-owner-label" allowClear placeholder="全部负责人" value={filters.owner}
              onChange={owner => changeFilter({ owner })} showSearch={{ optionFilterProp: 'label' }}
              options={owners.map(person => ({ value: person.id, label: person.name }))} /></div>
          <div className={styles.filter}><span className={styles.filterLabel} id="sample-date-label">日期类型</span>
            <Select aria-labelledby="sample-date-label" value={filters.date ?? 'created'} onChange={date => changeFilter({ date })}
              options={[{ value: 'created', label: '申请日期' }, { value: 'due', label: '预计出货日' }, { value: 'shipped', label: '实际出货日' }]} /></div>
          <div className={styles.filter}><span className={styles.filterLabel}>日期区间</span>
            <DatePicker.RangePicker aria-label="日期区间" onChange={(_, dates) => changeFilter({ from: dates[0], to: dates[1] })} /></div>
        </div>
    </Card>}
    {archive ? <SampleArchives /> : <>
      {(listError || optionsError) && <Alert type="error" showIcon title={listError || optionsError} />}
      {(!listError || result) && <div className={styles.listPanel}>
        <ResponsiveTable cacheKey="sample-list" minWidth={800} size="small" rowKey="id"
          loading={!result && !listError} dataSource={result?.rows ?? []}
          columns={[...columns(view, pick), { title: '操作', width: 72,
            render: (_, row) => !row.historical && (row.status === 'shipped' || row.status === 'completed')
              ? <Button type="link" size="small" aria-label={'复寄 ' + row.number} loading={loadingSource === row.id}
                disabled={Boolean(loadingSource) && loadingSource !== row.id} onClick={() => void resendFrom(row.id)}>复寄</Button>
              : null }]}
          pagination={{ current: page, pageSize: 30, total: result?.total ?? 0, showSizeChanger: false, onChange: setPage }} />
      </div>}
    </>}
    <Drawer open={Boolean(selected)} title={opened ? '样品单 ' + opened.number : '样品单'} width={window.innerWidth < 900 ? '100%' : 880}
      extra={<Button type="primary" icon={<ArrowLeftOutlined />} onClick={() => { setShowArchives(false); pick(); }}>返回清单</Button>}
      closable={false} onClose={() => pick()} destroyOnHidden>
      {detailError && <Alert type="error" showIcon title={detailError} />}
      {current ? <SampleDetailView detail={current} engineeringAccess={engineeringAccess} onAction={value => { setFormError(''); setAction(value); }}
        onNewRelated={() => openDraft(current)} onSource={pick} /> :
        opened && 'sources' in opened ? <SampleHistoryDetailView detail={opened} /> : !detailError && <Spin />}
    </Drawer>
    {registrationOpen && <SampleShipmentRegistrationDialog people={options?.sales ?? []}
      onClose={() => setRegistrationOpen(false)} onSaved={sample => {
        setRegistrationOpen(false);
        setDetail(sample);
        pick(sample.id);
        bump();
        void message.success('已补登寄出记录');
      }} />}
    <Modal open={Boolean(request)} width={1080} centered title={request?.sourceId ? '复寄样品' : '新建样品单'} footer={null}
      destroyOnHidden onCancel={() => { if (!busy) setRequest(undefined); }} closable={!busy} mask={{ closable: !busy }}>
      {request && <SampleRequestForm key={request.draftId ?? request.sourceId ?? 'new'} initial={request} sourceNumber={request.sourceNumber}
        draftId={request.draftId} draftText={request.draftText} onSaveDraft={value => void saveDraft(value)}
        busy={busy} error={formError} people={options?.sales ?? []}
        onCancel={() => setRequest(undefined)} onSave={values => void create(values)} />}
    </Modal>
    {current && action && <SampleActionDialog key={current.id + action} detail={current} action={action} options={options}
      userId={user?.id} admin={admin} busy={busy} error={formError} onClose={() => setAction(undefined)} onSubmit={run} />}
  </section>;
}
