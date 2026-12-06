import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { TextEncoder } from "node:util";
import { deflateRawSync } from "node:zlib";
import ts from "typescript";

const source = await readFile(new URL("../src/components/profit/spreadsheetToCsv.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
const mod = {};
new Function("exports", outputText)(mod);
const { fileToCsv, rowsToCsv, excelDate, isDateFormat, csvName, SpreadsheetError } = mod;

/** A zip of `files` (path → text), deflated unless `stored`, as Excel and LibreOffice write them. */
function zip(files, { stored = false } = {}) {
  const enc = new TextEncoder();
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = enc.encode(path);
    const raw = enc.encode(text);
    const data = stored ? raw : new Uint8Array(deflateRawSync(raw));
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, stored ? 0 : 8, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const entry = new Uint8Array(46 + name.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, stored ? 0 : 8, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    entry.set(name, 46);
    locals.push(local);
    central.push(entry);
    offset += local.length;
  }
  const centralSize = central.reduce((n, e) => n + e.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const part of [...locals, ...central, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

const XLSX_WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<workbookPr/><sheets><sheet name="Hidden" sheetId="3" state="hidden" r:id="rId3"/><sheet name="Empty" sheetId="2" r:id="rId2"/><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const XLSX_RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`;
// Style 1 is a built-in date (14), style 2 a custom "dd/mm/yyyy", style 3 money with "#,##0.00".
const XLSX_STYLES = `<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/></numFmts>
<cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`;
const XLSX_STRINGS = `<sst count="5" uniqueCount="5"><si><t>Day</t></si><si><t>Campaign name</t></si><si><t xml:space="preserve">Amount spent (AUD)</t></si>
<si><r><rPr><b/></rPr><t>Summer, </t></r><r><t>"sale"</t></r><rPh><t>ignored</t></rPh></si><si/></sst>`;
const XLSX_SHEET = `<worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2" s="1"><v>45658</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="3"><v>1234.5</v></c></row>
<row r="4"><c r="A4" s="2"><v>45659</v></c><c r="B4" t="inlineStr"><is><t>Brand &amp; more</t></is></c><c r="C4"><v>0.30000000000000004</v></c><c r="E4" t="s"><v>4</v></c></row>
<row r="5"><c r="A5" t="str"><f>A4+1</f><v>2025-01-03</v></c><c r="C5" t="b"><v>1</v></c></row>
</sheetData></worksheet>`;

function xlsx(extra = {}, options) {
  return zip(
    {
      "[Content_Types].xml": "<Types/>",
      "xl/workbook.xml": XLSX_WORKBOOK,
      "xl/_rels/workbook.xml.rels": XLSX_RELS,
      "xl/styles.xml": XLSX_STYLES,
      "xl/sharedStrings.xml": XLSX_STRINGS,
      "xl/worksheets/sheet1.xml": XLSX_SHEET,
      "xl/worksheets/sheet2.xml": "<worksheet><sheetData/></worksheet>",
      "xl/worksheets/sheet3.xml": `<worksheet><sheetData><row r="1"><c r="A1"><v>99</v></c></row></sheetData></worksheet>`,
      ...extra,
    },
    options,
  );
}

const EXPECTED = ["Day,Campaign name,Amount spent (AUD)", '2025-01-01,"Summer, ""sale""",1234.5', "", "2025-01-02,Brand & more,0.3", "2025-01-03,,TRUE", ""].join("\r\n");

test("an Excel workbook becomes the CSV of its first visible sheet with anything in it", async () => {
  const out = await fileToCsv("Meta report.xlsx", xlsx());
  assert.equal(out.name, "Meta report.csv");
  assert.equal(out.converted, true);
  assert.equal(out.content, EXPECTED);
});

test("a workbook stored without compression reads the same", async () => {
  assert.equal((await fileToCsv("r.xlsm", xlsx({}, { stored: true }))).content, EXPECTED);
});

test("the file is recognised by what it holds, not its name", async () => {
  const out = await fileToCsv("download", xlsx());
  assert.equal(out.name, "download.csv");
  assert.equal(out.content, EXPECTED);
});

test("a 1904 workbook counts its days from 1904", async () => {
  const workbook = XLSX_WORKBOOK.replace("<workbookPr/>", '<workbookPr date1904="1"/>');
  const out = await fileToCsv("mac.xlsx", xlsx({ "xl/workbook.xml": workbook }));
  assert.match(out.content, /^Day,.*\r\n2029-01-02,/);
});

test("an OpenDocument spreadsheet converts too, repeated cells and rows included", async () => {
  const content = `<office:document-content><office:body><office:spreadsheet>
<table:table table:name="Sheet1"><table:table-column table:number-columns-repeated="3"/>
<table:table-row><table:table-cell office:value-type="string"><text:p>Day</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Campaign</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Cost</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1020"/></table:table-row>
<table:table-row table:number-rows-repeated="2"><table:table-cell office:value-type="date" office:date-value="2025-01-31"><text:p>31/01/25</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>A<text:s text:c="2"/>&lt;b&gt;</text:p></table:table-cell><table:table-cell office:value-type="currency" office:value="12.5"><text:p>$12.50</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>
</table:table></office:spreadsheet></office:body></office:document-content>`;
  const out = await fileToCsv("report.ods", zip({ mimetype: "application/vnd.oasis.opendocument.spreadsheet", "content.xml": content }));
  assert.equal(out.content, ["Day,Campaign,Cost", "2025-01-31,A  <b>,12.5", "2025-01-31,A  <b>,12.5", ""].join("\r\n"));
});

test("a CSV is read as it is, and keeps its name", async () => {
  const out = await fileToCsv("r.csv", new TextEncoder().encode("Day,Cost\n2025-01-01,3\n"));
  assert.deepEqual(out, { name: "r.csv", content: "Day,Cost\n2025-01-01,3\n", converted: false });
  assert.equal((await fileToCsv("report", new TextEncoder().encode("a,b\n"))).name, "report.csv");
});

test("files that aren't spreadsheets or text say so, in words that don't ask for a conversion by hand", async () => {
  const xls = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
  await assert.rejects(fileToCsv("old.xls", xls), (e) => e instanceof SpreadsheetError && /Excel 97-2003/.test(e.message));
  await assert.rejects(fileToCsv("x.pdf", new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 1, 2])), SpreadsheetError);
  await assert.rejects(fileToCsv("x.zip", zip({ "readme.txt": "hi" })), SpreadsheetError);
  await assert.rejects(fileToCsv("x.xlsx", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0])), SpreadsheetError);
  const empty = xlsx({ "xl/worksheets/sheet1.xml": "<worksheet><sheetData/></worksheet>" });
  await assert.rejects(fileToCsv("e.xlsx", empty), /The spreadsheet is empty/);
});

test("the helpers", () => {
  assert.equal(excelDate(45658), "2025-01-01");
  assert.equal(excelDate(45658.5), "2025-01-01 12:00:00");
  assert.equal(excelDate(1), "1899-12-31");
  assert.equal(isDateFormat(14), true);
  assert.equal(isDateFormat(164, "yyyy-mm-dd"), true);
  assert.equal(isDateFormat(165, '"$"#,##0.00'), false);
  assert.equal(isDateFormat(166, "[Red]0.00"), false);
  assert.equal(isDateFormat(167, "[h]:mm"), true);
  assert.equal(isDateFormat(0, "General"), false);
  assert.equal(rowsToCsv([["a", " b"], ["", ""], []]), 'a," b"\r\n');
  assert.equal(csvName("a.b.xlsx"), "a.b.csv");
  assert.equal(csvName(".xlsx"), "report.csv");
});
