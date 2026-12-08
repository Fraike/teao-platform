import { fail, field, obj } from './engineering-change-rules.ts';

export const evidenceMaxBytes = 8 * 1024 * 1024;
const formats: Record<string, (bytes: Buffer) => boolean> = {
  'image/png': bytes => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/jpeg': bytes => bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
  'image/webp': bytes => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
  'application/pdf': bytes => bytes.toString('ascii', 0, 5) === '%PDF-',
};

export function readEvidenceUpload(item: unknown, remaining: number, photoOnly = false) {
  const file = obj(item);
  const name = field(file.name, '文件名', 180);
  if (/[\r\n\0/\\]/.test(name) || /[\uD800-\uDFFF]/u.test(name)) fail(400, '文件名无效');
  const mime = field(file.mime, '文件类型', 60);
  const check = Object.hasOwn(formats, mime) ? formats[mime] : undefined;
  if (!check || (photoOnly && !mime.startsWith('image/')) || typeof file.base64 !== 'string' ||
    file.base64.length > Math.ceil(evidenceMaxBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64)) {
    fail(400, photoOnly ? '请上传 JPG、PNG 或 WebP 报废照片' : '请上传 JPG、PNG、WebP 或 PDF 文件');
  }
  const bytes = Buffer.from(file.base64, 'base64');
  if (!check(bytes)) fail(400, '附件内容与文件类型不符');
  if (bytes.length > remaining) fail(400, photoOnly ? '报废照片不能超过 8 MB' : '附件合计不能超过 8 MB');
  return { name, mime, bytes };
}
