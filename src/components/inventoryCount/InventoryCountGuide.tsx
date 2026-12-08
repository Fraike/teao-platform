import { useState } from 'react';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { Button, Card, Modal, Steps, Typography } from 'antd';
import { INVENTORY_COUNT_TOLERANCE_BANDS, INVENTORY_COUNT_TOLERANCE_PERCENT } from '../../../server/shared/inventory-count-tolerance.ts';
import styles from './InventoryCount.module.css';

const bands = INVENTORY_COUNT_TOLERANCE_BANDS;
const lastLimit = bands[bands.length - 1].upTo.toLocaleString('zh-CN');

export function InventoryCountToleranceGuide() {
  return <Card title="盘点公差规则" size="small">
    <Typography.Text type="secondary">按金蝶账面数量分档，以料号的基本单位计算。实盘数与金蝶数的差值落在公差内（含边界）即可接受。</Typography.Text>
    <dl className={styles.toleranceBands}>
      {bands.map(({ upTo, tolerance }, index) => <div key={upTo}>
        <dt>{index ? '大于 ' + bands[index - 1].upTo.toLocaleString('zh-CN') + ' 至 ' + upTo.toLocaleString('zh-CN') : upTo + ' 及以下'}</dt>
        <dd>{tolerance ? '±' + tolerance : '要求一致'}</dd>
      </div>)}
      <div><dt>超过 {lastLimit}</dt><dd>{INVENTORY_COUNT_TOLERANCE_PERCENT}% 向下取整</dd></div>
    </dl>
  </Card>;
}

export function InventoryCountTutorial() {
  const [open, setOpen] = useState(false);
  return <>
    <Button icon={<QuestionCircleOutlined />} onClick={() => setOpen(true)}>使用教程</Button>
    <Modal title="库存盘点使用教程" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
      <Steps orientation="vertical" current={-1} items={[
        { title: '打开当月任务', content: '从「生管部 → 库存盘点」或站内待办进入。每月首个工作日发起，月末最后一个工作日截止。' },
        { title: '到仓库盘点并保存草稿', content: '按料号和仓库核对实物。空白表示未盘，确认没有实物时填 0。可以分多次录入。' },
        { title: '提交并对账', content: '所有料号填完后提交。系统读取最新金蝶实存，显示差异和允许公差。若期间有出入库，结合流水判断。' },
        { title: '处理超差并结案', content: '无超差项时自动完成。有超差项时逐条核对原因和处理说明，可选预设或用「其他」手填，然后保存结案。' },
      ]} />
    </Modal>
  </>;
}
