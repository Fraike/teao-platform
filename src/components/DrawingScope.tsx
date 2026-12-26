import { useState, type ReactElement } from 'react';
import { Button, Popover } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';
import type { ProductArchive, ProductDrawing } from '../types/product';
import styles from './ProductDrawings.module.css';

export function DrawingScope({ product, drawings, ids, children }: {
  product: ProductArchive; drawings: ProductDrawing[]; ids: string[]; children: ReactElement;
}) {
  const [open,setOpen] = useState(false);
  const content = <div className={styles.scopeDetails}>
    <strong>内部料号 {product.internalNumber}</strong>
    {ids.map(id => {
      const s = product.standards.find(item => item.id === id);
      return s ? <section key={id}>
        <strong>{s.customer}</strong>
        <div>客户料号 {s.customerPartNo || '—'}</div>
        <div>产品型号 {s.model || '—'}</div>
        <div>项目代号 {s.vehicleModel || '—'}</div>
        <div>关联标准 V{s.versionNo}</div>
      </section> : <section key={id}>原关联标准已失效</section>;
    })}
    {drawings.length ? drawings.map(d => <section key={d.id}>
      <strong>{d.drawingNo} · {d.version}</strong>
      <div>{d.standardIds.length ? '客户专用图' : '通用图'} · {d.filename}</div>
    </section>) : <div>暂无适用图纸</div>}
  </div>;
  return <Popover content={content} open={open} onOpenChange={setOpen} trigger={['hover','click']} placement="topLeft">
    <div className={styles.scopeTrigger}>
      <div className={styles.scopeValue} onClick={event=>event.stopPropagation()}>{children}</div>
      <Button type="text" size="small" aria-label="查看完整适用范围" icon={<InfoCircleOutlined />} />
    </div>
  </Popover>;
}
