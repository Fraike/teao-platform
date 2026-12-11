import { DatePicker } from 'antd';
import dayjs from 'dayjs';
import styles from './Samples.module.css';

interface Props {
  id?: string;
  value?: string;
  maxDate?: string;
  onChange?: (value?: string) => void;
}

const format = 'YYYY-MM-DD';

export function SampleDatePicker({ id, value, maxDate, onChange }: Props) {
  return <DatePicker id={id} className={styles.datePicker} format={format} placeholder="选择日期"
    maxDate={maxDate ? dayjs(maxDate) : undefined} value={value ? dayjs(value) : null}
    onChange={date => onChange?.(date?.format(format))} />;
}
