import { useEffect, useState } from "react";
import { App, Button, Form, Input, Space } from "antd";
import { api, isApiError } from "../../lib/api";
import type { AuthVerificationPurpose } from "../../types/auth";

interface WecomVerificationFieldProps {
  purpose: AuthVerificationPurpose;
  readIdentity: () => Promise<string>;
  disabled?: boolean;
}

export function WecomVerificationField({ purpose, readIdentity, disabled }: WecomVerificationFieldProps) {
  const [sending, setSending] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const { message } = App.useApp();

  useEffect(() => {
    if (!resendAt) return;
    const update = () => {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) setResendAt(0);
    };
    const timer = window.setInterval(update, 250);
    update();
    return () => window.clearInterval(timer);
  }, [resendAt]);

  const send = async () => {
    if (sending || resendAt) return;
    setSending(true);
    try {
      const name = await readIdentity().catch(() => "");
      if (!name) return;
      const result = await api.post<{ message: string; resendAfterSeconds: number }>("/api/auth/verification-code", { purpose, name });
      setResendAt(Date.now() + result.resendAfterSeconds * 1000);
      message.success(result.message);
    } catch (error) {
      if (isApiError(error) && error.retryAt) setResendAt(Date.parse(error.retryAt));
      message.error((error as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <Space.Compact block>
      <Form.Item
        name="code"
        noStyle
        rules={[{ required: true, pattern: /^\d{6}$/, message: "请输入 6 位企业微信验证码" }]}
      >
        <Input aria-label="企业微信验证码" placeholder="企业微信验证码" autoComplete="one-time-code" inputMode="numeric" maxLength={6} />
      </Form.Item>
      <Button onClick={send} loading={sending} disabled={disabled || Boolean(resendAt)}>
        {remaining ? `${remaining} 秒后可重新发送` : "获取验证码"}
      </Button>
    </Space.Compact>
  );
}
