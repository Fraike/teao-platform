import { useEffect, useRef, useState } from 'react';
import { Card, Button, Descriptions, Modal, Typography } from 'antd';
import { EyeOutlined, LinkOutlined } from '@ant-design/icons';
import { api } from '../../lib/api';
import { useAuthStore } from '../../lib/authStore';
import type { AutomationDataSource } from '../../types/automationData';

export function AutomationSourceCard({ deviceId, source }: { deviceId: string; source: AutomationDataSource }) {
  const isAdmin = useAuthStore(state => state.user?.role === 'admin');
  const [password, setPassword] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      pending.current?.abort();
      setPassword(null);
      setLoading(false);
    };
  }, [isAdmin]);

  useEffect(() => {
    if (password === null) return;
    const timeout = window.setTimeout(() => setPassword(null), 30000);
    return () => window.clearTimeout(timeout);
  }, [password]);

  async function reveal() {
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const { password } = await api.post<{ password: string }>('/api/automation-data/source/password?device=' + encodeURIComponent(deviceId), undefined, {
        signal: controller.signal, cache: 'no-store',
      });
      if (!controller.signal.aborted) setPassword(password);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <Card size="small" title="数据来源">
      <Descriptions size="small" column={1}>
        <Descriptions.Item label="网站">
          <Typography.Link href={source.url} target="_blank" rel="noopener noreferrer">
            {source.url} <LinkOutlined />
          </Typography.Link>
        </Descriptions.Item>
        <Descriptions.Item label="设备账号">{source.account ?? '未配置'}</Descriptions.Item>
        <Descriptions.Item label="密码">
          {source.passwordConfigured && isAdmin ? (
            <Button type="link" size="small" icon={<EyeOutlined />} loading={loading} onClick={() => void reveal()}>
              查看密码
            </Button>
          ) : source.passwordConfigured ? '管理员可查看' : '未配置'}
        </Descriptions.Item>
        <Descriptions.Item label="连接">现场设备 → 巨控云 PLC → TEAO</Descriptions.Item>
      </Descriptions>
      {failed && <Typography.Text type="danger" role="alert">密码读取失败，请重试。</Typography.Text>}
      <Modal title="云 PLC 设备密码" open={isAdmin && password !== null}
        footer={<Button onClick={() => setPassword(null)}>关闭</Button>}
        onCancel={() => setPassword(null)} destroyOnHidden>
        {isAdmin && password !== null && <Typography.Text code>{password}</Typography.Text>}
      </Modal>
    </Card>
  );
}
