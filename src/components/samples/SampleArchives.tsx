import { useEffect, useState } from 'react';
import { Alert, Button, Card, Empty, Form, Input, Modal, Select, Space, Table, Tag } from 'antd';
import { api } from '../../lib/api';
import { useAuthStore } from '../../lib/authStore';
import { productBinary, saveProductBlob } from '../../lib/productFiles';
import type { SampleArchiveDepartment, SampleArchiveEntry, SampleArchivePage } from '../../types/sampleArchives';
import styles from './SampleArchives.module.css';
import { SampleHistoryImport } from './SampleHistoryImport';

const base = '/api/samples/archives';
const labels = { engineering: '工程部', sales: '业务部' };
const departmentOptions = Object.entries(labels).map(([value, label]) => ({ value, label }));
const pageSize = 30;
const describe = (error: unknown) => error instanceof Error ? error.message : '档案操作失败，请稍后重试';
const listUrl = (id: string, sheet: string, customer: string, model: string, page: number) =>
  base + '/' + encodeURIComponent(id) + '/rows?' + new URLSearchParams({ sheet, customer, model, page: String(page) });

interface ArchiveUploadProps {
  onSave: (entry: SampleArchiveEntry) => void;
  onCancel: () => void;
}

function ArchiveUpload({ onSave, onCancel }: ArchiveUploadProps) {
  const [file, setFile] = useState<File>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit({ department }: { department: SampleArchiveDepartment }) {
    if (!file || !/\.xlsx$/i.test(file.name)) { setError('请选择原始 .xlsx 工作簿'); return; }
    if (file.size > 64 * 1024 * 1024) { setError('Excel 文件不能超过 64 MiB'); return; }
    setError('');
    setBusy(true);
    try {
      const query = new URLSearchParams({ department, fileName: file.name });
      const result = await productBinary(base + '?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
      });
      const { data } = JSON.parse(await result.text()) as { data: SampleArchiveEntry };
      onSave(data);
    } catch (error) { setError(describe(error)); }
    finally { setBusy(false); }
  }

  return <Modal open title="归档原始 Excel" footer={null} closable={!busy} keyboard={!busy}
    mask={{ closable: !busy }} onCancel={onCancel}>
    {error && <Alert type="error" showIcon title={error} />}
    <Form layout="vertical" disabled={busy} onFinish={submit}>
      <Form.Item label="部门" name="department" rules={[{ required: true, message: '请选择归档部门' }]}>
        <Select options={departmentOptions} placeholder="请选择归档部门" />
      </Form.Item>
      <Form.Item label="Excel 原件" htmlFor="sample-archive-file" extra="支持 .xlsx，最多 64 MiB">
        <input id="sample-archive-file" className={styles.fileInput} type="file" accept=".xlsx" disabled={busy}
          onChange={event => { setFile(event.target.files?.[0]); setError(''); }} />
      </Form.Item>
      <Button htmlType="submit" type="primary" loading={busy} disabled={!file}>上传归档</Button>
    </Form>
  </Modal>;
}

export function SampleArchives() {
  const user = useAuthStore(state => state.user);
  const scope = user ? [user.id, user.role, ...[...user.permissions].sort()].join('|') : '';
  const admin = user?.role === 'admin';
  const [revision, setRevision] = useState(0);
  const [upload, setUpload] = useState(false);
  const [importHistory, setImportHistory] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [selectedSheet, setSelectedSheet] = useState<string>();
  const [filters, setFilters] = useState({ customer: '', model: '' });
  const [filterForm] = Form.useForm();
  const [page, setPage] = useState(1);
  const [listing, setListing] = useState<{ scope: string; revision: number; data?: SampleArchiveEntry[]; error?: string }>();
  const [result, setResult] = useState<{ key: string; data?: SampleArchivePage; error?: string }>();

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    void api.get<{ data: SampleArchiveEntry[] }>(base, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setListing({ scope, revision, data });
    }).catch(error => {
      if (!controller.signal.aborted) setListing({ scope, revision, error: describe(error) });
    });
    return () => controller.abort();
  }, [scope, revision]);

  const currentList = listing?.scope === scope && listing.revision === revision ? listing : undefined;
  const entries = currentList?.data ?? [];
  const archive = entries.find(entry => entry.id === selected) ?? entries[0];
  const sheet = archive?.sheets.find(entry => entry.name === selectedSheet) ?? archive?.sheets[0];
  const url = archive && sheet ? listUrl(archive.id, sheet.name, filters.customer, filters.model, page) : '';
  const key = scope + '|' + url;
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    void api.get<{ data: SampleArchivePage }>(url, { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ key, error: describe(error) });
    });
    return () => controller.abort();
  }, [key, url]);

  function selectArchive(id: string) {
    setSelected(id);
    setSelectedSheet(undefined);
    setPage(1);
    setFilters({ customer: '', model: '' });
    filterForm.resetFields();
    setDownloadError('');
  }

  async function download(entry: SampleArchiveEntry) {
    setDownloading(true);
    setDownloadError('');
    try {
      const blob = await productBinary(base + '/' + encodeURIComponent(entry.id) + '/download');
      saveProductBlob(blob, entry.fileName);
    } catch (error) { setDownloadError(describe(error)); }
    finally { setDownloading(false); }
  }

  const currentRows = result?.key === key ? result : undefined;
  const sheetColumns = (sheet?.columns ?? []).map((header, index) => {
    const title = header.replace(/\s*\n\s*/g, '');
    return { key: index, title, dataIndex: ['cells', index],
      width: /反馈|跟踪|跟进|备注|物料|规格|地址|名称|客户信息/.test(title) ? 220 : 132,
      render: (value?: string) => <span className={styles.cell}>{value}</span>,
    };
  });
  return <section aria-label="样品历史档案" className={styles.panel}>
    {admin && <Space wrap>
      <Button type="primary" onClick={() => setUpload(true)}>上传档案</Button>
      <Button disabled={!entries.some(entry => entry.department === 'engineering') || !entries.some(entry => entry.department === 'sales')}
        onClick={() => setImportHistory(true)}>合并导入样品寄送清单</Button>
    </Space>}
    {currentList?.error && <Alert type="error" showIcon title={currentList.error}
      action={<Button size="small" onClick={() => setRevision(value => value + 1)}>重试</Button>} />}
    <Card loading={!currentList && Boolean(scope)}>
      {entries.length === 0 ? <Empty description="暂无可查阅的样品档案" /> : <>
        <div className={styles.panel}>
          <Space wrap>
            <Select aria-label="归档文件" className={styles.archiveSelect} value={archive?.id}
              options={entries.map(item => ({ value: item.id, label: labels[item.department] + ' · ' + item.fileName + ' · ' + item.uploadedAt.slice(0, 10) }))}
              onChange={selectArchive} />
            <Select aria-label="工作表" className={styles.sheetSelect} value={sheet?.name}
              options={archive?.sheets.map(item => ({ value: item.name, label: item.name }))}
              onChange={value => { setSelectedSheet(value); setPage(1); }} />
            {archive && <Button onClick={() => void download(archive)} loading={downloading}>下载原件</Button>}
            {sheet && <Tag>{sheet.rowCount} 条历史记录</Tag>}
          </Space>
          <Form form={filterForm} layout="inline" onFinish={(value: { customer?: string; model?: string }) => {
            setFilters({ customer: value.customer?.trim() ?? '', model: value.model?.trim() ?? '' });
            setPage(1);
          }}>
            <Form.Item label="客户" name="customer"><Input allowClear maxLength={160} /></Form.Item>
            <Form.Item label="型号" name="model"><Input allowClear maxLength={160} /></Form.Item>
            <Form.Item><Button htmlType="submit">查找</Button></Form.Item>
          </Form>
          {(downloadError || currentRows?.error) && <Alert type="error" showIcon title={downloadError || currentRows?.error} />}
          <div className={styles.tableWindow}><Table key={archive?.id + ':' + sheet?.name} rowKey="rowNumber" size="small" loading={Boolean(sheet) && !currentRows}
            columns={[{ title: '原表行号', dataIndex: 'rowNumber', width: 84, fixed: 'left' }, ...sheetColumns]}
            dataSource={currentRows?.data?.rows ?? []}
            scroll={{ x: 84 + sheetColumns.reduce((width, column) => width + column.width, 0), y: 'min(58vh, 620px)' }}
            pagination={{ current: page, pageSize, total: currentRows?.data?.total ?? 0, showSizeChanger: false, onChange: setPage }} /></div>
        </div>
      </>}
    </Card>
    {admin && upload && <ArchiveUpload onCancel={() => setUpload(false)} onSave={entry => {
      setUpload(false);
      selectArchive(entry.id);
      setRevision(value => value + 1);
    }} />}
    {admin && importHistory && <SampleHistoryImport archives={entries} onClose={() => setImportHistory(false)} />}
  </section>;
}
