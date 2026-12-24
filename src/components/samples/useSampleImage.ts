import { useEffect, useRef, useState } from 'react';
import { sampleImageHint } from '../../lib/sampleImageSupport';
import { sampleError } from '../../lib/samples';

export function useSampleImage(waybill = false) {
  const browserHint = sampleImageHint();
  const active = useRef<{ url: string; request: AbortController } | null>(null);
  const [image, setImage] = useState<{ url?: string; progress?: number; error?: string }>();

  function warm() {
    if (browserHint || active.current) return;
    void import('../../lib/sampleOcr').then(module => {
      if (!active.current) module.warmSampleOcr();
    }).catch(() => {}); // A failed preload should not interrupt manual entry.
  }

  function dispose() {
    if (!active.current) return;
    active.current.request.abort();
    URL.revokeObjectURL(active.current.url);
    active.current = null;
  }
  useEffect(() => dispose, []);

  function clear() {
    dispose();
    setImage(undefined);
  }

  async function read(file: File, apply: (text: string) => void) {
    if (browserHint) return;
    clear();
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type) || !file.size || file.size > 12 * 1024 * 1024) {
      setImage({ error: '请选择不超过 12 MB 的 PNG、JPEG 或 WebP 图片。' });
      return;
    }
    const url = URL.createObjectURL(file);
    const request = new AbortController();
    active.current = { url, request };
    const { signal } = request;
    setImage({ url, progress: 0 });
    try {
      const { recognizeSampleImage } = await import('../../lib/sampleOcr');
      if (signal.aborted) return;
      const text = await recognizeSampleImage(file, {
        waybill, signal, onProgress: progress => { if (!signal.aborted) setImage({ url, progress }); },
      });
      if (signal.aborted) return;
      setImage({ url });
      apply(text);
    } catch (error) {
      if (!signal.aborted) setImage({ url, error: sampleError(error) });
    }
  }
  return { image, clear, read, browserHint, warm };
}
