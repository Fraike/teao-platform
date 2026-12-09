import { useState } from 'react';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { Button, Modal, Steps } from 'antd';
import { SAMPLE_PRIMARY_REVIEWER_NAME } from '../../../server/shared/sample-access.ts';

export function SampleTutorial({ archiveAccess }: { archiveAccess: boolean }) {
  const [open, setOpen] = useState(false);

  return <>
    <Button type="text" size="small" icon={<QuestionCircleOutlined />} onClick={() => setOpen(true)}>使用教程</Button>
    <Modal title="样品管理使用教程" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
      <Steps orientation="vertical" current={-1} items={[
        { title: '新建样品单', content: '可手填、粘贴文字或上传截图识别。核对型号、扭矩和数量，补齐客户名称、收件人和电话后提交。信息暂时不齐时，点击「暂存草稿」，稍后从「更多操作」选择「继续草稿」。' },
        { title: '待制作 · 接单分派与完工', content: '工程从「我的待办」打开样品单，分派制作人和检验人。制作人确认商品和数量，填写制作结果，按需上传附件，再用本人账号签字。' },
        { title: '待确认 · 先检验，再审核', content: `检验人逐项确认并签字，全部合格后由${SAMPLE_PRIMARY_REVIEWER_NAME}或改派审核人签字。检验不合格、审核退回或寄出前发生技术变更，整单回到待制作并重新签字。` },
        { title: '待寄出 · 登记顺丰单号', content: '审核通过后，跟单负责人或管理员点击「登记寄出」，填入顺丰单号并核对实际寄出日期。保存后整单成为「已寄出」。' },
        { title: '已寄出 · 跟进与查询', content: archiveAccess
          ? '在详情中记录业务跟进并结案。清单可按客户或型号查询，切换「历史」可查已导入样品。通过「更多操作」中的「原表档案」可筛选旧表、横向查看各列并下载原件。'
          : '有业务权限的跟单负责人可在详情中记录跟进并结案。清单支持按客户或型号查询可见的样品单。' },
        { title: '按原单复寄', content: '在已寄出样品的清单行点击「复寄」，或在详情中点击「按此单复寄」。系统沿用客户、收件和商品信息，修改本次有变化的扭矩或数量后提交。复寄会生成关联的新单，重新制作、检验和审核。' },
      ]} />
    </Modal>
  </>;
}
