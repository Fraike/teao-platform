import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Drawer, Input, Typography } from 'antd';
import { RobotOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuthStore } from '../lib/authStore';
import type { AiAnswer, AiMessage } from '../types/ai';
import styles from './AiAssistant.module.css';
export function AiAssistant({ compact = false }: { compact?: boolean } = {}) {
 const user=useAuthStore(s=>s.user);
 const scope=JSON.stringify([user?.id,user?.role,user?.permissions]);
 return <AiConversation key={scope} compact={compact} />;
}
function AiConversation({ compact }: { compact: boolean }) {
 const [open,setOpen]=useState(false),[input,setInput]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [messages,setMessages]=useState<(AiMessage & {sources?:AiAnswer['sources']})[]>([]);
 const [conversationId,setConversationId]=useState<string>();
 const request=useRef<AbortController|null>(null),bottom=useRef<HTMLDivElement>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 useEffect(()=>{if(open)bottom.current?.scrollIntoView({block:'nearest'});},[messages,open]);
 async function send() {
  if(busy||!input.trim())return;
  const question=input.trim(),history=[{role:'user' as const,content:question}];
  const controller=new AbortController();request.current=controller;setBusy(true);setError('');
  try {
   const answer=await api.post<AiAnswer>('/api/ai/chat',{messages:history,conversationId},{signal:controller.signal});
   if(controller.signal.aborted)return;
   setConversationId(answer.conversationId);
   setMessages(previous=>[...previous,{role:'user',content:question},{role:'assistant',...answer}]);setInput('');
  } catch(e) {if(!controller.signal.aborted)setError(e instanceof Error?e.message:'查询失败，请重试');}
  finally {if(!controller.signal.aborted)setBusy(false);}
 }
 return <>
  <Button aria-label="AI 助手" icon={<RobotOutlined />} onClick={()=>setOpen(true)}>{!compact && "AI 助手"}</Button>
  <Drawer title="AI 查询助手" open={open} onClose={()=>setOpen(false)} size={compact ? "100%" : 520}>
   <Alert showIcon type="info" title="AI 功能正在优化"
     description="可查询日报、产品、生效标准及图纸。请结合来源核对答复。仅发送查询所需字段，图纸不上传。对话暂存 30 分钟，身份或权限变更后请新建对话。" />
   <div className={styles.messages}>{messages.map((m,i)=><div className={m.role==='user'?styles.question:styles.message} key={i}>
    <Typography.Text strong>{m.role==='user'?'你':'AI 助手'}</Typography.Text><div className={styles.answerText}>{m.content}</div>
    {m.sources?.length ? <div className={styles.sources}><Typography.Text type="secondary">参考来源</Typography.Text>{m.sources.map(s=><Link key={s.url+'|'+s.title} to={s.url} onClick={()=>setOpen(false)}>{s.title}</Link>)}</div> : null}
   </div>)}<div ref={bottom}/></div>
   {error&&<Alert type="error" title={error} />}
   <Input.TextArea aria-label="向 AI 提问" value={input} onChange={e=>setInput(e.target.value)} maxLength={2000} rows={3} disabled={busy} placeholder="例如：查昨天装配部门的生产日报" />
   <div className={styles.actions}><Button disabled={busy} onClick={()=>{setConversationId(undefined);setMessages([]);setError('');setInput('');}}>新建对话</Button><Button type="primary" loading={busy} disabled={!input.trim()} onClick={()=>void send()}>查询</Button></div>
  </Drawer>
 </>;
}
