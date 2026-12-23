import { useEffect, useState, type ReactNode } from 'react';
import { App, Button, Input, Modal, Typography } from 'antd';
import { CopyOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { api } from '../lib/api';
import styles from './UsageGuide.module.css';

const guides = {
  samples: { title: '样品管理', hint: '查找样品单、了解制作进度或确认是否寄出，请联系' },
  standards: { title: '产品标准', hint: '咨询产品参数、测试标准、图纸或审核问题，请联系' },
};
type Contact = { name: string; department: string; phone?: string };

function GuideContact({ page }: { page: keyof typeof guides }) {
  const [contact, setContact] = useState<Contact | null>();
  const { message, modal } = App.useApp();
  useEffect(() => {
    const request = new AbortController();
    void api.get<{ data: Contact | null }>('/api/' + page + '/guide-contact', { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setContact(data ?? null); })
      .catch(() => { if (!request.signal.aborted) setContact(null); });
    return () => request.abort();
  }, [page]);

  async function copy(phone: string) {
    try {
      await navigator.clipboard.writeText(phone);
      void message.success('联系电话已复制');
    } catch {
      modal.info({ title: '请手动复制联系电话', okText: '关闭',
        content: <Input readOnly value={phone} onFocus={event => event.currentTarget.select()} /> });
    }
  }
  const phone = contact?.phone;
  return <section className={styles.contact} aria-label="业务咨询">
    <strong>业务咨询</strong>
    <div>{guides[page].hint}{contact ? '以下负责人。' : '工程部。'}</div>
    {contact && <div className={styles.person}>
      <strong>{contact.department} · {contact.name}</strong>
      {phone && <Button type="link" size="small" icon={<CopyOutlined />} onClick={() => void copy(phone)}>
        {phone} 复制电话
      </Button>}
    </div>}
    {contact === undefined && <Typography.Text type="secondary">正在读取联系方式…</Typography.Text>}
  </section>;
}

export function UsageGuide({ module: page, children }: { module: keyof typeof guides; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="text" size="small" icon={<InfoCircleOutlined />} onClick={() => setOpen(true)}>使用指南</Button>
    {open && <Modal title={guides[page].title + ' · 使用指南'} open onCancel={() => setOpen(false)}
      footer={null} centered>
      <div className={styles.content}>
        <GuideContact page={page} />
        <h3>操作指引</h3>
        {children}
      </div>
    </Modal>}
  </>;
}
