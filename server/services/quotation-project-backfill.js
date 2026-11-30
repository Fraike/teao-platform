import { createHash } from 'node:crypto';

const candidatePattern = /(?<![A-Za-z0-9_/-])[A-Za-z]{1,3}\d{2,4}(?![A-Za-z0-9_/-])/g;

function inspectQuotationProjectCode(row) {
  const quotation = JSON.parse(row.quotation_json);
  if (!quotation?.quoteMeta || !Array.isArray(quotation.products) || quotation.quoteMeta.projectCode) return null;
  const productRemarks = quotation.products.map(product => [
    product?.id ?? null,
    typeof product?.remark === 'string' ? product.remark : '',
  ]);
  const codes = new Set();
  const remarks = [];
  productRemarks.forEach(([, text], index) => {
    const matches = [...text.normalize('NFKC').matchAll(candidatePattern)];
    if (!matches.length) return;
    remarks.push({ productName: String(quotation.products[index]?.name ?? ''), text });
    for (const [match] of matches) codes.add(match.toUpperCase());
  });
  const fingerprint = createHash('sha256').update(JSON.stringify(productRemarks)).digest('hex');
  return { quotation, candidate: { id: row.id, quoteNo: row.quote_no, codes: [...codes], remarks, fingerprint } };
}

export function previewProjectCodes(database) {
  const rows = database.prepare(`
    SELECT id, quote_no, quotation_json FROM quotations
    WHERE market = 'domestic' AND project_code = ''
    ORDER BY quote_date DESC, quote_no
  `).iterate();

  const candidates = [];
  for (const row of rows) {
    const inspected = inspectQuotationProjectCode(row);
    if (inspected?.candidate.codes.length) candidates.push(inspected.candidate);
  }
  return candidates;
}

export function applyProjectCodes(database, selections, actor) {
  const read = database.prepare('SELECT id, quote_no, market, project_code, quotation_json FROM quotations WHERE id = ?');
  const write = database.prepare(`
    UPDATE quotations SET project_code = ?, quotation_json = ?, updated_at = ?, updated_by = ?
    WHERE id = ? AND market = 'domestic' AND project_code = ''
  `);
  const revision = database.prepare(`
    INSERT INTO quotation_revisions (quotation_id, action, quotation_json, changed_at, changed_by)
    VALUES (?, 'project_code_backfill', ?, ?, ?)
  `);

  return database.transaction(() => {
    const applied = [];
    const skipped = [];
    const now = new Date().toISOString();
    for (const { id, code, fingerprint } of selections) {
      const row = read.get(id);
      let reason;
      if (!row || row.market !== 'domestic') reason = 'not_eligible';
      else if (row.project_code) reason = 'already_set';
      else {
        const inspected = inspectQuotationProjectCode(row);
        const candidate = inspected?.candidate;
        if (!candidate) reason = 'already_set';
        else if (candidate.fingerprint !== fingerprint) reason = 'remark_changed';
        else if (candidate.codes.length !== 1 || candidate.codes[0] !== code) reason = 'candidate_conflict';
        else {
          inspected.quotation.quoteMeta.projectCode = code;
          const snapshot = JSON.stringify(inspected.quotation);
          write.run(code, snapshot, now, actor, id);
          revision.run(id, snapshot, now, actor);
          applied.push(id);
        }
      }
      if (reason) skipped.push({ id, reason });
    }
    return { applied, skipped };
  }).immediate();
}
