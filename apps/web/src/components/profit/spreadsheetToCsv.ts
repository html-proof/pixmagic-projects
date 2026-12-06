/**
 * Turns the file someone picks for "Import advertising costs" into the CSV text the import reads.
 * A CSV, TSV or text file is read as it is; an Excel workbook (.xlsx, .xlsm) or an OpenDocument
 * spreadsheet (.ods) is converted here in the browser, its first sheet with anything in it, so
 * nobody has to save the report as CSV by hand. Days come out as YYYY-MM-DD and amounts as plain
 * numbers, whatever the sheet's formatting.
 *
 * Without imports, on the browser's own unzip (DecompressionStream), so it adds nothing to the
 * bundle's dependencies and its test (apps/web/test/spreadsheetToCsv.test.mjs) runs it as it is.
 */

export class SpreadsheetError extends Error {}

/** The largest file read at all: a workbook is compressed, so its CSV is checked again afterwards. */
export const MAX_SPREADSHEET_BYTES = 25 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;
const MAX_ROWS = 200_000;
const MAX_COLUMNS = 1_000;

const TEXT_NAME = /\.(csv|tsv|txt)$/i;
const OTHER_FORMAT = "This file couldn't be read. Choose the report as a CSV or Excel file (.csv, .xlsx).";

/** The file as CSV text, with the name the import is told (".csv" when it was converted). */
export async function fileToCsv(name: string, bytes: Uint8Array): Promise<{ name: string; content: string; converted: boolean }> {
  if (bytes.length > MAX_SPREADSHEET_BYTES) throw new SpreadsheetError("The file is larger than 25 MB. Export fewer days or fewer columns.");
  if (isZip(bytes)) return { name: csvName(name), content: rowsToCsv(await readWorkbook(bytes)), converted: true };
  // Excel 97-2003 (.xls) and other compound files: older than anything Meta or Google Ads export.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new SpreadsheetError("This is an Excel 97-2003 file (.xls), which can't be read here. Download the report again as .xlsx or CSV.");
  }
  const content = new TextDecoder("utf-8").decode(bytes);
  if (hasControlCharacters(content.slice(0, 64 * 1024))) throw new SpreadsheetError(OTHER_FORMAT);
  return { name: TEXT_NAME.test(name) ? name : csvName(name), content, converted: false };
}

export function csvName(name: string) {
  const base = name.replace(/\.[^./\\]*$/, "") || "report";
  return `${base}.csv`;
}

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

function hasControlCharacters(s: string) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) return true;
  }
  return false;
}

/** Rows as CSV: a field with a comma, a quote, a line break or edge spaces is quoted. Trailing empty cells and rows go. */
export function rowsToCsv(rows: string[][]): string {
  const out: string[] = [];
  for (const row of rows) {
    let end = row.length;
    while (end > 0 && !row[end - 1]) end--;
    out.push(row.slice(0, end).map((v = "") => (/[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(","));
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join("\r\n") + (out.length ? "\r\n" : "");
}

// ---------------------------------------------------------------- zip

type Zip = { has(path: string): boolean; text(path: string): Promise<string | null> };

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function openZip(b: Uint8Array): Zip {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SpreadsheetError(OTHER_FORMAT);
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries = new Map<string, { method: number; size: number; unzipped: number; offset: number }>();
  const names = new TextDecoder("utf-8");
  for (let i = 0; i < count; i++) {
    if (p + 46 > b.length || view.getUint32(p, true) !== 0x02014b50) throw new SpreadsheetError(OTHER_FORMAT);
    const nameLength = view.getUint16(p + 28, true);
    const name = names.decode(b.subarray(p + 46, p + 46 + nameLength)).replace(/\\/g, "/");
    entries.set(name.toLowerCase(), { method: view.getUint16(p + 10, true), size: view.getUint32(p + 20, true), unzipped: view.getUint32(p + 24, true), offset: view.getUint32(p + 42, true) });
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return {
    has: (path) => entries.has(path.toLowerCase()),
    async text(path) {
      const e = entries.get(path.toLowerCase());
      if (!e) return null;
      if (e.unzipped > MAX_UNZIPPED_BYTES) throw new SpreadsheetError("The spreadsheet is too large. Export fewer days or fewer columns.");
      if (view.getUint32(e.offset, true) !== 0x04034b50) throw new SpreadsheetError(OTHER_FORMAT);
      const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
      const data = b.subarray(start, start + e.size);
      const raw = e.method === 0 ? data : e.method === 8 ? await inflateRaw(data) : null;
      if (!raw) throw new SpreadsheetError(OTHER_FORMAT);
      return new TextDecoder("utf-8").decode(raw);
    },
  };
}

// ---------------------------------------------------------------- xml

function unescapeXml(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
      const k = e.toLowerCase();
      if (k === "amp") return "&";
      if (k === "lt") return "<";
      if (k === "gt") return ">";
      if (k === "quot") return '"';
      if (k === "apos") return "'";
      const code = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

/** Excel's own escape for characters XML can't hold: _x000D_ is a carriage return. */
const unescapeOoxml = (s: string) => s.replace(/_x([0-9a-f]{4})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name.replace(/[.:]/g, "\\$&")}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescapeXml(m[2] ?? m[3] ?? "") : null;
}

/** The text of every <t> in `xml` (an Excel string), without phonetic runs. */
function ooxmlText(xml: string): string {
  const plain = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of plain.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += m[1] ?? "";
  return unescapeOoxml(unescapeXml(out));
}

// ---------------------------------------------------------------- dates and numbers

const pad = (n: number) => String(n).padStart(2, "0");

/** An Excel day number (days since 1899-12-30, or since 1904-01-01) as YYYY-MM-DD, with the time when it has one. */
export function excelDate(serial: number, date1904 = false): string {
  const ms = Math.round((serial + (date1904 ? 1462 : 0)) * 86_400_000) + Date.UTC(1899, 11, 30);
  const d = new Date(ms);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const secs = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
  return secs ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : day;
}

/** Whether a number format shows a date or a time: Excel's built-in ones, or a pattern with d, m, y, h or s outside quotes. */
export function isDateFormat(id: number, code: string | undefined): boolean {
  if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58)) return true;
  if (!code) return false;
  const bare = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "")
    .split(";")[0]!;
  return /[dmyhs]/i.test(bare) && !/^general$/i.test(bare.trim());
}

/** A number as it would be typed: no thousands separators, no float noise (0.1 + 0.2). */
function plainNumber(v: string): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return String(Number.isInteger(n) ? n : Number(n.toPrecision(15)));
}

// ---------------------------------------------------------------- workbooks

async function readWorkbook(bytes: Uint8Array): Promise<string[][]> {
  const zip = openZip(bytes);
  if (zip.has("xl/workbook.xml")) return readXlsx(zip);
  if (zip.has("content.xml")) return readOds(zip);
  throw new SpreadsheetError(OTHER_FORMAT);
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** "AB" → 27 (0-based column of a cell reference like AB12). */
function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

async function readXlsx(zip: Zip): Promise<string[][]> {
  const workbook = (await zip.text("xl/workbook.xml"))!;
  const rels = (await zip.text("xl/_rels/workbook.xml.rels")) ?? "";
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id && target) targets.set(id, resolvePath("xl/workbook.xml", target));
  }
  const date1904 = /<workbookPr\b[^>]*\sdate1904\s*=\s*["'](1|true)["']/i.test(workbook);
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)]
    .filter((m) => attr(m[0], "state") !== "hidden" && attr(m[0], "state") !== "veryHidden")
    .map((m) => targets.get(attr(m[0], "r:id") ?? "") ?? null)
    .filter((p): p is string => !!p);

  const shared: string[] = [];
  const sst = await zip.text("xl/sharedStrings.xml");
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(m[1] ? ooxmlText(m[1]) : "");

  const dateStyles = new Set<number>();
  const styles = await zip.text("xl/styles.xml");
  if (styles) {
    const codes = new Map<number, string>();
    for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) codes.set(Number(attr(m[0], "numFmtId")), attr(m[0], "formatCode") ?? "");
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
    let i = 0;
    for (const m of xfs.matchAll(/<xf\b[^>]*>/g)) {
      const id = Number(attr(m[0], "numFmtId") ?? 0);
      if (isDateFormat(id, codes.get(id))) dateStyles.add(i);
      i++;
    }
  }

  for (const path of sheets) {
    const xml = await zip.text(path);
    if (!xml) continue;
    const rows = readXlsxSheet(xml, shared, dateStyles, date1904);
    if (rows.some((r) => r.some(Boolean))) return rows;
  }
  throw new SpreadsheetError("The spreadsheet is empty.");
}

function readXlsxSheet(xml: string, shared: string[], dateStyles: Set<number>, date1904: boolean): string[][] {
  const rows: string[][] = [];
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  let next = 0;
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(`<row${rm[1]}>`, "r"));
    const at = Number.isInteger(r) && r > 0 ? r - 1 : next;
    next = at + 1;
    if (at >= MAX_ROWS) throw new SpreadsheetError(`The spreadsheet has more than ${MAX_ROWS.toLocaleString("en")} rows. Split it into smaller date ranges.`);
    const row: string[] = [];
    let col = 0;
    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c${cm[1]}>`;
      const ref = attr(tag, "r");
      const c = ref ? columnIndex(ref) : col;
      col = c + 1;
      if (c < 0 || c >= MAX_COLUMNS) continue;
      const body = cm[2] ?? "";
      const type = attr(tag, "t") ?? "n";
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: string;
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = ooxmlText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (v === undefined) value = "";
      else if (type === "str" || type === "e" || type === "d") value = unescapeOoxml(unescapeXml(v));
      else if (type === "b") value = v.trim() === "1" ? "TRUE" : "FALSE";
      else {
        const n = Number(unescapeXml(v));
        value = dateStyles.has(Number(attr(tag, "s") ?? 0)) && Number.isFinite(n) ? excelDate(n, date1904) : plainNumber(unescapeXml(v));
      }
      row[c] = value;
    }
    rows[at] = Array.from(row, (v) => v ?? "");
  }
  return Array.from(rows, (r) => r ?? []);
}

async function readOds(zip: Zip): Promise<string[][]> {
  const xml = (await zip.text("content.xml"))!;
  for (const tm of xml.matchAll(/<table:table(?=[\s>])[^>]*>([\s\S]*?)<\/table:table>/g)) {
    const rows = readOdsTable(tm[1]!);
    if (rows.some((r) => r.some(Boolean))) return rows;
  }
  throw new SpreadsheetError("The spreadsheet is empty.");
}

function odsCellText(body: string): string {
  const paragraphs = [...body.matchAll(/<text:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/text:p>)/g)].map((m) =>
    unescapeXml(
      (m[1] ?? "")
        .replace(/<text:s\b[^>]*?\/>/g, (t) => " ".repeat(Number(attr(t, "text:c") ?? 1) || 1))
        .replace(/<text:tab\b[^>]*?\/>/g, "\t")
        .replace(/<text:line-break\b[^>]*?\/>/g, "\n")
        .replace(/<[^>]+>/g, ""),
    ),
  );
  return paragraphs.join("\n");
}

function readOdsTable(xml: string): string[][] {
  const rows: string[][] = [];
  let pendingEmpty = 0;
  for (const rm of xml.matchAll(/<table:table-row(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)) {
    const repeat = Math.max(1, Number(attr(`<x${rm[1]}>`, "table:number-rows-repeated") ?? 1) || 1);
    const row: string[] = [];
    let pendingCells = 0;
    for (const cm of (rm[2] ?? "").matchAll(/<table:(?:covered-)?table-cell(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g)) {
      const tag = `<x${cm[1]}>`;
      const span = Math.max(1, Number(attr(tag, "table:number-columns-repeated") ?? 1) || 1);
      const type = attr(tag, "office:value-type");
      let value: string;
      if (type === "date") value = (attr(tag, "office:date-value") ?? "").replace("T", " ").replace(/ 00:00:00(\.0+)?$/, "");
      else if (type === "float" || type === "currency" || type === "percentage") value = plainNumber(attr(tag, "office:value") ?? "");
      else if (type === "boolean") value = attr(tag, "office:boolean-value") === "true" ? "TRUE" : "FALSE";
      else value = odsCellText(cm[2] ?? "");
      if (!value) {
        pendingCells += span;
        continue;
      }
      if (row.length + pendingCells + span > MAX_COLUMNS) break;
      for (let i = 0; i < pendingCells; i++) row.push("");
      pendingCells = 0;
      for (let i = 0; i < span; i++) row.push(value);
    }
    if (!row.length) {
      pendingEmpty += repeat;
      continue;
    }
    if (rows.length + pendingEmpty + repeat > MAX_ROWS) throw new SpreadsheetError(`The spreadsheet has more than ${MAX_ROWS.toLocaleString("en")} rows. Split it into smaller date ranges.`);
    for (let i = 0; i < pendingEmpty; i++) rows.push([]);
    pendingEmpty = 0;
    for (let i = 0; i < repeat; i++) rows.push([...row]);
  }
  return rows;
}
