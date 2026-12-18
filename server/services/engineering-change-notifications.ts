import { deliverClosure } from './change-closure.ts';
import { wecomFailureReason, type recordWecomFailure } from './wecom-delivery-alerts.ts';
import { canAccessEngineeringChanges } from '../shared/engineering-change-content.ts';
import { appNotificationStatus, sendWecomAppText } from './wecom-app.ts';
import { changeLink, createEngineeringChangeStore } from './engineering-changes.ts';
import type { LookupUser } from './engineering-change-actions.ts';

type Store = ReturnType<typeof createEngineeringChangeStore>;

function nextStep(task: string, content: string) {
  if (task.startsWith('review:')) return '打开单据，核对现场物料、处置计划和报废附件，然后通过或填写原因退回。';
  switch (task) {
    case 'assessment': return '核对受影响物料、库存和在制数量，填写处置计划。如有待报废物料，请选开单部门。';
    case 'quality': return '核对拟报废明细，开具并上传报废申请单，然后提交会签。';
    case 'verify': return content.includes('待仓库登记报废')
      ? '逐项填写实际报废数量，上传现场照片和金蝶报废记录。数量有差异时请填写原因。'
      : '核对实际报废数量及凭证，确认后结案。';
    case 'scrap': return content.includes('待补正报废凭证')
      ? '按退回原因补正报废凭证，再提交仓库复核。'
      : '填写实际报废数量和凭证，再提交仓库复核。';
    case 'draft': return '按退回说明修改申请，再重新提交。';
    case 'cc': return '可打开单据查看变更详情。';
  }
}

export function createChangeNotificationWorker(store: Store, lookup: LookupUser, send = sendWecomAppText,
  reportFailure?: typeof recordWecomFailure, sendGroup = deliverClosure) {
  let running = false;
  function alert(message: NonNullable<ReturnType<Store['claimMessage']>>, status: string, error?: unknown) {
    reportFailure?.({ key: 'engineering:' + message.key, module: '工程变更',
      subject: message.content.split('\n')[1] ?? '工程变更单', link: changeLink(message.changeId), status, error,
      actorId: message.actorId, inline: message.event === 'submit' || message.event === 'cc' });
  }
  async function drain() {
    if (running) return;
    running = true;
    try {
      for (const message of store.recoverMessages()) alert(message, 'uncertain');
      for (let index = 0; index < 50; index++) {
        const message = store.claimMessage();
        if (!message) break;
        const stillCurrent = () => store.messageCurrent(message);
        const person = message.task === 'closure' ? null : lookup(message.userId);
        const binding = person?.wecomUserid;
        const origin = store.config()?.origin;
        let status = 'sent';
        let failure: unknown;
        if (!stillCurrent()) status = 'cancelled';
        else if (message.task === 'closure') {
          if (!origin) status = 'link_unconfigured';
          else try {
            const link = '\n查看变更详情：' + new URL(changeLink(message.changeId), origin);
            const chars = Array.from(message.content);
            while (chars.length && Buffer.byteLength(chars.join('') + link) > 2048) chars.pop();
            await sendGroup(chars.join('') + link, () => stillCurrent() && store.config()?.origin === origin);
          } catch (error) {
            failure = error;
            const code = error instanceof Error && 'code' in error && error.code;
            status = code === 'GROUP_UNVERIFIED' ? 'group_unverified' : code === 'PUSH_DISABLED' ? 'disabled' :
              code === 'SEND_REJECTED' || code === 'SEND_CANCELLED' ? 'failed' : 'uncertain';
          }
        }
        else if (person?.status !== 'active') status = 'inactive';
        else if (!canAccessEngineeringChanges(person)) status = 'permission_missing';
        else if (!binding) status = 'unbound';
        else if (!origin) status = 'link_unconfigured';
        else {
          try {
            const step = nextStep(message.task, message.content);
            const link = new URL(changeLink(message.changeId), origin);
            await send(binding, [message.content, step && `${message.task === 'cc' ? '查看说明' : '待做事项'}：${step}`,
              `${message.task === 'cc' || message.task === 'pauseFiling' ? '查看入口' : '处理入口'}：${link}`].filter(Boolean).join('\n'), {
              shouldSend: () => {
                const latest = lookup(message.userId);
                return stillCurrent() && latest?.status === 'active' && canAccessEngineeringChanges(latest) && latest.wecomUserid === binding && store.config()?.origin === origin;
              },
            }, 'engineeringChange');
          } catch (error) { failure = error; status = appNotificationStatus(error); }
        }
        store.finishMessage(message.key, status, ['sent', 'cancelled', 'disabled'].includes(status)
          ? undefined : wecomFailureReason(status, failure));
        alert(message, status, failure);
      }
    } finally { running = false; }
  }
  function wake() {
    void drain().catch(() => console.error('[engineering-change] 企微通知队列处理失败'));
  }
  return { wake, drain };
}
