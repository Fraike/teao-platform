import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Flex, Input, Modal, Select, Spin, Typography } from 'antd';
import { api } from '../lib/api';
import { ownerRoles, type OwnerPreview, type OwnerRole } from '../types/businessOwners';

const path = '/api/business-owners';
const roles = Object.entries(ownerRoles).map(([value,label]) => ({value,label}));

function Handoff({ close }: { close: () => void }) {
  const { message } = App.useApp();
  const [role,setRole] = useState<OwnerRole>('drawings');
  const [from,setFrom] = useState<string>();
  const [preview,setPreview] = useState<OwnerPreview>();
  const [to,setTo] = useState<string>();
  const [reason,setReason] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({role});
    if (from !== undefined) query.set('from',from);
    void api.get<{data:OwnerPreview}>(path+'?'+query,{signal:controller.signal})
      .then(({data})=>{ if (!controller.signal.aborted) setPreview(data); })
      .catch(err=>{ if (!controller.signal.aborted) setError(err.message); });
    return ()=>controller.abort();
  },[role,from,attempt]);

  function load(next:OwnerRole,source?:string) {
    setPreview(undefined); setError(''); setRole(next); setFrom(source);
    setReason(''); setTo(undefined); setAttempt(n=>n+1);
  }
  async function save() {
    if (!preview || busy || !to || !reason.trim()) return;
    setBusy(true);
    try {
      const {data} = await api.post<{data:number}>(path,{role,from:preview.from,to,reason,revision:preview.revision});
      void message.success(ownerRoles[role]+'已交接，涉及 '+data+' 项');
      close();
    } catch(err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal open title="岗位交接" onCancel={close} closable={!busy} mask={{closable:false}}
    cancelButtonProps={{disabled:busy}} keyboard={!busy} okText="确认交接" confirmLoading={busy}
    okButtonProps={{disabled:!to || !reason.trim() || Boolean(error)}} onOk={()=>void save()}>
    <Flex vertical gap="small">
      <label htmlFor="handoff-role">交接岗位</label>
      <Select id="handoff-role" value={role} options={roles} disabled={busy} onChange={value=>load(value)} />
      {error && <Alert type="error" title={error} action={<Button onClick={()=>load(role)}>重新预览</Button>} />}
      {!preview && !error && <Spin />}
      {preview && (!preview.sources.length ? <Alert type="info" title="当前岗位没有待交接事项" /> : <>
        <label htmlFor="handoff-from">原负责人</label>
        <Select id="handoff-from" options={preview.sources} value={preview.from} disabled={busy}
          onChange={value=>load(role,value)} />
        <Alert type="info" title={`${role==='drawings'?'缺图纸':'待办'}共 ${preview.records.length} 项`}
          description={<>
            {preview.defaults.length>0 && <div>同步变更{preview.defaults.join('、')}</div>}
            {preview.records.length>0 && <Typography.Paragraph ellipsis={{rows:3,expandable:true,symbol:'展开全部'}}>
              {preview.records.join('、')}</Typography.Paragraph>}
            保留原签字、历史记录和期限。其他岗位请分别交接。
          </>} />
        <label htmlFor="handoff-to">接手人</label>
        <Select id="handoff-to" placeholder="选择已授权并绑定企微的人员" disabled={busy} value={to}
          options={preview.candidates} onChange={setTo} showSearch={{optionFilterProp:'label'}}
          notFoundContent="暂无符合权限、企微绑定及审批回避要求的人员" />
        <label htmlFor="handoff-reason">交接原因</label>
        <Input.TextArea id="handoff-reason" disabled={busy} value={reason} maxLength={500}
          onChange={e=>setReason(e.target.value)} placeholder="请填写交接原因" />
      </>)}
    </Flex>
  </Modal>;
}

export function BusinessOwnerCard() {
  const [open,setOpen] = useState(false);
  return <>
    <Card size="small" title="业务负责人" extra={<Button onClick={()=>setOpen(true)}>岗位交接</Button>}>
      <Typography.Text type="secondary">交接样品、图纸及标准审核待办。缺图纸每周首个工作日 09:00 汇总提醒。</Typography.Text>
    </Card>
    {open && <Handoff close={()=>setOpen(false)} />}
  </>;
}
