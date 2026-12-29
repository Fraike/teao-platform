import { isRandomTorque, randomTorque } from '../../../server/shared/sample-torque.ts';
import type { SampleListRow } from '../../types/samples';
import styles from './Samples.module.css';

function torqueSummary(item: SampleListRow['itemSummaries'][number], row: SampleListRow) {
  const value = item.requestedTorque || (row.historical ? item.spec : undefined);
  if (!isRandomTorque(value)) return value || '—';
  if (item.actualTorque) return randomTorque + ' · 实测 ' + item.actualTorque;
  return randomTorque + (['completed', 'shipped', 'cancelled'].includes(row.status) ? ' · 未记录' : ' · 待测量');
}

interface ItemLine {
  model: string;
  torques: string[];
  quantity?: number | string;
}

function summarizeItems(row: SampleListRow) {
  const byModel = new Map<string, ItemLine[]>();
  const groups = new Map<string, ItemLine>();
  row.itemSummaries.forEach((item, index) => {
    const model = item.model || row.models[index];
    const quantity = item.quantity;

    const text = torqueSummary(item, row);
    const numeric = /^(\d+(?:\.\d+)?)\s*gf·cm$/i.exec(text.trim())?.[1];
    const torque = numeric ?? text;
    // Only combine comparable, fully specified rows. Preserve repeated identical lines.
    const key = model && numeric && typeof quantity === 'number'
      ? JSON.stringify([model, item.spec, quantity]) : undefined;
    const group = key && groups.get(key);
    if (group && !group.torques.includes(torque)) {
      group.torques.push(torque);
      return;
    }
    const line = { model: model || '—', quantity, torques: [torque] };
    const lines = byModel.get(line.model);
    if (lines) lines.push(line);
    else byModel.set(line.model, [line]);
    if (key) groups.set(key, line);
  });
  return [...byModel.values()].flat();
}

export function ShipmentItemsHeader() {
  return <div className={styles.specQuantity}><span>型号</span><span>扭矩（gf·cm）</span><span>数量</span></div>;
}

export function ShipmentItems({ row, mobile }: { row: SampleListRow; mobile?: boolean }) {
  if (!row.itemSummaries?.length) return <ul className={styles.shipmentItems} translate="no">
    {row.models.map((model, index) => <li key={index}>{model}</li>)}
  </ul>;
  const lines = summarizeItems(row);
  return <div translate="no">
    {mobile && <ShipmentItemsHeader />}
    <ul className={styles.shipmentItems}>
      {lines.map(({ model, torques, quantity }, index) => <li className={styles.specQuantity} key={index}>
        <span>{lines[index - 1]?.model === model ? '' : model}</span>
        <span>{torques.join('、')}</span>
        <span>{torques.length > 1 && '各 '}{quantity ?? '—'}</span>
      </li>)}
    </ul>
  </div>;
}
