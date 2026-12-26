import { useEffect, useState } from 'react';
import { Alert, Button, Drawer, Table } from 'antd';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../../lib/api';
import { useTabPage } from '../../lib/tabPageContext';
import type { MissingDrawingPage } from '../../types/product';

export function StandardMissingDrawings({ refreshKey, ready }: { refreshKey: number; ready: boolean }) {
  const { active } = useTabPage();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [closedKey, setClosedKey] = useState('');
  const linked = active && new URLSearchParams(location.search).get('missingDrawings') === '1' && closedKey !== location.key;
  function close() { setClosedKey(location.key); setPage(1); setOpen(false); }
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<MissingDrawingPage>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const requestedPage = open || linked ? page : 1;

  useEffect(() => {
    if (!active || !ready) return;
    const controller = new AbortController();
    void api.get<{ data: MissingDrawingPage }>('/api/products/missing-standard-drawings?page=' + requestedPage,
      { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) {
        setResult(data);
        setError(false);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [active, ready, refreshKey, requestedPage, retry]);

  function refresh() {
    setLoading(true);
    setRetry(value => value + 1);
  }

  const title = error ? '缺图纸统计失败' : result ? '缺图纸 ' + result.total + ' 份' : '缺图纸统计';
  return <>
    <Button size="small" disabled={!ready} loading={ready && loading} onClick={() => {
      setPage(1);
      setOpen(true);
      refresh();
    }}>{title}</Button>
    <Drawer open={open || linked} onClose={close} title={error ? '缺图纸待处理' : title} size={640}>
      {error ? <Alert type="error" showIcon title="统计失败"
        action={<Button size="small" loading={loading} onClick={refresh}>重试</Button>} /> :
        <Table rowKey="id" size="small" loading={loading} dataSource={result?.rows ?? []}
          pagination={{ current: page, pageSize: 20, total: result?.total ?? 0, showSizeChanger: false,
            onChange: next => { setLoading(true); setPage(next); } }}
          columns={[
            { title: '内部料号', dataIndex: 'serialNo', render: (number: string, row) =>
              <Link to={'/materials/number?' + new URLSearchParams({ number, standardId: row.id, returnTo: '/product-standards' })}
                onClick={close}>{number}</Link> },
            { title: '型号', dataIndex: 'model' },
            { title: '分类', dataIndex: 'categoryName' },
          ]} />}
    </Drawer>
  </>;
}
