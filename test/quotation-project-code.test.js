import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { quotationPdfFilename } from '../src/lib/quotationPdfFilename.ts';

const directory = mkdtempSync(join(tmpdir(), 'teao-quote-project-code-'));
const dbPath = join(directory, 'quotation.db');
process.env.QUOTATION_DB_PATH = dbPath;
process.env.DATA_DIR = directory;
process.env.NODE_ENV = 'production';
const store = await import('../server/services/quotation-store.js');
const quote = (no, remark, projectCode) => ({
  customer: { name: '客户' },
  quoteMeta: { no, date:'2026-11-30', currency:'CNY', projectCode },
  products: [{ id:'p1', name:'产品', remark, price:1, qty:1 }], terms:[], molds:[],
});

test('domestic project codes normalize, appear in list search and can be cleared', () => {
  store.initQuotationDB();
  const input = quote('A-01', '', ' e15 ');
  const record = store.createQuotation({market:'domestic',quotation:input},'sales');
  assert.equal(record.projectCode,'E15');
  assert.equal(record.quotation.quoteMeta.projectCode,'E15');
  const list = store.listQuotations({market:'domestic',keyword:'e15',dateFrom:'2026-11-30',dateTo:'2026-11-30'});
  assert.equal(list.total,1);
  assert.equal(list.data[0].projectCode,'E15');
  const legacyEdit=quote('A-01','');
  delete legacyEdit.quoteMeta.projectCode;
  const preserved=store.updateQuotation(record.id,{market:'domestic',quotation:legacyEdit},'sales');
  assert.equal(preserved.projectCode,'E15');
  const cleared = store.updateQuotation(record.id,{market:'domestic',quotation:quote('A-01','','')},'sales');
  assert.equal(cleared.projectCode,'');
  assert.equal(store.listQuotations({market:'domestic',keyword:'e15'}).total,0);
  const international = store.createQuotation({market:'international',quotation:input},'sales');
  assert.equal(international.projectCode,'');
});

test('candidate review is read-only, fills only selected unchanged rows and records a revision', () => {
  store.initQuotationDB();
  const create = (no,remark,market='domestic') => store.createQuotation({market,quotation:quote(no,remark)},'sales');
  const eligible = create('P-01','Ｅ１５，内部待确认');
  const edited = create('P-02','B70');
  const skip = create('P-03','SX21');
  const ambiguous = create('P-04','E15 B70');
  const international = create('P-05','V21','international');
  const snapshot = store.previewQuotationProjectCodes();
  assert.equal(store.getQuotation(eligible.id).projectCode,'');
  assert.ok(!snapshot.some(row=>row.id===international.id));
  assert.deepEqual(snapshot.find(row=>row.id===ambiguous.id).codes,['E15','B70']);
  const first = snapshot.find(row=>row.id===eligible.id);
  const changed = snapshot.find(row=>row.id===edited.id);
  assert.deepEqual(first.codes,['E15']);
  assert.equal(first.remarks[0].text,'Ｅ１５，内部待确认');
  store.updateQuotation(edited.id,{market:'domestic',quotation:quote('P-02','B70 修改了备注')},'sales');
  const confirmed = [
    {id:first.id,code:'E15',fingerprint:first.fingerprint},
    {id:changed.id,code:'B70',fingerprint:changed.fingerprint},
  ];
  const result = store.applyQuotationProjectCodes(confirmed,'approver');
  assert.deepEqual(result.applied,[eligible.id]);
  assert.equal(result.skipped[0].reason,'remark_changed');
  assert.equal(store.getQuotation(eligible.id).quotation.products[0].remark,'Ｅ１５，内部待确认');
  assert.equal(store.getQuotation(skip.id).projectCode,'');
  assert.equal(store.getQuotation(eligible.id).quotation.quoteMeta.projectCode,'E15');
  assert.equal(store.applyQuotationProjectCodes(confirmed,'approver').skipped[0].reason,'already_set');

  const db = new Database(dbPath,{readonly:true});
  try {
    const revision=db.prepare("SELECT changed_by FROM quotation_revisions WHERE quotation_id=? AND action='project_code_backfill'").all(eligible.id);
    assert.deepEqual(revision,[{changed_by:'approver'}]);
  } finally {
    db.close();
  }
});

test('only the domestic PDF filename has a project suffix when present', () => {
  const withCode = quote('A-01', '', ' e15 ');
  assert.equal(quotationPdfFilename(withCode,'domestic'),'报价单_A-01_客户_2026-11-30_E15.pdf');
  assert.equal(quotationPdfFilename(quote('A-01','',' '),'domestic'),'报价单_A-01_客户_2026-11-30.pdf');
  assert.equal(quotationPdfFilename(withCode,'international'),'Quotation_A-01_客户_2026-11-30.pdf');
});

test('history review and its write action require administrator access', async () => {
  process.env.JWT_SECRET = 'fixture-quotation-project-code-auth-12345';
  process.env.INITIAL_ADMIN_PASSWORD = 'FixtureQuoteAdmin2026!';
  const express = (await import('../server/node_modules/express/index.js')).default;
  const users = await import('../server/services/users.js');
  const { registerQuotationRoutes } = await import('../server/routes/quotations.js');
  await users.initDefaultAdmin();
  await users.registerUser({username:'sales-review',name:'Sales Review',password:'FixtureSalesReview2026!'});
  await users.approveUser(users.listUsers().find(user=>user.username==='sales-review').id);
  const admin = await users.loginUser({username:'admin',password:process.env.INITIAL_ADMIN_PASSWORD});
  const user = await users.loginUser({username:'sales-review',password:'FixtureSalesReview2026!'});
  assert.ok(admin.token && user.token);
  const app = express();
  app.use(express.json());
  registerQuotationRoutes(app);
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const url='http://127.0.0.1:'+server.address().port+'/api/quotations/project-code-backfill';
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{headers:{Authorization:'Bearer '+user.token}})).status,403);
    assert.equal((await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+user.token}})).status,403);
    const preview=await fetch(url,{headers:{Authorization:'Bearer '+admin.token}});
    assert.equal(preview.status,200);
    assert.equal(preview.headers.get('Cache-Control'),'no-store');
    assert.ok((await preview.json()).data.length>0);
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
});

test.after(() => {
  store.closeQuotationDB();
  rmSync(directory,{recursive:true,force:true});
});
