import { Button, Popover } from 'antd';
import { QuestionCircleOutlined } from '@ant-design/icons';
import styles from './Samples.module.css';

export function WaybillExample() {
  return <Popover trigger={['hover', 'focus', 'click']} placement="top" title="顺丰截图示例"
    content={<div className={styles.waybillExample}>
      <div className={styles.exampleCard} role="img" aria-label="示例运单，上方为单号，左侧为寄件人，右侧为收件人">
        <strong>顺丰速运 · 示例</strong>
        <div>
          <div>运单号 SF 0000 0000 00000</div>
          <div className={styles.exampleRoute}>
            <span>东莞市<small>张三</small></span>
            <span>→</span>
            <span>宁波市<small>李四</small></span>
          </div>
        </div>
      </div>
      请只截一张卡片，保留完整单号、两侧城市和姓名，尽量少留白。
    </div>}>
    <Button type="text" size="small" aria-label="查看顺丰截图示例" icon={<QuestionCircleOutlined />} />
  </Popover>;
}
