import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { createXlsxBuffer } from "../server/xlsx";

test("Excel reports contain a valid workbook with all requested sheets", () => {
  const workbook = createXlsxBuffer([
    { name: "Shifts", rows: [{ Employee: "EMP-001", Minutes: 480 }] },
    { name: "Breaks", rows: [{ Type: "Smoke Break", Minutes: 8 }] },
  ]);

  assert.equal(workbook.subarray(0, 2).toString(), "PK");
  const files = unzipSync(new Uint8Array(workbook));
  assert.ok(files["[Content_Types].xml"]);
  assert.ok(files["xl/workbook.xml"]);
  assert.ok(files["xl/worksheets/sheet1.xml"]);
  assert.ok(files["xl/worksheets/sheet2.xml"]);

  const workbookXml = strFromU8(files["xl/workbook.xml"]);
  assert.match(workbookXml, /name="Shifts"/);
  assert.match(workbookXml, /name="Breaks"/);

  const firstSheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.match(firstSheet, /EMP-001/);
  assert.match(firstSheet, /480/);
});
