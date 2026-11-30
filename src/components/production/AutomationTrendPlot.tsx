import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { compactTrendAxis, trendLineBreak } from '../../lib/automationTrendAxis';
import type { TrendInterval } from '../../lib/automationTrendAxis';
import { trendTimeLabel } from '../../lib/automationDisplay';
import type { AutomationTrend, AutomationTrendOutlier, AutomationTrendPoint, AutomationTrendValue } from '../../types/automationData';
import styles from './AutomationTrendView.module.css';

const stations = [0, 1] as const;
const colors = ['#17599c', '#a54719'];
const padding = { left: 51, right: 12, top: 15, bottom: 31 };
const valueLabel = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
type Visibility = [boolean, boolean];

function plotValue(value: AutomationTrendValue, smooth: boolean) {
  return smooth ? value.median ?? value.average : value.average;
}

type Reading = { time: number; point: AutomationTrendPoint } | { time: number; outlier: AutomationTrendOutlier };

function plotLayout(trend: AutomationTrend, visible: Visibility) {
  const ranges: TrendInterval[] = [];
  const readings: Reading[] = [];
  const outliers = (trend.outliers ?? []).filter(item => visible[item.station]);
  for (const point of trend.points) {
    const active = point.stations.filter((value, index) => value && visible[index]);
    if (active.length === 0) continue;
    for (const value of active) if (value) ranges.push([value.first, value.last]);
    const value = active[0]!;
    readings.push({ time: (value.first + value.last) / 2, point });
  }
  for (const outlier of outliers) {
    ranges.push([outlier.time, outlier.time]);
    readings.push({ time: outlier.time, outlier });
  }
  readings.sort((a, b) => a.time - b.time);
  return { ...compactTrendAxis(ranges, trend.gap), readings, outliers };
}

function drawTrend(canvas: HTMLCanvasElement, trend: AutomationTrend, visible: Visibility, active: number, layout: ReturnType<typeof plotLayout>) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const plotWidth = Math.max(1, width - padding.left - padding.right);
  const plotHeight = Math.max(1, height - padding.top - padding.bottom);
  const bottom = padding.top + plotHeight;
  const x = (time: number) => padding.left + layout.position(time) * plotWidth;
  const smooth = trend.view === 'smooth';
  const displayed = smooth
    ? trend.points.flatMap(point => point.stations.flatMap((value, index) => value && visible[index] ? [plotValue(value, true)] : []))
    : trend.stations.flatMap((value, index) => value && visible[index] ? [value.min, value.max] : []);
  if (!displayed.length) return;
  const min = Math.min(...displayed);
  const max = Math.max(...displayed);
  const margin = (max - min) * 0.05 || Math.max(1, Math.abs(min) * 0.01);
  const low = min - margin;
  const high = max + margin;
  const y = (value: number) => bottom - (value - low) * plotHeight / (high - low);

  context.font = '11px system-ui';
  context.fillStyle = '#485d73';
  context.strokeStyle = '#d8e1ea';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (let tick = 0; tick <= 4; tick++) {
    const value = high - (high - low) * tick / 4;
    const py = y(value);
    context.beginPath();
    context.moveTo(padding.left, py);
    context.lineTo(width - padding.right, py);
    context.stroke();
    context.fillText(valueLabel(value), padding.left - 6, py, padding.left - 8);
  }

  const labels = width < 440 ? 2 : 4;
  const readings = layout.readings;
  context.textBaseline = 'top';
  let previousLabel = -Infinity;
  for (let tick = 0; tick <= labels; tick++) {
    const item = readings[Math.round((readings.length - 1) * tick / labels)];
    if (!item) continue;
    const px = x(item.time);
    if (px - previousLabel < 64) continue;
    const label = trendTimeLabel(item.time);
    context.textAlign = tick === 0 ? 'left' : tick === labels || width - px < 54 ? 'right' : 'center';
    context.fillText(label.slice(5, 16), px, bottom + 8);
    previousLabel = px;
  }

  context.save();
  context.beginPath();
  context.rect(padding.left, padding.top, plotWidth, plotHeight);
  context.clip();
  let previousBreak = -Infinity;
  context.strokeStyle = '#667d93';
  for (const gap of layout.breaks) {
    const px = padding.left + plotWidth * gap;
    if (px - previousBreak < 13) continue;
    context.beginPath();
    context.moveTo(px - 4, bottom - 1);
    context.lineTo(px, bottom - 8);
    context.moveTo(px + 1, bottom - 1);
    context.lineTo(px + 5, bottom - 8);
    context.stroke();
    previousBreak = px;
  }

  for (const station of stations) {
    if (!visible[station]) continue;
    const color = colors[station];
    context.lineWidth = 1;
    for (const point of trend.points) {
      const value = point.stations[station];
      if (!value) continue;
      const px = x((value.first + value.last) / 2);
      if (!smooth && trend.mode === 'bucket' && value.count > 1) {
        context.strokeStyle = color + '60';
        context.beginPath();
        context.moveTo(px, y(value.min));
        context.lineTo(px, y(value.max));
        context.stroke();
      }
      context.fillStyle = color;
      context.fillRect(px - 1, y(plotValue(value, smooth)) - 1, 2, 2);
    }

    context.lineWidth = smooth ? 2 : 1.5;
    context.strokeStyle = color;
    context.setLineDash(station === 1 ? [5, 3] : []);
    context.beginPath();
    let previous: { x: number; y: number; time: number } | undefined;
    for (const point of trend.points) {
      const value = point.stations[station];
      if (!value) {
        if (!smooth) previous = undefined;
        continue;
      }
      const px = x((value.first + value.last) / 2);
      const py = y(plotValue(value, smooth));
      if (!previous || trendLineBreak(previous.time, value.first, trend.gap)) {
        context.moveTo(px, py);
      } else if (smooth) {
        const middle = (previous.x + px) / 2;
        // Horizontal controls keep each segment inside the two observed levels.
        context.bezierCurveTo(middle, previous.y, middle, py, px, py);
      } else {
        context.lineTo(px, py);
      }
      previous = { x: px, y: py, time: value.last };
    }
    context.stroke();
    context.setLineDash([]);
  }

  for (const item of layout.outliers) {
    const px = Math.min(width - padding.right - 5, Math.max(padding.left + 5, x(item.time)));
    const py = Math.min(bottom - 5, Math.max(padding.top + 5, y(item.value)));
    context.strokeStyle = colors[item.station];
    context.fillStyle = '#fff';
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(px, py - 4);
    context.lineTo(px + 4, py);
    context.lineTo(px, py + 4);
    context.lineTo(px - 4, py);
    context.closePath();
    context.fill();
    context.stroke();
  }

  const selected = readings[active];
  if (selected) {
    context.strokeStyle = '#455a70';
    context.lineWidth = 1;
    const px = x(selected.time);
    context.beginPath();
    context.moveTo(px, padding.top);
    context.lineTo(px, bottom);
    context.stroke();
  }
  context.restore();
}

export function AutomationTrendPlot({ trend, visible }: { trend: AutomationTrend; visible: Visibility }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [active, select] = useState(-1);
  const layout = useMemo(() => plotLayout(trend, visible), [trend, visible]);
  const index = active < layout.readings.length ? active : -1;
  const selected = layout.readings[index];
  const point = selected && 'point' in selected ? selected.point : undefined;
  const displayedValues = point?.stations.filter((value, station) => value && visible[station]) ?? [];
  const first = displayedValues.length ? Math.min(...displayedValues.map(value => value!.first)) : 0;
  const last = displayedValues.length ? Math.max(...displayedValues.map(value => value!.last)) : 0;

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => drawTrend(element, trend, visible, index, layout);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [index, layout, trend, visible]);

  function choosePoint(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - rect.left - padding.left) / Math.max(1, rect.width - padding.left - padding.right);
    let best = 0;
    let distance = Infinity;
    layout.readings.forEach((item, index) => {
      const candidate = Math.abs(layout.position(item.time) - fraction);
      if (candidate < distance || candidate === distance && 'outlier' in item) {
        best = index;
        distance = candidate;
      }
    });
    select(best);
  }

  function navigate(event: KeyboardEvent<HTMLCanvasElement>) {
    const last = layout.readings.length - 1;
    if (event.key === 'ArrowRight') select(index => Math.min(last, index + 1));
    else if (event.key === 'ArrowLeft') select(index => index < 0 ? last : Math.max(0, index - 1));
    else if (event.key === 'Home') select(0);
    else if (event.key === 'End') select(last);
    else return;
    event.preventDefault();
  }

  return (
    <figure className={styles.plot}>
      <canvas ref={canvas} className={styles.canvas} tabIndex={0} role="img"
        aria-label="力值趋势图。用左右方向键选择数据点。"
        onPointerMove={choosePoint} onPointerDown={choosePoint} onKeyDown={navigate} />
      <figcaption className={styles.readout} aria-live="polite">
        {selected && 'outlier' in selected ? (
          <>
            <strong>{trendTimeLabel(selected.time)}</strong>
            <span>{selected.outlier.station + 1}号位异常点 {valueLabel(selected.outlier.value)}，未参与连线</span>
          </>
        ) : point ? (
          <>
            <strong>{trendTimeLabel(first)}{last > first && ' 至 ' + trendTimeLabel(last)}</strong>
            {stations.filter(index => visible[index]).map(index => {
              const value = point.stations[index];
              return <span key={index}>{index + 1}号位 {value
                ? trend.mode === 'bucket'
                  ? (trend.view === 'smooth' ? '中位数 ' : '均值 ') + valueLabel(plotValue(value, trend.view === 'smooth'))
                    + '，最低 ' + valueLabel(value.min) + '，最高 ' + valueLabel(value.max)
                  : valueLabel(value.average)
                : '无有效数据'}</span>;
            })}
          </>
        ) : '悬停、点击曲线区域或用方向键查看读数。'}
      </figcaption>
    </figure>
  );
}
