export type InvoiceLifecycleStatus = "draft" | "void";

/** A draft is overdue only after its due date has passed in the user's local calendar. */
export function isOverdueInvoice(
  dueDate: string | null | undefined,
  status: InvoiceLifecycleStatus | "Draft" | "Void",
  now: Date = new Date()
): boolean {
  if (!dueDate || (status !== "draft" && status !== "Draft")) return false;
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dueDate)) return false;
  const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  return dueDate < today;
}
