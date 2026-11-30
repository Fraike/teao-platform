export type TrendInterval = [number, number];

export const trendGapMs = 60000;

export function trendLineBreak(from: number, to: number, gap?: TrendInterval | null) {
  return to - from > trendGapMs || !!gap && from < gap[1] && to > gap[0];
}

export function compactTrendAxis(intervals: TrendInterval[], knownGap?: TrendInterval | null) {
  const spans: TrendInterval[] = [];
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = spans.at(-1);
    if (last && (start <= last[1] || !trendLineBreak(last[1], start, knownGap))) {
      last[1] = Math.max(last[1], end);
    } else spans.push([start, end]);
  }

  const weights = spans.map(([start, end]) => Math.max(1000, end - start));
  const active = weights.reduce((sum, width) => sum + width, 0);
  const spacer = Math.min(5000, active / Math.max(1, (spans.length - 1) * 12));
  const total = active + spacer * Math.max(0, spans.length - 1);
  let offset = 0;
  const positioned = spans.map(([start, end], index) => {
    const span = { start, end, offset, width: weights[index] };
    offset += span.width + spacer;
    return span;
  });
  const breaks = positioned.slice(1).map(span => (span.offset - spacer / 2) / total);

  function position(time: number) {
    if (!positioned.length) return 0.5;
    // Each plotted reading belongs to a merged span, in chronological order.
    let left = 0;
    let right = positioned.length - 1;
    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      if (positioned[middle].end < time) left = middle + 1;
      else right = middle;
    }
    const span = positioned[left];
    const fraction = span.end === span.start ? 0.5 : Math.min(1, Math.max(0, (time - span.start) / (span.end - span.start)));
    return (span.offset + span.width * fraction) / total;
  }

  return { position, breaks };
}
