import { DEFAULT_SAMPLE_CARRIER, SAMPLE_CARRIERS } from '../../server/shared/sample-access.ts';
import { standardCategoryKey } from '../../server/shared/product-classification.ts';
import { api } from './api';
import type { SampleAction, SampleConfig, SampleDetail, SampleDraft, SampleDraftInput, SampleListRow, SampleOptions, SampleProduct, SampleRequest, SampleSettings, SampleSettingsInput } from '../types/samples';
import type { SampleHistoryDetail } from '../types/sampleHistory';
import type { SampleShipmentRegistration } from '../types/samples';
import type { ProductArchive, ProductListResponse } from '../types/product';
import { finishedProductModelNames, groupFinishedProductModels, productModelSearchKey } from './productSeries';

const base = '/api/samples';
const itemUrl = (id: string) => base + '/' + encodeURIComponent(id);
export function sampleCarrierFields(carrier = DEFAULT_SAMPLE_CARRIER) {
  return SAMPLE_CARRIERS.includes(carrier) ? { carrier } : { carrier: '其他', customCarrier: carrier };
}

export const samplesApi = {
  list: (query: string, signal: AbortSignal) => api.get<{ data: { rows: SampleListRow[]; total: number } }>(base + '?' + query, { signal }),
  get: (id: string, signal: AbortSignal) => api.get<{ data: SampleDetail | SampleHistoryDetail }>(itemUrl(id), { signal }),
  create: (body: SampleRequest & { draftId?: string }) => api.post<{ data: SampleDetail }>(base, body),
  registerShipment: (body: SampleShipmentRegistration) =>
    api.post<{ data: SampleDetail }>(base + '/engineering-registration', body),
  draft: (signal?: AbortSignal) => api.get<{ data: SampleDraft | null }>(base + '/draft', { signal }),
  saveDraft: (body: SampleDraftInput & { expectedId?: string }) => api.put<{ data: SampleDraft }>(base + '/draft', body),
  act: (id: string, version: number, action: SampleAction, values: Record<string, unknown>) =>
    api.post<{ data: SampleDetail }>(itemUrl(id) + '/actions', { ...values, version, action }),
  options: (signal: AbortSignal) => api.get<{ data: SampleOptions }>(base + '/options', { signal }),
  catalog: (signal: AbortSignal) => api.get<ProductListResponse>('/api/products', { signal }),
  settings: (signal: AbortSignal) => api.get<{ data: SampleSettings }>(base + '/settings', { signal }),
  configure: (body: SampleSettingsInput) => api.put<{ data: SampleConfig }>(base + '/settings', body),
  attachment: (id: string, fileId: string, signal: AbortSignal) =>
    api.getBlob(itemUrl(id) + '/attachments/' + encodeURIComponent(fileId), { signal }),
};
export interface SampleModelOption { model: string; products: SampleProduct[] }

export const sampleModelMatchKey = (model: string) => productModelSearchKey(model).replace(/^RD(?=(?:T|V|R|TR)\d)/, '');

export function sampleModelOptions(products: ProductArchive[]): SampleModelOption[] {
  const byModel = new Map<string, Map<string, SampleProduct>>();
  for (const product of products) {
    for (const model of finishedProductModelNames(product)) {
      const candidates = byModel.get(model) ?? new Map<string, SampleProduct>();
      candidates.set(product.id, { id: product.id, name: product.name, number: product.internalNumber, model: product.model,
        categoryKeys: [standardCategoryKey(product.categoryId, product.category), ...(product.standards ?? []).map(s => s.categoryKey)].filter(Boolean) });
      byModel.set(model, candidates);
    }
  }
  const models = new Set(groupFinishedProductModels(products).flatMap(group => group.models));
  return Array.from(models, model => ({ model, products: [...(byModel.get(model)?.values() ?? [])] }));
}
export const sampleError = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试';
export const displaySampleTime = (time: string) => new Date(time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
