import test from "node:test";
import assert from "node:assert/strict";
import { isOverdueInvoice } from "../lib/invoice-status.ts";

const today = new Date(2026, 11, 8, 12, 0, 0);

test("marks a draft overdue only after its due date has passed", () => {
  assert.equal(isOverdueInvoice("2026-12-07", "draft", today), true);
  assert.equal(isOverdueInvoice("2026-12-08", "draft", today), false);
  assert.equal(isOverdueInvoice("2026-12-09", "draft", today), false);
});

test("never marks void, missing-date, or malformed-date invoices overdue", () => {
  assert.equal(isOverdueInvoice("2026-12-01", "void", today), false);
  assert.equal(isOverdueInvoice(null, "draft", today), false);
  assert.equal(isOverdueInvoice("2026-2-01", "draft", today), false);
  assert.equal(isOverdueInvoice("not-a-date", "draft", today), false);
});
