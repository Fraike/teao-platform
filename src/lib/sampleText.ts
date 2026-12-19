import { isRandomTorque, randomTorque } from '../../server/shared/sample-torque.ts';
import type { SampleItem, SampleRequest } from '../types/samples.ts';

const modelPattern = /(?<![A-Z0-9-])(?:[A-Z]{1,8}(?:-[A-Z0-9]{1,12})*-[A-Z]{0,7}|[A-Z]{1,8})\d[A-Z0-9]*(?:-[A-Z0-9]+)*(?![A-Z0-9-])|(?<=型号\s*[:：]?\s*)[A-Z0-9-]*\d[A-Z0-9-]*/gi;
const torquePattern = /(?:选品阶段)?(?:扭[矩力]\s*[:：]?\s*随机|随机扭[矩力])|(?:需求扭矩|扭矩)\s*[:：]?\s*\d+(?:\.\d+)?\s*(?:kgf\s*[.·]\s*cm|kg(?![a-z])|gf\s*[.·]\s*cm|克(?:力[·.]?厘米)?|g(?![a-z]))|(?<![\d.])\d+(?:\.\d+)?\s*(?:kgf\s*[.·]\s*cm|kg(?![a-z])|gf\s*[.·]\s*cm|克力[·.]?厘米|克\s*扭矩|g(?![a-z]))/gi;
const addressPattern = /(?:收件地址|寄送地址|地址\s*[:：]|寄往|寄到|收货地址)\s*[:：]?\s*([^，,；;\n]+?)(?=\s*(?:[，,；;\n]|型号\s*[:：]?|电话\s*[:：]?|收件人\s*[:：]?|$))/;
const phonePattern = /(?<!\d)(?:\+?86[ -]?)?1[3-9]\d{9}(?!\d)/;
const labeledPhone = /(?:电话|手机|联系方式)\s*[:：]?\s*(\+?\d[\d ()-]{5,24}\d)/;
const addressLinePattern = /^[\p{Script=Han}]{2,18}(?:省|市|自治区|县|区).{2,160}(?:路|街|巷|道|村|号|园|栋|楼|镇|室)/u;
const numberedAddressPrefix = /^(.+?(?:[路街巷道]\s*\d{1,8}(?:号院?)?|\d+(?:号院?|栋|楼|室))(?:\s*\d+(?:栋|楼|室))*)\s*/u;
const companyAndNamePattern = /^([\p{Script=Han}A-Z][\p{Script=Han}A-Z0-9()（）&· .-]{1,118}公司)\s*([\p{Script=Han}·]{2,8})$/iu;
const compactModelTorque = /(?<![A-Z0-9-])((?:RD-)?(?:TR|T|V|R)\d+[A-Z]{1,4})(?=\d+(?:\.\d+)?\s*(?:kgf\s*[.·]\s*cm|gf\s*[.·]\s*cm|kg|g|克)(?:\s|[，,:：×*])*(?:数量\s*[:：]?\s*)?\d+\s*(?:个|件|只|套|pcs))/gi;
const quantityPattern = /(?:数量\s*[:：]?\s*(\d+)\s*(?:个|件|只|套|pcs)?|(\d+)\s*(?:个|件|只|套|pcs)(?![A-Z]))/i;
const pairPattern = /(?<![\d.])(?:(?:需求)?扭矩\s*[:：]?\s*)?(\d+(?:\.\d+)?)\s*(?:kgf\s*[.·]\s*cm|kg(?![a-z])|gf\s*[.·]\s*cm|克(?:力[·.]?厘米)?|g(?![a-z]))\s*(?:[，,:：×x*]\s*)?(?:数量\s*[:：]?\s*)?(\d+)\s*(?:个|件|只|套|pcs)/gi;
const eachPattern = /(?<![\d.])(\d+(?:\.\d+)?(?:(?:\s*[,，、/和]\s*|\s+)\d+(?:\.\d+)?)+)\s*各\s*(\d+)\s*(?:个|件|只|套|pcs)/gi;
const perVariantQuantity = /各\s*\d+\s*(?:个|件|只|套|pcs)/i;
const leadCandidates = ['王文涛', '罗文雪', '王模君'] as const;
type LeadName = (typeof leadCandidates)[number];

const makeDate = (value: string, labels: string): string | undefined => {
  const match = value.match(new RegExp('(?:' + labels + ')\\s*[:：]?\\s*(\\d{4})[-/年](\\d{1,2})[-/月](\\d{1,2})'));
  if (!match) return undefined;
  const date = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0');
  const time = Date.parse(date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? date : undefined;
};

function sampleBatches(text: string, model: RegExpMatchArray) {
  const modelEnd = model.index! + model[0].length;
  const sourceText = text.slice(0, model.index) + ' '.repeat(model[0].length) + text.slice(modelEnd);
  const pairs = [...sourceText.matchAll(pairPattern)];
  if (!pairs.length) return;
  const batches = [
    ...pairs.map(match => ({ match, torques: [match[1]] })),
    ...[...sourceText.matchAll(eachPattern)].map(match => ({ match, torques: match[1].match(/\d+(?:\.\d+)?/g) ?? [] })),
  ].sort((a, b) => a.match.index! - b.match.index!);
  const entries: SampleItem[] = [];
  let unit = 'gf·cm';
  let pending = '';
  let rest = sourceText;
  for (const { match, torques } of batches) {
    if (!Number.isSafeInteger(Number(match[2])) || Number(match[2]) <= 0 || torques.some(torque => Number(torque) <= 0)) {
      pending += (pending ? '；' : '') + match[0].trim();
      continue;
    }
    if (/kg/i.test(match[0])) unit = 'kgf·cm';
    else if (/[0-9]\s*(?:gf|g|克)/i.test(match[0])) unit = 'gf·cm';
    for (const torque of torques) entries.push({
      model: model[0].toUpperCase(), requestedTorque: torque + ' ' + unit,
      torqueSource: match[0].trim(), quantity: Number(match[2]),
    });
    const begin = match.index!;
    rest = rest.slice(0, begin) + ' '.repeat(match[0].length) + rest.slice(begin + match[0].length);
  }
  const unresolved = [...rest.matchAll(torquePattern)].map(match => match[0].trim());
  return entries.length ? { items: entries, unassignedTorque: [pending, ...unresolved].filter(Boolean).join('；') || undefined,
    quantityNeedsReview: Boolean(pending || perVariantQuantity.test(rest)) } : undefined;
}

function splitCompanyContact(contact?: string) {
  if (!contact) return;
  const content = contact.replace(/^(?:收件地址|寄送地址|收货地址|地址\s*[:：]|寄往|寄到)\s*[:：]?\s*/, '');
  const prefix = content.match(numberedAddressPrefix);
  const address = prefix?.[1].trim();
  if (!address && addressLinePattern.test(content)) return;
  const match = (prefix ? content.slice(prefix[0].length) : content).match(companyAndNamePattern);
  return match && { address, customer: match[1].trim(), name: match[2] };
}

export function parseSampleText(raw: string): Pick<SampleRequest, 'customer' | 'recipient' | 'items' | 'sampleOn' | 'dueOn' | 'unassignedTorque'> &
  { leadNames: LeadName[]; quantityNeedsReview?: boolean } {
  const text = raw.trim().replace(/(?<=\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '');
  const phone = text.match(labeledPhone)?.[1] ?? text.match(phonePattern)?.[0];
  const lines = text.split(/[，,；;\n]/).map(line => line.trim());
  const contactLine = phone && lines.find(line => line.endsWith(phone));
  const contactName = contactLine && contactLine.slice(0, -phone.length).trim();
  const companyContact = splitCompanyContact(contactName || undefined);
  const customer = text.match(/(?:客户名称|客户公司|公司名称|收件公司|客户|公司)[ \t]*[:：][ \t]*([^，,；;\n]+)/)?.[1]?.trim()
    ?? companyContact?.customer;
  const name = text.match(/(?:收件人|联系人)\s*[:：]?\s*([\p{L}·]{2,24})(?=\s|\d|[，,；;]|$)/u)?.[1] ??
    companyContact?.name ?? (contactName && /^[\p{Script=Han}·]{2,8}$/u.test(contactName) ? contactName : undefined);
  const address = companyContact?.address ?? text.match(addressPattern)?.[1]?.trim() ?? lines.find(line => addressLinePattern.test(line));
  const email = text.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)?.[0];
  const recipient = { ...(name && { name }), ...(phone && { phone }), ...(address && { address }), ...(email && { email }) };
  const modelText = [companyContact && contactLine, address, customer, email, phone]
    .reduce<string>((value, part) => part ? value.replace(part, ' '.repeat(part.length)) : value, text)
    .replace(compactModelTorque, '$1 ');
  const leadText = modelText.replace(/(?:收件人|联系人)\s*[:：]?\s*[\p{L}·]{2,24}/gu, '');
  const leadNames = leadCandidates.filter(person => leadText.includes(person) && (person !== name ||
    new RegExp('(?:跟单负责人|跟单人|跟单|业务员)\\s*[:：]?\\s*' + person + '|' + person + '\\s*跟单').test(leadText)));
  const models = [...modelText.matchAll(modelPattern)];
  const sampleOn = makeDate(text, '送样日期|寄样日期');
  const dueOn = makeDate(text, '预计送样日期|预计寄样日期|预计出货日(?:期)?|出货日期|预计寄出|要求寄出') ?? sampleOn;
  const batches = models.length === 1 ? sampleBatches(modelText, models[0]) : undefined;
  if (batches) return { customer, recipient, leadNames, sampleOn, dueOn, ...batches };
  const items: SampleItem[] = models.map(match => ({ model: match[0].toUpperCase() }));
  const unassigned: string[] = [];
  let quantityNeedsReview = false;
  for (const [index, clause] of [...modelText.matchAll(/[^；;。\n]+/g)].entries()) {
    const start = clause.index;
    const tokens = models.map((model, offset) => ({ model, offset }))
      .filter(({ model }) => model.index >= start && model.index < start + clause[0].length);
    for (const torque of clause[0].matchAll(torquePattern)) {
      const torqueStart = start + torque.index;
      if (tokens.some(({ model }) => torqueStart >= model.index && torqueStart < model.index + model[0].length)) continue;
      const separated = tokens.length > 1 && tokens.every(({ model }, token) =>
        [...modelText.slice(model.index + model[0].length, tokens[token + 1]?.model.index ?? start + clause[0].length)
          .matchAll(torquePattern)].length === 1);
      const token = tokens.length === 1 ? tokens[0] : separated
        ? tokens.findLast(({ model }) => model.index < start + torque.index) : undefined;
      const targets = /(?:均为|都是|均需|全部)\s*$/.test(clause[0].slice(0, torque.index)) ? tokens
        : token ? [token] : models.length === 1 ? [{ model: models[0], offset: 0 }] : [];
      const source = torque[0].trim();
      for (const target of targets) {
        const item = items[target.offset];
        if (item.torqueSource && item.torqueSource !== source) {
          unassigned.push(item.torqueSource, source);
          delete item.requestedTorque;
          delete item.torqueSource;
          continue;
        }
        item.requestedTorque = isRandomTorque(source) ? randomTorque : source.match(/\d+(?:\.\d+)?/)?.[0] + (/kg/i.test(source) ? ' kgf·cm' : ' gf·cm');
        item.torqueSource = source;
      }
      if (!targets.length) unassigned.push(source);
    }
    if (perVariantQuantity.test(clause[0])) {
      quantityNeedsReview = true;
    } else if (tokens.length === 1 || (!tokens.length && items.length === 1 && index === 0)) {
      const quantity = clause[0].match(quantityPattern);
      if (quantity && Number(quantity[1] || quantity[2]) > 0) {
        items[tokens[0]?.offset ?? 0].quantity = Number(quantity[1] || quantity[2]);
      }
    }
  }
  return { customer, recipient, items, leadNames, sampleOn, dueOn, quantityNeedsReview,
    unassignedTorque: [...new Set(unassigned)].join('；') || undefined };
}
