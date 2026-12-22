import { greaseCategoryFields } from "../shared/standard-grease.ts";
import { cordDefinitions, isStandardFieldApplicable, seasonalStandardFields, standardBusinessFields } from "./standard-fields.js";
export function publicationSections(standard, version, category) {
  const fields = standardBusinessFields(standard.categoryKey, version.fields || {});
  const paired = !fields.part_type && Object.keys(fields).some(key => /^(lid|seat)_/.test(key));
  const seasonal = seasonalStandardFields(cordDefinitions(standard.categoryKey, category?.fields ?? []));
  const definitions = (Object.hasOwn(fields, "grease_amount_g")
    ? greaseCategoryFields(version.categoryKey || standard.categoryKey, seasonal)
    : seasonal).filter(field => isStandardFieldApplicable(standard.categoryKey, field.key)
    && (!field.variant || field.variant === (paired ? "paired" : "component")));
  const labels = new Map([["test_standard", "夏季／常规测试标准"], ["winter_test_standard", "冬季测试标准"], ...definitions.map(field => [field.key, field.label])]);
  const keys = [...new Set([...definitions.map(field => field.key), ...Object.keys(fields)])]
    .filter(key => !["winter_test_standard", "winter_spring"].includes(key) || String(fields[key] ?? "").trim());
  const parameters = keys.map(key => [labels.get(key) || key, fields[key]]);
  return [{ title: "完整标准参数", rows: parameters }];
}

function cell(value) {
  return String(value === undefined || value === null || value === "" ? "—" : value).replace(/[\r\n]+/g, " ").replace(/\\/g, "\\\\").replace(/[|*`_~<>\[\]]/g, character => `\\${character}`).replace(/\t/g, " ");
}

function publicationMetadata(standard, version, options) {
  const actor = options.reviewerName || version.reviewedBy || (options.directPublish ? version.updatedBy || version.createdBy : "") || "未记录";
  return [["标准", standard.serialNo || "—"], ["版本", `V${version.versionNo}`],
    ["标准性质", version.standardType === "temporary" ? "临时" : "受控"],
    ["客户", version.customer || "—"], ["产品型号", version.model?.trim() || "—"],
    [options.directPublish ? "发布人" : "审核人", actor]];
}

export function buildStandardPublicationMessages(standard, version, category, options = {}) {
  const overflowMetadata = [];
  // Bound repeated headers after Markdown escaping so each packet has room for parameter rows.
  const metadata = publicationMetadata(standard, version, options).map(([label, value]) => {
    const escaped = cell(value);
    if (Buffer.byteLength(escaped, "utf8") <= 384) return `${label}：${escaped}`;
    overflowMetadata.push([label, value]);
    const [preview] = splitStandardPublication(String(value), 160);
    return `${label}：${cell(preview)}…（全文见表格）`;
  }).join("\n\n");
  const heading = `# ${options.directPublish ? "产品标准已发布" : "产品标准审核通过 · 已发布"}\n\n${metadata}\n\n`;
  const limit = 4096 - 160;
  const packets = []; let current = heading;
  const flush = () => { if (current !== heading) packets.push(current.trimEnd()); current = heading; };
  const sections = publicationSections(standard, version, category);
  if (overflowMetadata.length) sections.unshift({ title: "完整发布信息", rows: overflowMetadata });
  for (const section of sections) {
    const header = `## ${section.title}\n\n| 属性 | 标准内容 |\n| --- | --- |\n`;
    if (!section.rows.length) current += header;
    let needsHeader = true;
    for (const [label, value] of section.rows) {
      let continuation = false;
      for (const line of String(value === undefined || value === null || value === "" ? "—" : value).replace(/\r\n?/g, "\n").split("\n")) {
        // Split values before constructing rows; every continuation remains a valid table row.
        for (const rawChunk of splitStandardPublication(line || "—", 450)) {
          const chunk = cell(rawChunk);
          const row = `| ${cell(label)}${continuation ? "（续）" : ""} | ${chunk} |\n`;
          if (Buffer.byteLength(current + (needsHeader ? header : "") + row, "utf8") > limit) { flush(); needsHeader = true; }
          if (Buffer.byteLength(heading + header + row, "utf8") > limit) throw new Error("标准属性名称过长，无法生成群表格");
          if (needsHeader) { current += header; needsHeader = false; }
          current += row; continuation = true;
        }
      }
    }
    current += "\n";
  }
  flush();
  return packets.map((content, index) => ({ type: "markdown_v2", content: packets.length > 1 ? `${content}\n\n> 第${index + 1}/${packets.length}部分` : content }));
}

export function buildStandardPublication(standard, version, category, options = {}) {
  const lines = [options.directPublish ? "【产品标准已发布】" : "【产品标准审核通过 · 已发布】",
    ...publicationMetadata(standard, version, options).map(([label, value]) => `${label}：${value}`), "", "【完整标准参数】"];
  for (const section of publicationSections(standard, version, category)) {
    for (const [label, value] of section.rows) lines.push(`${label}：${value ?? "—"}`);
  }
  return lines.join("\n");
}

export function splitStandardPublication(content, limit = 1900) {
  const parts = [];
  let part = "", bytes = 0;
  // Keep a line (in particular a material number) together when it fits in one message.
  for (const line of String(content).split(/(?<=\n)/)) {
    const chunks = Buffer.byteLength(line, "utf8") <= limit ? [line] : line;
    for (const chunk of chunks) {
      const width = Buffer.byteLength(chunk, "utf8");
      if (bytes + width > limit) {
        parts.push(part);
        part = "";
        bytes = 0;
      }
      part += chunk;
      bytes += width;
    }
  }
  if (part) parts.push(part);
  return parts;
}
