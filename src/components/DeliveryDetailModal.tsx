import { useEffect, useState } from "react";
import { Alert, App, Button, Descriptions, Modal, Popconfirm, Space, Spin } from "antd";
import { api, getToken } from "../lib/api";
import type { DeliveryDetail, NotificationItem } from "../types/notification";
import styles from "./NotificationBell.module.css";

interface Props {
  item: NotificationItem;
  busy: boolean;
  onClose: () => void;
  onAcknowledge: () => void;
  onQueued: () => void;
  go: (link: string) => void;
}

export function DeliveryDetailModal({ item, busy, onClose, onAcknowledge, onQueued, go }: Props) {
  const { message } = App.useApp();
  const [detail, setDetail] = useState<DeliveryDetail>();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [token] = useState(getToken);
  useEffect(() => {
    const request = new AbortController();
    void api.post<{ data: DeliveryDetail }>("/api/notifications/wecom/details", { id: item.id }, { signal: request.signal })
      .then(res => { if (!request.signal.aborted) setDetail(res.data); })
      .catch(err => { if (!request.signal.aborted) setError(err.message || "无法加载详情"); });
    return () => request.abort();
  }, [item.id]);

  async function resend() {
    if (sending || busy || token !== getToken()) return;
    setSending(true);
    try {
      await api.post("/api/notifications/wecom/retry", { id: item.id });
      message.success("已提交重新推送，若再次失败会收到新提醒");
      onQueued();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法重新推送，请刷新后核对");
    } finally {
      setSending(false);
    }
  }

  return <Modal open title={item.title} width={490} onCancel={onClose} closable={!sending && !busy}
    mask={{ closable: !sending && !busy }} keyboard={!sending && !busy}
    footer={<Space wrap>
      {detail?.link && <Button disabled={sending || busy} onClick={() => go(detail.link!)}>查看相关单据</Button>}
      <Button disabled={sending} loading={busy} onClick={onAcknowledge}>已知晓</Button>
      {detail?.canRetry && !error && <Popconfirm title={`确认重新推送给${detail.recipient}？`} onConfirm={resend}
        okText="确认推送" cancelText="取消">
        <Button type="primary" disabled={busy} loading={sending}>重新推送</Button>
      </Popconfirm>}
    </Space>}>
    <div className={styles.delivery}>
      {!detail && !error && <Spin />}
      {detail && <>
        <Descriptions column={1} size="small">
          <Descriptions.Item label={detail.link?.startsWith('/samples?sampleId=') ? '样品单号' : '关联记录'}>{detail.subject}</Descriptions.Item>
          {detail.customer && <Descriptions.Item label="客户名称">{detail.customer}</Descriptions.Item>}
          <Descriptions.Item label="推送环节">{detail.stage}</Descriptions.Item>
          <Descriptions.Item label="接收人">{detail.recipient}</Descriptions.Item>
          <Descriptions.Item label="推送时间">{new Date(item.time).toLocaleString('zh-CN', { hour12: false })}</Descriptions.Item>
        </Descriptions>
        <Alert type={item.title.includes('待核查') ? 'warning' : 'error'} showIcon title={detail.reason} />
        {detail.note && <Alert type="info" showIcon title={detail.note} />}
      </>}
      {error && <Alert type="warning" showIcon title={error} />}
    </div>
  </Modal>;
}
