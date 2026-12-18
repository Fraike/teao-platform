import { useEffect, useState } from 'react';
import { Alert, Image, Pagination, Spin } from 'antd';
import { api } from '../lib/api';

export function ProductDrawingPreview({ src, title }: { src: string; title: string }) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ pages: number; image: string }>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api.get<{ data: { pages: number; image: string } }>(src + '?page=' + page, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setResult(data); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message || '图纸预览失败'); });
    return () => controller.abort();
  }, [src, page]);
  if (error) return <Alert showIcon type="error" title={error} />;
  if (!result) return <Spin />;
  return <>
    <Image width="100%" src={result.image} alt={title} draggable={false} onContextMenu={event => event.preventDefault()} />
    <Pagination simple hideOnSinglePage pageSize={1} total={result.pages} current={page} onChange={next => { if (page !== next) { setResult(undefined); setPage(next); } }} />
  </>;
}
