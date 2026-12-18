import { useState } from 'react';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { Button, Modal, Steps } from 'antd';

export function SampleTutorial({ archiveAccess }: { archiveAccess: boolean }) {
  const [open, setOpen] = useState(false);

  return <>
    <Button type="text" size="small" icon={<QuestionCircleOutlined />} onClick={() => setOpen(true)}>使用教程</Button>
    <Modal title="样品管理使用教程" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
      <Steps orientation="vertical" current={-1} items={[
        { title: '新建样品单', content: '可手填、粘贴文字或上传截图识别。核对型号、扭矩和数量，补齐客户名称、收件人和电话后提交。信息暂时不齐时，点击「暂存草稿」，稍后从「更多操作」选择「继续草稿」。' },
        { title: '待制作 · 完工签字', content: '新单自动交给接单／制作人。按需求型号和数量完成样品后，在清单的操作列点击「制作完成并签字」，逐项确认分类，并填写适用规格和工艺参数。' },
        { title: '待审核 · 审核签字', content: '审核人核对制作结果，点击「审核并签字」，在按钮上方确认后进入待寄出。审核退回后，样品单回到待制作，制作人处理后重新签字。' },
        { title: '待寄出 · 登记顺丰单号', content: '审核通过后，工程人员、管理员或该单跟单负责人可直接在清单的操作列点击「登记寄出」，填写顺丰单号和实际寄出日期。保存后整单成为「已寄出」。' },
        { title: '已寄出 · 跟进与查询', content: archiveAccess
          ? '每次点「记录跟进」新增一条记录，详情可查所有跟进。最后点「确认结案」并选择结果。清单可按客户或型号查询，「更多操作」里的「原表档案」可筛选旧表并下载原件。'
          : '跟单负责人每次点「记录跟进」新增一条记录，详情可查所有跟进。最后点「确认结案」并选择结果。' },
        { title: '寄出前调整', content: '清单「更多」中可修改需求、登记报废或取消整单。改型号、扭矩、规格或数量后须重新制作和审核。报废只记入样品台账，库存仍按原流程处理。' },
        { title: '按原单复寄', content: '在已寄出样品的清单行点击「复寄」，或在详情中点击「按此单复寄」。系统沿用客户、收件和商品信息，修改本次有变化的扭矩或数量后提交。复寄会生成关联的新单，重新制作和审核。' },
      ]} />
    </Modal>
  </>;
}
