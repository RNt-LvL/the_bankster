export const ORG_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isPlainRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasOnlyKeys(value, allowedKeys) {
  return isPlainRecord(value) && Object.keys(value).every((key) => allowedKeys.includes(key));
}

export function normalizeCustomerInput(value) {
  if (!hasOnlyKeys(value, ["name", "email"]) || typeof value.name !== "string" || typeof value.email !== "string") return null;
  const name = value.name.trim();
  const email = value.email.trim().toLowerCase();
  if (name.length < 1 || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  if (email.length < 3 || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { name, email };
}

export function normalizeInvoiceInput(value) {
  if (!hasOnlyKeys(value, ["customerId", "amount", "currency", "description", "dueDate"])) return null;
  if (typeof value.customerId !== "string" || !ORG_ID_PATTERN.test(value.customerId)) return null;
  if (typeof value.amount !== "string" || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,9})?$/.test(value.amount)) return null;
  const [whole, fraction = ""] = value.amount.split(".");
  const nano = BigInt(whole) * 1000000000n + BigInt((fraction + "000000000").slice(0, 9));
  if (nano <= 0n || nano > 1000000000000n * 1000000000n) return null;
  if (value.currency !== "USDT" && value.currency !== "TON") return null;
  if (value.description !== undefined && value.description !== null && typeof value.description !== "string") return null;
  const description = typeof value.description === "string" ? value.description.trim() : null;
  if (description !== null && (description.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(description))) return null;
  if (value.dueDate !== undefined && value.dueDate !== null && typeof value.dueDate !== "string") return null;
  const dueDate = typeof value.dueDate === "string" ? value.dueDate : null;
  if (dueDate !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
    const year = Number(dueDate.slice(0, 4)), month = Number(dueDate.slice(5, 7)), day = Number(dueDate.slice(8, 10));
    if (year < 1) return null;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return null;
  }
  return { customerId: value.customerId, amount: value.amount, currency: value.currency, description, dueDate };
}
