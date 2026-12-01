import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Card, Form, Input, Button, Typography, App, Space, Alert } from "antd";
import { UserOutlined, LockOutlined, IdcardOutlined } from "@ant-design/icons";
import { useAuthStore } from "../lib/authStore";
import { WecomVerificationField } from "../components/auth/WecomVerificationField";
import type { RegisterRequest } from "../types/auth";
import styles from "./AuthPage.module.css";

const { Title, Text } = Typography;

export function RegisterPage() {
  const { message } = App.useApp();
  const [form] = Form.useForm<RegisterRequest & { confirmPassword: string }>();
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const register = useAuthStore((s) => s.register);
  const navigate = useNavigate();

  const onFinish = async (values: RegisterRequest & { confirmPassword: string }) => {
    if (values.password !== values.confirmPassword) {
      message.error("两次密码输入不一致");
      return;
    }
    setLoading(true);
    try {
      const msg = await register({
        name: values.name,
        username: values.username,
        password: values.password,
        code: values.code,
      });
      message.success(msg);
      setSubmitted(true);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <div className={styles.container}>
        <Card className={styles.card}>
          <Space orientation="vertical" size="large" style={{ width: "100%" }}>
            <div className={styles.titleArea}>
              <Title level={3}>注册成功</Title>
              <Text type="secondary">请使用刚设置的用户名和密码登录</Text>
            </div>
            <Button type="primary" block onClick={() => navigate("/login")}>
              返回登录
            </Button>
          </Space>
        </Card>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <Card className={styles.card}>
        <Space orientation="vertical" size="large" style={{ width: "100%" }}>
          <div className={styles.titleArea}>
            <Title level={3}>员工注册</Title>
            <Text type="secondary">请使用花名册中的真实姓名</Text>
          </div>
          <Alert
            title="请在企业微信接收验证码。收不到时请联系管理员。"
            type="info"
            showIcon
          />
          <Form form={form} onFinish={onFinish} size="large">
            <Form.Item
              name="name"
              rules={[{ required: true, whitespace: true, max: 100, message: "请输入真实姓名" }]}
            >
              <Input prefix={<IdcardOutlined />} placeholder="真实姓名" maxLength={100} autoComplete="name" />
            </Form.Item>
            <Form.Item>
              <WecomVerificationField
                purpose="register"
                readIdentity={async () => (await form.validateFields(["name"])).name}
                disabled={loading}
              />
            </Form.Item>
            <Form.Item
              name="username"
              rules={[
                { required: true, message: "请输入用户名" },
                { min: 2, message: "用户名至少 2 个字符" },
                { max: 20, message: "用户名最多 20 个字符" },
                { pattern: /^[a-zA-Z0-9_]+$/, message: "用户名只能包含字母、数字和下划线" },
              ]}
            >
              <Input prefix={<UserOutlined />} placeholder="用户名（英文+数字）" />
            </Form.Item>
            <Form.Item
              name="password"
              rules={[
                { required: true, message: "请输入密码" },
                { min: 6, max: 128, message: "密码需 6-128 位" },
                { pattern: /^(?=.*[a-zA-Z])(?=.*\d)/, message: "密码必须同时包含字母和数字" },
              ]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="密码（字母+数字，至少6位）" />
            </Form.Item>
            <Form.Item
              name="confirmPassword"
              rules={[
                { required: true, message: "请确认密码" },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue("password") === value) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error("两次密码输入不一致"));
                  },
                }),
              ]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="确认密码" />
            </Form.Item>
            <Form.Item>
              <Button type="primary" htmlType="submit" loading={loading} block>
                注册
              </Button>
            </Form.Item>
          </Form>
          <div className={styles.linkArea}>
            <Text>已有账号？</Text> <Link to="/login">去登录</Link>
          </div>
        </Space>
      </Card>
    </div>
  );
}
