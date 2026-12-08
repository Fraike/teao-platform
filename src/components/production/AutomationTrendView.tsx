import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import { Alert, Button, Checkbox, DatePicker, Empty, Segmented, Select, Skeleton } from 'antd';
import { api } from '../../lib/api';
import { useTabState } from '../../lib/tabPageContext';
import type { AutomationTrend, AutomationTrendMetric, AutomationTrendViewMode } from '../../types/automationData';
import { trendTimeLabel } from '../../lib/automationDisplay';
import { AutomationTrendPlot } from './AutomationTrendPlot';
import styles from './AutomationTrendView.module.css';

dayjs.extend(utc);

type TimeRange = [string, string];
const inputFormat = 'YYYY-MM-DDTHH:mm:ss';
const displayFormat = 'YYYY-MM-DD HH:mm:ss';
const maxDuration = 7 * 86400000;
const stations = [0, 1] as const;
const metricOptions: Array<{ label: string; value: AutomationTrendMetric }> = [
  { label: '实时力值', value: 'realtime' },
  { label: '平均值', value: 'average' },
  { label: '最大值', value: 'max' },
];

function recentHours(): TimeRange {
  const now = Math.floor(Date.now() / 1000) * 1000;
  return [trendTimeLabel(now - 2 * 3600000).replace(' ', 'T'), trendTimeLabel(now).replace(' ', 'T')];
}

export function AutomationTrendView({ deviceId }: { deviceId: string }) {
  const [range, setRange] = useTabState<TimeRange>('automation-trend-short-range', recentHours);
  const [draft, setDraft] = useState<TimeRange>(range);
  const [metric, setMetric] = useTabState<AutomationTrendMetric>('automation-trend-metric', 'realtime');
  const [view, setView] = useTabState<AutomationTrendViewMode>('automation-trend-display', 'smooth');
  const [visible, setVisible] = useState<[boolean, boolean]>([true, true]);
  const [inputError, setInputError] = useState('');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: AutomationTrend; error?: string }>();
  const from = Date.parse(range[0] + '+08:00');
  const to = Date.parse(range[1] + '+08:00');
  const query = new URLSearchParams({ device: deviceId, from: String(from), to: String(to), metric, view }).toString();
  const key = query + '#' + revision;

  useEffect(() => {
    const controller = new AbortController();
    void api.get<AutomationTrend>('/api/automation-data/trend?' + query, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : '无法读取力值趋势' });
      });
    return () => controller.abort();
  }, [query, key]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = Date.parse(draft[0] + '+08:00');
    const end = Date.parse(draft[1] + '+08:00');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > maxDuration) {
      setInputError('请选择有效起止时间，结束时间须晚于开始时间，且跨度不超过 7 天。');
      return;
    }
    setInputError('');
    setRange(draft);
    setRevision(value => value + 1);
  }

  const loading = result?.key !== key;
  const trend = loading ? undefined : result?.data;
  const error = loading ? '' : result?.error;

  return (
    <div className={styles.view}>
      <form className={styles.controls} onSubmit={submit}>
        <label htmlFor="automation-trend-from">开始时间（北京时间）
          <DatePicker id="automation-trend-from" format={displayFormat} showNow={false} showTime={{ format: 'HH:mm:ss' }}
            value={draft[0] ? dayjs.utc(draft[0]) : null}
            onChange={value => setDraft(previous => [value?.format(inputFormat) ?? '', previous[1]])} />
        </label>
        <label htmlFor="automation-trend-to">结束时间（北京时间）
          <DatePicker id="automation-trend-to" format={displayFormat} showNow={false} showTime={{ format: 'HH:mm:ss' }}
            value={draft[1] ? dayjs.utc(draft[1]) : null}
            onChange={value => setDraft(previous => [previous[0], value?.format(inputFormat) ?? ''])} />
        </label>
        <div className={styles.actions}>
          <Button type="primary" htmlType="submit">查询</Button>
          <Button onClick={() => {
            const next = recentHours();
            setDraft(next);
            setRange(next);
            setInputError('');
            setRevision(value => value + 1);
          }}>最近 2 小时</Button>
        </div>
      </form>
      {inputError && <Alert showIcon type="warning" title={inputError} />}
      <div className={styles.legend}>
        <Segmented<AutomationTrendViewMode> aria-label="曲线显示方式" value={view} onChange={setView}
          options={[{label:'平滑曲线',value:'smooth'},{label:'原始数据',value:'raw'}]} />
        <Select aria-label="力值指标" options={metricOptions} value={metric} onChange={setMetric} />
        {stations.map(index => (
          <Checkbox key={index} checked={visible[index]} onChange={event => {
            const checked = event.target.checked;
            setVisible(previous => index === 0 ? [checked, previous[1]] : [previous[0], checked]);
          }}>
            <span className={index === 0 ? styles.firstStation : styles.secondStation}> {index + 1}号位</span>
          </Checkbox>
        ))}
      </div>
      {loading && <Skeleton active paragraph={{ rows: 6 }} />}
      {error && <Alert showIcon type="error" title={error}
        action={<Button size="small" onClick={() => setRevision(value => value + 1)}>重试</Button>} />}
      {trend?.gap && <Alert type="warning" showIcon
        title={'已知采集缺口 ' + trend.gap.map(trendTimeLabel).join(' 至 ')} />}
      {trend && (
        <>
          <div className={styles.summaries}>
            {stations.filter(index => visible[index]).map(index => {
              const item = trend.stations[index];
              return (
                <div key={index}>
                  <strong>{index + 1}号位</strong>
                  {item ? (
                    <>
                      <span>最低值 <b>{item.min}</b></span>
                      <span>最高值 <b>{item.max}</b></span>
                      <span>波动幅度 <b>{Number(item.range.toPrecision(12))}</b></span>
                      {trend.view === 'smooth' && (trend.filtered?.[index] ?? 0) > 0 &&
                        <span>异常点 <b>{trend.filtered[index]}</b></span>}
                    </>
                  ) : <span>无有效数据</span>}
                </div>
              );
            })}
          </div>
          {trend.stations.some((item, index) => item && visible[index])
            ? <AutomationTrendPlot key={key} trend={trend} visible={visible} />
            : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={visible.some(Boolean) ? '所选时段无有效力值' : '请选择至少一个工位'} />}
          <span className={styles.note}>
            无有效读数的长空档已折叠，斜线标出断轴。读数显示实际采集时间。
            {trend.view === 'smooth' && ' 菱形为异常点，超出曲线量程的异常点标在边缘，可点击查看原值。'}
          </span>
        </>
      )}
    </div>
  );
}
