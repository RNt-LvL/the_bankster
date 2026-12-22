import test from "node:test";
import assert from "node:assert/strict";
import {
  ORG_ID_PATTERN,
  hasOnlyKeys,
  normalizeCustomerInput,
  normalizeInvoiceInput
} from "../neon-functions/bankster-api/b2b-validation.mjs";

test("organization selectors accept only bounded safe identifiers", () => {
  assert.equal(ORG_ID_PATTERN.test("org_123-A"), true);
  assert.equal(ORG_ID_PATTERN.test("../other-tenant"), false);
  assert.equal(ORG_ID_PATTERN.test(""), false);
  assert.equal(ORG_ID_PATTERN.test("x".repeat(129)), false);
});

test("customer input is normalized and unknown fields are rejected", () => {
  assert.deepEqual(normalizeCustomerInput({ name: "  Example Ltd ", email: "  BILLING@EXAMPLE.COM " }), {
    name: "Example Ltd",
    email: "billing@example.com"
  });
  assert.equal(normalizeCustomerInput({ name: " ", email: "a@b.com" }), null);
  assert.equal(normalizeCustomerInput({ name: "Valid", email: "not-an-email" }), null);
  assert.equal(normalizeCustomerInput({ name: "Valid", email: "a@b.com", role: "owner" }), null);
  assert.equal(normalizeCustomerInput({ name: "bad\u0000name", email: "a@b.com" }), null);
});

test("invoice input enforces positive decimal amounts, supported currencies and dates", () => {
  assert.deepEqual(normalizeInvoiceInput({
    customerId: "cust_123",
    amount: "12.340000001",
    currency: "USDT",
    description: "Consulting",
    dueDate: "2028-02-29"
  }), {
    customerId: "cust_123",
    amount: "12.340000001",
    currency: "USDT",
    description: "Consulting",
    dueDate: "2028-02-29"
  });
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "0", currency: "TON" }), null);
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "-1", currency: "TON" }), null);
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "1.1234567890", currency: "TON" }), null);
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "1", currency: "BTC" }), null);
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "1", currency: "TON", dueDate: "2027-02-29" }), null);
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "1", currency: "TON", dueDate: "0000-01-01" }), null);
  assert.equal(normalizeInvoiceInput({ customerId: "c1", amount: "1", currency: "TON", extra: true }), null);
});

test("key validation rejects arrays and non-object payloads", () => {
  assert.equal(hasOnlyKeys({ name: "a" }, ["name", "email"]), true);
  assert.equal(hasOnlyKeys({ name: "a", extra: true }, ["name", "email"]), false);
  assert.equal(hasOnlyKeys([], ["name"]), false);
  assert.equal(hasOnlyKeys(null, ["name"]), false);
});
