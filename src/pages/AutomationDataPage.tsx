import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, DatePicker, Segmented, Select, Skeleton, Tabs, Tag } from 'antd';
import type { TableColumnsType } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { AutomationTrendView } from '../components/production/AutomationTrendView';
import { AutomationStatistics } from '../components/production/AutomationStatistics';
import { AutomationSourceCard } from '../components/production/AutomationSourceCard';
import { automationStates, automationTimeLabel } from '../lib/automationDisplay';
import { AutomationDeviceCard } from '../components/production/AutomationDeviceCard';
import { ResponsiveTable } from '../components/ResponsiveTable';
import { api, isApiError } from '../lib/api';
import { useTabPageAdapter, useTabState } from '../lib/tabPageContext';
import type { AutomationDeviceOption, AutomationRecord, AutomationRecordKind, AutomationResponse } from '../types/automationData';
import styles from './AutomationDataPage.module.css';

type DateRange = [string, string];

const testFields = ['1号位实时值', '1号位平均值', '1号位最大值', '2号位实时值', '2号位平均值', '2号位最大值'];
const countFields = ['累计产量', '1号位累计 OK', '2号位累计 OK', '1号位累计 NG', '2号位累计 NG'];

function todayRange(): DateRange {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format();
  return [today, today];
}

function recordColumns(kind: AutomationRecordKind): TableColumnsType<AutomationRecord> {
  return [
    { title: kind === 'test' ? '记录时间' : '采集时间', dataIndex: 'time', width: 166, render: automationTimeLabel },
    ...(kind === 'test' ? testFields : countFields).map((title, index) => ({
      title,
      key: title,
      align: 'right' as const,
      render: (_: unknown, row: AutomationRecord) => row.values[index] ?? '—',
    })),
  ];
}

export function AutomationDataPage() {
  useTabPageAdapter();
  const [[from, to], setRange] = useTabState<DateRange>('automation-range', todayRange);
  const [selectedId, setSelectedId] = useTabState('automation-device', '');
  const [devices, setDevices] = useState<AutomationDeviceOption[]>([]);
  const [tab, setTab] = useTabState('automation-tab', 'statistics');
  const [kind, setKind] = useTabState<AutomationRecordKind>('automation-kind', 'test');
  const [recordView, setRecordView] = useTabState<'table' | 'trend'>('automation-record-view', 'table');
  const [page, setPage] = useTabState('automation-page', 1);
  const showTrend = tab === 'records' && kind === 'test' && recordView === 'trend';
  const [includeEmpty, setIncludeEmpty] = useTabState('automation-include-empty', false);
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{ key: string; query: string; data?: AutomationResponse }>();
  const query = new URLSearchParams({
    from, to, kind, page: String(page), includeEmpty: kind === 'test' && includeEmpty ? '1' : '0',
  }).toString();
  const requestQuery = selectedId ? query + '&device=' + encodeURIComponent(selectedId) : query;
  const requestKey = requestQuery + '#' + revision;
  const loading = response?.key !== requestKey;
  const data = response?.query === requestQuery ? response.data : undefined;
  const error = !loading && !data;

  useEffect(() => {
    const controller = new AbortController();
    api.get<AutomationResponse>('/api/automation-data?' + requestQuery, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setDevices(data.devices);
        setResponse({ key: requestKey, query: requestQuery, data });
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (selectedId && isApiError(error) && error.status === 404) {
          setSelectedId('');
          setPage(1);
          return;
        }
        setResponse({ key: requestKey, query: requestQuery });
      });
    return () => controller.abort();
  }, [requestQuery, requestKey, selectedId, setSelectedId, setPage]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) setRevision(value => value + 1);
    }, 60000);
    return () => window.clearInterval(timer);
  }, []);

  function changeRange(value: [Dayjs | null, Dayjs | null] | null) {
    if (!value?.[0] || !value[1]) return;
    setRange([value[0].format('YYYY-MM-DD'), value[1].format('YYYY-MM-DD')]);
    setPage(1);
  }

  const cached = response?.data;
  const latest = !selectedId || cached?.device.id === selectedId ? cached : undefined;
  const deviceName = devices.find(device => device.id === selectedId)?.label ?? latest?.device.label;
  const status = latest?.status;
  const device = latest?.device;
  const trendDeviceId = selectedId || device?.id;
  const machine = automationStates[device?.state ?? 'unknown'];
  const storage = status?.storage;
  const diskFree = storage ? (storage.freeBytes / 1024 ** 3).toFixed(2) : '';
  const rangeValue: [Dayjs, Dayjs] = [dayjs(from), dayjs(to)];

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div>
          <h1>自动化数据</h1>
          <div className={styles.deviceName}>
            {deviceName ?? '设备加载中'}
            <Tag color={machine.color}>{machine.label}</Tag>
          </div>
        </div>
        <div className={styles.sync}>
          <span>最近成功采集</span>
          <strong>{status?.lastSuccess ? automationTimeLabel(status.lastSuccess) : '—'}</strong>
        </div>
      </header>

      <div className={styles.filters}>
        <Select
          aria-label="选择设备"
          placeholder="选择设备"
          className={styles.deviceSelect}
          value={selectedId || devices[0]?.id}
          options={devices.map(({ id, label }) => ({ value: id, label }))}
          onChange={id => { setSelectedId(id); setPage(1); }}
        />
        <span className={styles.filterLabel}>统计日期</span>
        <div className={styles.date}>
          <DatePicker.RangePicker
            value={rangeValue}
            allowClear={false}
            onChange={changeRange}
            disabledDate={(date, info) => !!info.from && Math.abs(date.startOf('day').diff(info.from.startOf('day'), 'day')) > 365}
          />
        </div>
        <Button onClick={() => { setRange(todayRange()); setPage(1); }}>今天</Button>
        <Button className={styles.refresh} icon={<ReloadOutlined />} loading={loading} onClick={() => setRevision(value => value + 1)}>
          刷新
        </Button>
      </div>

      {error && <Alert showIcon type="error" title="自动化数据读取失败，请重试。" />}
      {status && !status.enabled && <Alert showIcon type="info" title="云 PLC 定时采集尚未启用。" />}
      {status?.enabled && !status.lastSuccess && !status.lastFailure && <Alert showIcon type="info" title="等待首次采集完成。" />}
      {storage?.diskWarning && <Alert showIcon type={storage.paused ? 'error' : 'warning'}
        title={'磁盘可用 ' + diskFree + ' GiB，低于 8 GiB。'}
        description={storage.paused ? '采集已暂停，释放空间后将自动重试。' : '请评估扩容或异地归档。'} />}
      {storage?.budgetWarning && <Alert showIcon type="warning" title="自动化数据库及写入日志已达到 2 GiB 预算，请评估归档或扩容。" />}
      {status?.lastFailure && <Alert showIcon type="warning" title={'采集未完成 ' + automationTimeLabel(status.lastFailure) + '，下次将自动重试。'} />}
      {status?.gap && <Alert showIcon type="warning" title={'部分测试历史已超出云端保留范围。已识别缺口 ' + status.gap.map(automationTimeLabel).join(' 至 ')} />}

      <div className={styles.dashboard}>
        <section className={styles.main} aria-label="统计与记录">
          <Tabs activeKey={tab} onChange={setTab} items={[
            { key: 'statistics', label: '生产统计', children: !error && (
              loading && !data ? <Skeleton active paragraph={{ rows: 5 }} /> : <AutomationStatistics summary={data?.summary} />
            ) },
            { key: 'records', label: '采集记录', children: (
              <>
                <div className={styles.recordFilters}>
                  <Select aria-label="记录类型" value={kind}
                    options={[{ value: 'test', label: '测试记录' }, { value: 'counts', label: '计数快照' }]}
                    onChange={value => { setKind(value); setPage(1); }} />
                  {kind === 'test' && <Segmented aria-label="测试记录视图" value={recordView} onChange={setRecordView}
                    options={[{ label: '表格', value: 'table' }, { label: '曲线', value: 'trend' }]} />}
                  {kind === 'test' && !showTrend && <Checkbox checked={includeEmpty}
                    onChange={event => { setIncludeEmpty(event.target.checked); setPage(1); }}>包含空样本</Checkbox>}
                </div>
                {showTrend ? (trendDeviceId && <AutomationTrendView deviceId={trendDeviceId} />)
                  : <ResponsiveTable<AutomationRecord>
                  size="small" rowKey="time" minWidth={760} columns={recordColumns(kind)}
                  loading={loading && !data} dataSource={data?.records.rows}
                  pagination={{
                    current: page, pageSize: 50, total: latest?.records.total ?? 0, showSizeChanger: false, onChange: setPage,
                  }}
                />}
              </>
            ) },
          ]} />
        </section>
        <aside className={styles.sidebar} aria-label="设备详情">
          {device && <AutomationDeviceCard device={device} />}
          {latest?.source && <AutomationSourceCard key={latest.device.id} deviceId={latest.device.id} source={latest.source} />}
        </aside>
      </div>
    </div>
  );
}
