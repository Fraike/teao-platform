import { useEffect, useReducer } from "react";
import { isWinterDate, monthDay, splitWinterPeriod, type WinterPeriod } from "../../lib/standardWinterPeriod";
import { createFromIconfontCN } from "@ant-design/icons";
import styles from "./SeasonalTestStandard.module.css";

// No script URL: the custom icon uses only the local SVG.
const SeasonalIcon = createFromIconfontCN({ extraCommonProps: { viewBox: "0 0 24 24" } });

interface SeasonalProps {
  summer?: string;
  winter?: string;
  separatePeriod?: boolean;
  dates?: WinterPeriod;
}

export function SeasonalTestStandard({ summer, winter, separatePeriod, dates }: SeasonalProps) {
  const parsed = separatePeriod ? splitWinterPeriod(winter) : { text: winter ?? "" };
  const winterText = parsed.text;
  const period = dates ?? parsed.dates;
  const hasDates = Boolean(period);
  const [day, refreshDay] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!hasDates) return;
    const msPerDay = 86400000;
    const remaining = msPerDay - (Date.now() + 8 * 3600000) % msPerDay;
    const timer = window.setTimeout(refreshDay, remaining + 100);
    return () => window.clearTimeout(timer);
  }, [hasDates, day]);
  const winterActive = period && isWinterDate(period);
  const hasWinter = Boolean(winterText.trim());
  const value = (text: string) => <span className={`${styles.value} ${/^[\d.\s±%~–—+*/-]{1,18}$/.test(text) ? styles.range : ""}`}>{text}</span>;
  return <div className={styles.seasons}>
    <span className={styles.season} data-active={hasWinter && winterActive === false}>{value(summer?.trim() ? summer : "—")}</span>
    {hasWinter && <span className={styles.season} data-active={winterActive}><SeasonalIcon type="" aria-label="冬季" className={styles.winter}>
      <path fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" d="M12 2v20M3.34 7l17.32 10M3.34 17L20.66 7M9 4l3 3 3-3M9 20l3-3 3 3M3.57 10.6l4.1-1.1-1.1-4.1M17.43 18.6l-1.1-4.1 4.1-1.1M6.57 18.6l1.1-4.1-4.1-1.1M20.43 10.6l-4.1-1.1 1.1-4.1" />
    </SeasonalIcon><span className={styles.label}>冬季 </span>{value(winterText)}</span>}
    {parsed.dates && <span className={styles.period}>{parsed.dates.map(monthDay).join("—")}</span>}
  </div>;
}
