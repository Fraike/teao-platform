import { Button, DatePicker, Space } from "antd";
import dayjs from "dayjs";
import { defaultWinterPeriod, type WinterPeriod } from "../../lib/standardWinterPeriod";
import styles from "./StandardFormModal.module.css";

interface Props {
  value?: WinterPeriod;
  onChange?: (dates: WinterPeriod) => void;
}

export function WinterPeriodPicker({ value = ["", ""], onChange }: Props) {
  // Independent panels allow a recurring period that crosses New Year, including Feb 29.
  const picker = (index: 0 | 1, label: string) => (
    <DatePicker aria-label={label} placeholder={label} format="MM月DD日" inputReadOnly
      allowClear={false} showNow={false} classNames={{ popup: { root: styles.monthDay } }}
      minDate={dayjs("2000-01-01")} maxDate={dayjs("2000-12-31")}
      defaultPickerValue={dayjs("2000-" + (value[index] || defaultWinterPeriod[index]))}
      value={value[index] ? dayjs("2000-" + value[index]) : null}
      onChange={date => {
        const next: WinterPeriod = [...value];
        next[index] = date?.format("MM-DD") ?? "";
        onChange?.(next);
      }} />
  );
  return <Space wrap>
    {picker(0, "开始月日")}至{picker(1, "结束月日")}
    <Button type="link" size="small" onClick={() => onChange?.(["", ""])}>清空</Button>
  </Space>;
}
