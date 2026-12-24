import { createWorker, OEM, type Worker as TextWorker } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url&no-inline';
import baseCore from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import simdCore from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';

import { parseWaybill, waybillPanel } from './sampleWaybill';

interface SampleOcrOptions {
  waybill?: boolean;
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

function cardRegions(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const panel = waybillPanel(pixels, width, height);
  if (!panel) return;
  const { top: offset, left: origin, width: panelWidth, height: panelHeight } = panel;
  function region(left: number, top: number, right: number, bottom: number, retry = false) {
    const part = document.createElement('canvas');
    const x = origin + Math.round(panelWidth * left), y = offset + Math.round(panelHeight * top);
    const w = Math.round(panelWidth * (right - left)), h = Math.round(panelHeight * (bottom - top));
    const scale = Math.max(1, Math.min(4, Math.round((retry ? 1200 : 880) / panelWidth)));
    part.width = w * scale;
    part.height = h * scale;
    const ctx = part.getContext('2d')!;
    ctx.imageSmoothingEnabled = retry;
    ctx.drawImage(canvas, x, y, w, h, 0, 0, part.width, part.height);
    if (top < .5 && !retry) return part;
    const image = ctx.getImageData(0, 0, part.width, part.height);
    for (let i = 0; i < image.data.length; i += 4) {
      const value = retry ? (image.data[i] - 150) * 2.5 : (image.data[i] - 195) * 4.25;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
    }
    ctx.putImageData(image, 0, 0);
    return part;
  }
  return {
    number: (retry: boolean) => region(.015, .01, .98, .26, retry),
    recipient: (retry: boolean) => region(.625, .67, .98, .91, retry),
  };
}

interface Session {
  worker: Promise<TextWorker>;
  progress?: (value: number) => void;
  fail?: (reason: unknown) => void;
}

let spare: Session | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;

function release(session: Session) {
  clearTimeout(expiry);
  if (spare) void spare.worker.then(worker => worker.terminate(), () => {});
  session.progress = session.fail = undefined;
  spare = session;
  expiry = setTimeout(() => {
    spare = undefined;
    void session.worker.then(worker => worker.terminate(), () => {});
  }, 90_000);
}

// Probe WebAssembly SIMD (i8x16.splat + i8x16.popcnt) before loading the local core.
const corePath = WebAssembly.validate(new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
])) ? simdCore : baseCore;

function acquire(): Session {
  if (spare) {
    clearTimeout(expiry);
    const session = spare;
    spare = undefined;
    return session;
  }
  // Language loading can fail through errorHandler before createWorker resolves.
  let rejectInit!: (reason: unknown) => void;
  const failed = new Promise<never>((_, reject) => { rejectInit = reject; });
  const session: Session = {
    worker: Promise.race([failed, createWorker('eng+chi_sim', OEM.LSTM_ONLY, {
      workerPath, corePath, workerBlobURL: false,
      langPath: import.meta.env.BASE_URL + 'assets/sample-ocr',
      errorHandler: error => { rejectInit(error); session.fail?.(error); },
      logger: event => {
        if (event.status === 'recognizing text') session.progress?.(event.progress);
      },
    })]),
  };
  return session;
}

export function warmSampleOcr() {
  if (spare) return;
  const session = acquire();
  release(session);
  void session.worker.catch(() => {
    if (spare === session) {
      clearTimeout(expiry);
      spare = undefined;
    }
  });
}

async function readImage(engine: TextWorker, canvas: HTMLCanvasElement, options: SampleOcrOptions, signal: AbortSignal) {
  if (options.waybill) {
    const parts = cardRegions(canvas);
    if (parts) {
      let number: string | undefined;
      for (const retry of [false, true]) {
        const code = (await engine.recognize(parts.number(retry))).data.text;
        signal.throwIfAborted();
        number = parseWaybill(code).number;
        if (number?.startsWith('SF')) break;
      }
      if (number?.startsWith('SF')) {
        options.onProgress?.(.65);
        for (const retry of [false, true]) {
          const name = (await engine.recognize(parts.recipient(retry))).data.text.replace(/\s/g, '');
          signal.throwIfAborted();
          if (/^[\p{Script=Han}·*×]{2,12}$/u.test(name)) return number + '\n收件人:' + name;
        }
        return number;
      }
    }
  }
  return (await engine.recognize(canvas)).data.text.trim();
}

export async function recognizeSampleImage(file: Blob, options: SampleOcrOptions = {}): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type)) throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
  if (!file.size || file.size > 12 * 1024 * 1024) throw new Error('图片大小需小于 12 MB。');
  const deadline = AbortSignal.timeout(60_000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  signal.throwIfAborted();
  let session: Session | undefined;
  let reading: Promise<string> | undefined;
  let rejectJob: (reason: unknown) => void = () => {};
  const interrupted = new Promise<never>((_, reject) => { rejectJob = reject; });
  const cancel = () => rejectJob(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    session = acquire();
    signal.throwIfAborted();
    session.fail = rejectJob;
    if (!options.waybill) session.progress = value => options.onProgress?.(.35 + value * .6);
    options.onProgress?.(.2);
    const [engine, image] = await Promise.race([Promise.all([session.worker, prepareImage(file, signal)]), interrupted]);
    options.onProgress?.(.35);
    reading = readImage(engine, image, options, signal);
    const text = await Promise.race([reading, interrupted]);
    release(session);
    session = undefined;
    if (!text) throw new Error('未识别到文字，请换一张清晰图片或手动填写。');
    options.onProgress?.(1);
    return text;
  } catch (error) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (deadline.aborted) throw new Error('图片识别超时，请重试或手动填写。', { cause: error });
    if (error instanceof Error && /[\p{Script=Han}]/u.test(error.message)) throw error;
    throw new Error('图片识别失败，请换一张清晰图片或手动填写。', { cause: error });
  } finally {
    signal.removeEventListener('abort', cancel);
    if (session) {
      const worker = session.worker;
      session.progress = session.fail = undefined;
      // Tesseract converts the canvas asynchronously before posting to its worker.
      // On a replacement, let the pending post finish before disposing the worker.
      const stop = () => { void worker.then(instance => instance.terminate(), () => {}); };
      if (reading && options.signal?.aborted && !deadline.aborted) {
        const fallback = setTimeout(stop, 10_000);
        const dispose = () => { clearTimeout(fallback); stop(); };
        void reading.then(dispose, dispose);
      } else stop();
    }
  }
}
