// Only explicitly labelled winter springs can be separated from older free text.
export function cordStandardFields(fields: Record<string, string>) {
  const result = { ...fields };
  const note = result.import_note?.trim();
  delete result.import_note;
  if (note) {
    const remark = result.remark ?? '';
    const lines = new Set(remark.split(/\r?\n/).map(line => line.trim()));
    const extra = [...new Set(note.split(/\r?\n/).map(line => line.trim()))].filter(line => line && !lines.has(line));
    if (extra.length) result.remark = [remark.trimEnd(), ...extra].filter(Boolean).join('\n');
  }

  const spring = fields.spring ?? '';
  const match = /冬季(?:标准)?弹簧\s*[:：]?\s*/.exec(spring);
  if (match) {
    const summer = spring.slice(0, match.index).trim().replace(/[/／;；]$/, '').trim();
    const winter = spring.slice(match.index + match[0].length).trim();
    if (summer && winter && !/冬季|夏季/.test(winter) && (!fields.winter_spring?.trim() || fields.winter_spring.trim() === winter)) {
      result.spring = summer;
      result.winter_spring = winter;
    }
  }
  return result;
}
