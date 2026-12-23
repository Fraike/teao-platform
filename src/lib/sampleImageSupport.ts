import { browserDiagnostic } from '../../server/shared/frontend-diagnostics.ts';

export const switchBrowserHint = '截图识别请换用 Chrome 或 Edge。';

export function sampleImageBrowser(agent: string, brands?: readonly { brand: string }[]) {
  // Embedded browsers commonly include Chrome in their user agent.
  if (/MicroMessenger|wxwork|\bwv\b|QQBrowser|UCBrowser|SamsungBrowser|OPR\/|Vivaldi|Electron|DingTalk|Lark\//i.test(agent)) return false;
  if (brands?.length) return brands.some(({ brand }) => brand === 'Google Chrome' || brand === 'Microsoft Edge');
  const { browser } = browserDiagnostic(agent);
  return browser === 'Chrome' || browser === 'Edge';
}

export function sampleImageHint() {
  const client = navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } };
  if (!sampleImageBrowser(client.userAgent, client.userAgentData?.brands)) return switchBrowserHint;
  if (typeof createImageBitmap !== 'function' || typeof Worker !== 'function' || typeof WebAssembly === 'undefined'
    || typeof AbortSignal?.any !== 'function' || typeof AbortSignal?.timeout !== 'function') {
    return '截图识别请更新至最新版 Chrome 或 Edge。';
  }
  return '';
}

export function screenshotShortcut() {
  if (/Android|Mobile|iPad|iPhone/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))) {
    return '粘贴截图或从相册选择';
  }
  return (/Mac/.test(navigator.platform) ? '⌘+V' : 'Ctrl+V') + ' 粘贴截图';
}
