import type { Worker as TextWorker } from 'tesseract.js';

interface SampleOcrOptions {
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

async function prepareImage(file: Blob, signal: AbortSignal) {
  const image = await createImageBitmap(file);
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, 4096 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('浏览器无法读取图片，请手动填写。');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    image.close();
  }
}

export async function recognizeSampleImage(file: Blob, options: SampleOcrOptions = {}): Promise<string> {
  if (file.type && (!file.type.startsWith('image/') || file.type === 'image/svg+xml')) {
    throw new Error('请选择截图或照片。');
  }
  if (!file.size || file.size > 12 * 1024 * 1024) throw new Error('图片大小需小于 12 MB。');
  const deadline = AbortSignal.timeout(60_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  signal.throwIfAborted();
  options.onProgress?.(0);
  let worker: TextWorker | undefined;
  let disposed = false;
  let rejectJob: (reason: unknown) => void = () => {};
  const interrupted = new Promise<never>((_, reject) => { rejectJob = reject; });
  const cancel = () => rejectJob(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const [{ createWorker, OEM }, { default: workerPath }, { default: corePath }, image] = await Promise.race([interrupted, Promise.all([
      import('tesseract.js'),
      import('tesseract.js/dist/worker.min.js?url&no-inline'),
      import('tesseract.js-core/tesseract-core-lstm.wasm.js?url&no-inline'),
      prepareImage(file, signal),
    ])]);
    options.onProgress?.(0.2);
    const preparing = createWorker('eng+chi_sim', OEM.LSTM_ONLY, {
      workerPath, corePath, workerBlobURL: false, cacheMethod: 'none',
      langPath: import.meta.env.BASE_URL + 'assets/sample-ocr',
      errorHandler: rejectJob,
      logger: event => {
        if (!disposed && event.status === 'recognizing text') {
          options.onProgress?.(0.35 + Math.min(event.progress, 1) * 0.65);
        }
      },
    }).then(instance => {
      if (disposed) void instance.terminate();
      else worker = instance;
      return instance;
    });
    const engine = await Promise.race([preparing, interrupted]);
    const { data } = await Promise.race([engine.recognize(image), interrupted]);
    const text = data.text.trim();
    if (!text) throw new Error('未识别到文字，请换一张清晰图片或手动填写。');
    options.onProgress?.(1);
    return text;
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (deadline.aborted) throw new Error('图片识别超时，请重试或手动填写。', { cause: error });
    if (error instanceof Error && /[\p{Script=Han}]/u.test(error.message)) throw error;
    throw new Error('图片识别失败，请换一张清晰图片或手动填写。', { cause: error });
  } finally {
    disposed = true;
    signal.removeEventListener('abort', cancel);
    await worker?.terminate();
  }
}
