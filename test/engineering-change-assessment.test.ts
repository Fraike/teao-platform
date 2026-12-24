import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessmentSubmission, blankAllocation, initialAssessment, siteAllocation } from '../src/lib/engineeringChange.ts';
import { materialDefaultWarehouse, workInProgressScope } from '../server/shared/engineering-change-content.ts';

test('assessment sends one shared manual time and retains the individual Kingdee time and location', () => {
  const manual = '2026-11-24T01:00:00.000Z';
  const kingdee = '2026-11-24T02:00:00.000Z';
  const result = assessmentSubmission({ materials: [], noImpact: false, note: '', manualCheckedAt: manual, lines: [
    { ...blankAllocation('m1'), warehouseScope: workInProgressScope, stock: '8', wip: '3', scrap: '9' },
    { ...blankAllocation('m2'), warehouseScope: '半成品仓', warehouse: '二仓 / A01', checkedAt: kingdee, stock: '10', wip: '4' },
    { ...blankAllocation('m3'), warehouseScope: '成品仓', batch: 'A', originalWarehouse: '三仓',
      warehouse: '三仓', legacyMixed: true, stock: '5', wip: '2', needsScrap: true, scrap: '3' },
  ] });
  assert.deepEqual(result.lines.map(row => [row.stock, row.wip, row.scrap, row.checkedAt]), [
    ['0', '3', '0', manual], ['10', '0', '0', kingdee], ['5', '2', '3', manual],
  ]);
  assert.equal(result.lines[1].warehouse, '二仓 / A01');
  assert.equal(result.lines[2].warehouse, '三仓');
  assert.equal(result.lines[2].batch, 'A');
});

test('only product and semi-finished default warehouse names label material search results', () => {
  assert.equal(materialDefaultWarehouse('成品仓'), '成品仓');
  assert.equal(materialDefaultWarehouse(' 半成品仓 '), '半成品仓');
  assert.equal(materialDefaultWarehouse('原料仓'), undefined);
  assert.equal(materialDefaultWarehouse(''), undefined);
});

test('withdrawn assessment restores the original allocation and department for editing', () => {
  const at = '2026-12-17T02:00:00.000Z';
  const materials = [{ id: 'm1', code: 'M01', name: '半成品', unit: '个' }];
  const draft = { title: '材料调整', materials: [] };
  const line = { materialId: 'm1', warehouseScope: '半成品仓', warehouse: '一仓', batch: 'A',
    stock: '10', semi: '3', wip: '2', scrap: '4', sourceKind: '现场盘点', source: '实点',
    checkedAt: at, disposition: '按原用途继续使用' };
  const values = initialAssessment({
    id: 'test', number: 'EC-1', creator: 'eng', title: draft.title, status: 'assessment',
    version: 4, updatedAt: at, draft, history: [], records: [],
    rounds: [{ number: 1, at, draft, affectedMaterials: materials, lines: [line], reviewers: [],
      note: '原评估说明', scrapDepartment: '装配部', withdrawal: { actor: 'pmc', note: '遗漏物料', at } }],
  });
  assert.deepEqual(values.materials, materials);
  assert.equal(values.scrapDepartment, '装配部');
  assert.equal(values.note, '原评估说明');
  assert.equal(values.lines[0].needsScrap, true);
  assert.equal(values.lines[0].checkedAt, undefined);
  const manualCheckedAt = '2026-12-17T03:00:00.000Z';
  assert.deepEqual(assessmentSubmission({ ...values, manualCheckedAt }).lines, [{ ...line, checkedAt: manualCheckedAt }]);
});

test('site findings populate PMC work in progress after a no-impact assessment', () => {
  const material = { id: 'm1', code: 'A', name: '轴芯', unit: '个' };
  const draft = { title: '调整', materials: [] };
  const change = {
    id: 'test', number: 'EC-1', creator: 'eng', title: draft.title, status: 'assessment' as const,
    version: 4, updatedAt: '', draft, history: [], records: [],
    rounds: [{ number: 1, at: '', draft, noImpact: true, affectedMaterials: [], lines: [], note: '',
      reviewers: [{ name: '装配部', userId: 'maker', siteCheck: { needsReview: true, kind: 'scrap' as const, lines: [
        { materials: [material], location: '一线', batch: 'A', scrap: '2', quantity: '3', disposition: '隔离' },
      ] } }] }],
  };
  const values = initialAssessment(change);
  assert.equal(values.noImpact, false);
  assert.deepEqual(values.materials, [material]);
  assert.deepEqual(change.rounds[0].affectedMaterials, []);
  const row = assessmentSubmission({ ...values, siteConfirmed: true }).lines[0];
  assert.deepEqual([row.warehouse, row.wip, row.stock, row.scrap, row.batch], ['一线', '3', '0', '2', 'A']);
});

test('linked shop floor discrepancies stay separate from Kingdee until PMC adds extra WIP', () => {
  const material = { id: 'm1', code: 'A', name: '轴芯', unit: '个' };
  const draft = { title: '调整', materials: [material] };
  const original = { ...blankAllocation('m1'), warehouseScope: '半成品仓', warehouse: '一仓', batch: 'A',
    stock: '100', scrap: '1', sourceKind: '金蝶即时库存', source: '仓库汇总', disposition: '隔离待处理' };
  const feedback = { linkedLine: 0, materials: [material], location: '一线', batch: 'B',
    scrap: '2', quantity: '3', disposition: '隔离' };
  const values = initialAssessment({
    id: 'test', number: 'EC-1', creator: 'eng', title: draft.title, status: 'assessment',
    version: 4, updatedAt: '', draft, history: [], records: [],
    rounds: [{ number: 1, at: '', draft, lines: [original], note: '',
      reviewers: [{ name: '装配部', userId: 'maker', siteCheck: { needsReview: true, kind: 'scrap', lines: [feedback] } }] }],
  });
  assert.equal(values.lines.length, 1);
  values.lines.push(siteAllocation('装配部', feedback));
  const [stock, site] = assessmentSubmission({ ...values, siteConfirmed: true }).lines;
  assert.deepEqual([stock.stock, stock.wip, stock.batch, stock.scrap, stock.sourceKind, stock.source],
    ['100', '0', 'A', '1', '金蝶即时库存', '仓库汇总']);
  assert.deepEqual([site.stock, site.wip, site.batch, site.scrap, site.sourceKind, site.warehouse],
    ['0', '3', 'B', '2', '现场盘点', '一线']);
});

test('PMC starts with engineering materials and bulk selection does not submit hidden allocations', () => {
  const materials = [{ id: '1', code: 'B01', name: '底座', unit: '个' }];
  const initial = initialAssessment({ rounds: [], draft: { materials } } as Parameters<typeof initialAssessment>[0]);
  assert.deepEqual(initial.materials, materials);
  assert.equal(initial.impact, undefined);
  const result = assessmentSubmission({ ...initial, impact: 'keep', keepDisposition: '按原用途继续使用',
    scrapDepartment: '装配部', lines: [{ ...blankAllocation('1'), needsScrap: true, scrap: '10' }] });
  assert.deepEqual(result.lines, []);
  assert.equal(result.noImpact, false);
  assert.equal(result.scrapDepartment, undefined);
  assert.equal('keepDisposition' in result && result.keepDisposition, '按原用途继续使用');
});

test('engineering resubmission resets a prior bulk decision while PMC withdrawal preserves it', () => {
  const materials = [{ id: '2', code: 'B02', name: '新底座', unit: '个' }];
  const change = { draft: { materials }, records: [], history: [{ action: 'assess' }, { action: 'withdrawAssessment' }],
    rounds: [{ draft: { materials: [] }, lines: [], reviewers: [], affectedMaterials: [{ id: '1' }], keepDisposition: '限定客户使用', note: '仅原客户' }],
  } as unknown as Parameters<typeof initialAssessment>[0];
  assert.equal(initialAssessment(change).impact, 'keep');
  change.history[1].action = 'submit';
  const fresh = initialAssessment(change);
  assert.deepEqual(fresh.materials, materials);
  assert.equal(fresh.impact, undefined);
  assert.equal(fresh.keepDisposition, undefined);
  assert.equal(fresh.note, '');
});

test('a changed engineering material starts a fresh assessment with no inherited scrap or warehouse', () => {
  const old = { id: '1', code: 'M01', name: '旧齿轮', unit: '个' };
  const next = { ...old, code: 'M02', id: '2' };
  const change = { draft: { materials: [next] }, history: [{ action: 'assess' }, { action: 'submit' }], records: [],
    rounds: [{ draft: { materials: [old] }, lines: [{ materialId: '1', warehouse: '旧仓', scrap: '1' }],
      affectedMaterials: [old], reviewers: [], scrapDepartment: '注塑部', note: '旧料报废' }],
  } as unknown as Parameters<typeof initialAssessment>[0];
  const fresh = initialAssessment(change);
  assert.deepEqual(fresh.materials, [next]);
  assert.deepEqual(fresh.lines, [blankAllocation('2')]);
  assert.equal(fresh.impact, undefined);
  assert.equal(fresh.note, '');
  assert.equal(fresh.scrapDepartment, undefined);
});
