import { Input } from 'antd';
import { inputTorque } from '../../../server/shared/standard-torque.ts';

interface Props {
  id?: string;
  value?: string;
  onChange?: (value: string) => void;
  onBlur?: () => void;
  unit: string;
  range: boolean;
}

export function StandardTorqueInput({ id, value = '', unit, range, onChange, onBlur }: Props) {
  return <Input.TextArea id={id} autoSize={{ minRows: 1, maxRows: 6 }} value={inputTorque(value, unit)}
    placeholder={unit ? range ? '10-20' : '15±10%' : range ? '5-7N' : '8N±1'}
    onChange={event => onChange?.(inputTorque(event.target.value, unit))} onBlur={onBlur} />;
}
