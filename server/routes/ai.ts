import { randomUUID } from 'node:crypto';
import type { AiConversationState } from '../../src/types/ai.ts';
import type { Express, Request } from 'express';
import { jwtAuth } from '../middleware/jwt-auth.js';
import { PORT } from '../config.js';
import { runAiChat, validateAiMessages } from '../services/ai-chat.ts';
import { object } from '../services/ai-tools.ts';
export function registerAiRoutes(app: Express) {
 const conversations=new Map<string,AiConversationState>();
 const limits=new Map<string,{start:number;count:number;busy:boolean}>();
 app.post('/api/ai/chat',jwtAuth,async(req: Request,res)=>{
  const user=object((req as Request & {user:unknown}).user),id=String(user.id),now=Date.now();
  for(const [key,value] of limits) if(!value.busy&&now-value.start>60000) limits.delete(key);
  const limit=limits.get(id)||{start:now,count:0,busy:false};
  if(limit.busy||limit.count>=10) {res.status(429).json({error:'提问过于频繁，请稍后再试'});return;}
  const scope=JSON.stringify([id,user.role,user.permissions]);
  for(const [key,value] of conversations) if(value.expires<now) conversations.delete(key);
  const requested=req.body?.conversationId;
  const conversation=typeof requested==='string'?conversations.get(requested):undefined;
  if(requested&&(!conversation||conversation.scope!==scope)) {res.status(409).json({error:'对话已过期或权限已变化，请新建对话'});return;}
  const conversationId=conversation?requested:randomUUID();
  let history;
  try {history=validateAiMessages(req.body?.messages);} catch(error) {res.status(400).json({error:(error as Error).message});return;}
  if(!process.env.DEEPSEEK_API_KEY) {res.status(503).json({error:'AI 助手尚未配置，请联系管理员'});return;}
  limit.busy=true;limit.count++;limits.set(id,limit);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),60000);
  const cancel=()=>{if(!res.writableEnded)controller.abort();};res.on('close',cancel);
  try {
   const read=async(path:string)=>{
    const response=await fetch(`http://127.0.0.1:${PORT}${path}`,{headers:{Authorization:req.headers.authorization||''},signal:controller.signal,redirect:'error'});
    if(!response.ok) throw new Error(response.status===401?'登录状态已失效':response.status===403?'没有查询该数据的权限':'业务数据查询失败，请稍后重试');
    return response.json();
   };
   const context=[...(conversation?.messages||[]),...history];
   const answer=await runAiChat(context,read,controller.signal);
   if(conversations.size>=1000&&!conversation) {const first=conversations.keys().next().value;if(first)conversations.delete(first);}
   conversations.set(conversationId,{scope,expires:Date.now()+30*60000,messages:[...context,{role:'assistant' as const,content:answer.content+'\n已核验来源：'+JSON.stringify(answer.sources)}].slice(-12)});
   res.json({...answer,conversationId});
  } catch(error) {
   res.status(502).json({error:controller.signal.aborted?'查询超时，请缩小范围后重试':error instanceof SyntaxError?'AI 查询格式无效，请重试':error instanceof Error?error.message:'AI 查询失败'});
  } finally {clearTimeout(timer);res.off('close',cancel);limit.busy=false;}
 });
}
