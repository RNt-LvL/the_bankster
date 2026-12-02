import test from "node:test";
import assert from "node:assert/strict";
import { buildCsv } from "../lib/csv.ts";

test("builds UTF-8 CSV with quoted commas, quotes and line breaks", () => {
  assert.equal(buildCsv([["Name", "Email"], ["Acme, Inc.", 'ops+"team"@example.com']]),
    '\uFEFFName,Email\r\n"Acme, Inc.","ops+""team""@example.com"');
});

test("neutralizes spreadsheet formula prefixes in exported values", () => {
  assert.equal(buildCsv([["=1+1", "+SUM(A1:A2)", "-10", "@cmd"]]),
    "\uFEFF'=1+1,'+SUM(A1:A2),'-10,'@cmd");
});

test("preserves ordinary values and empty cells", () => {
  assert.equal(buildCsv([["Customer", "Amount"], ["Acme", 100], ["", 0]]),
    "\uFEFFCustomer,Amount\r\nAcme,100\r\n,0");
});

test("neutralizes formula prefixes preceded by a BOM or whitespace", () => {
  assert.equal(buildCsv([["\uFEFF=1+1", " \uFEFF+SUM(A1:A2)"]]),
    "\uFEFF'=1+1,' \uFEFF+SUM(A1:A2)");
});
