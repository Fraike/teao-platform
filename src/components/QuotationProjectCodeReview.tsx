import { useEffect, useState } from 'react';
import { Alert, Modal, Space, Table, Typography } from 'antd';
import { api } from '../lib/api';
import { useTabPage } from '../lib/tabPageContext';
import type { QuotationProjectCodeBackfillResult, QuotationProjectCodeCandidate } from '../types/quotation';

const endpoint = '/api/quotations/project-code-backfill';
const reasons: Record<QuotationProjectCodeBackfillResult['skipped'][number]['reason'], string> = {
  not_eligible: '报价已删除或类型已变更',
  already_set: '已有项目代号',
  remark_changed: '备注已变更',
  candidate_conflict: '候选不一致',
};

export function QuotationProjectCodeReview({ onClose, onApplied }: { onClose: () => void; onApplied: () => void }) {
  const tab = useTabPage();
  const [rows, setRows] = useState<QuotationProjectCodeCandidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<{ applied: number; skipped: string[] }>();

  useEffect(() => {
    const controller = new AbortController();
    void api.get<{ data: QuotationProjectCodeCandidate[] }>(endpoint, { signal: controller.signal, cache: 'no-store' })
      .then(({ data }) => { if (!controller.signal.aborted) setRows(data); })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '候选读取失败'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function apply() {
    const confirmed = rows.filter(row => selected.includes(row.id) && row.codes.length === 1);
    if (!confirmed.length || applying) return;
    setApplying(true);
    setError('');
    try {
      const result = await api.post<QuotationProjectCodeBackfillResult>(endpoint, {
        selections: confirmed.map(({ id, codes, fingerprint }) => ({ id, code: codes[0], fingerprint })),
      });
      setOutcome({
        applied: result.applied.length,
        skipped: result.skipped.map(item => (confirmed.find(row => row.id === item.id)?.quoteNo ?? item.id) + '：' + reasons[item.reason]),
      });
      const handled = new Set([...result.applied, ...result.skipped.map(item => item.id)]);
      setRows(previous => previous.filter(row => !handled.has(row.id)));
      setSelected([]);
      if (result.applied.length) onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : '项目代号回填失败');
    } finally {
      setApplying(false);
    }
  }

  return (
    <Modal
      open width={860} title="核对历史项目代号" getContainer={tab.container ?? undefined}
      onCancel={() => { if (!applying) onClose(); }} onOk={() => void apply()}
      okText={selected.length ? '回填所选 ' + selected.length + ' 条' : '回填所选'}
      okButtonProps={{ disabled: selected.length === 0 || selected.length > 500 }}
      cancelButtonProps={{ disabled: applying }}
      confirmLoading={applying} closable={!applying} keyboard={!applying}
    >
      <Space orientation="vertical" size="middle">
        <Typography.Text type="secondary">请核对备注后勾选需要回填的报价。多候选报价可从原报价中手动填写。</Typography.Text>
        {error && <Alert showIcon type="error" title={error} />}
        {outcome && <Alert showIcon type={outcome.skipped.length ? 'warning' : 'success'}
          title={'已回填 ' + outcome.applied + ' 份，已跳过 ' + outcome.skipped.length + ' 份'}
          description={outcome.skipped.length > 0 && <ul>{outcome.skipped.map(item => <li key={item}>{item}</li>)}</ul>} />}
        <Table<QuotationProjectCodeCandidate>
          rowKey="id" dataSource={rows} loading={loading} size="small" scroll={{ x: 520 }}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          locale={{ emptyText: '没有待核对的候选' }}
          rowSelection={{
            selectedRowKeys: selected,
            hideSelectAll: true,
            onChange: keys => setSelected(keys.map(String)),
            getCheckboxProps: row => ({ disabled: applying || row.codes.length !== 1 }),
          }}
          columns={[
            { title: '报价单号', dataIndex: 'quoteNo', width: 150 },
            { title: '候选代号', dataIndex: 'codes', width: 125, render: (codes: string[]) => codes.join('、') },
            { title: '产品备注', key: 'remarks', render: (_, row) => (
              <Space orientation="vertical" size={4}>
                {row.remarks.map((item, index) => (
                  <Typography.Text key={index} ellipsis={{ tooltip: item.text }}>
                    {item.productName ? item.productName + '：' : ''}{item.text}
                  </Typography.Text>
                ))}
              </Space>
            ) },
          ]}
        />
      </Space>
    </Modal>
  );
}
