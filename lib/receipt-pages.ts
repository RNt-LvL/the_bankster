export type Match = { eventId: string; timestamp: number };
export type Page = { matches: Match[]; scanned: number; nextCursor?: string };
const cursor = (value: unknown) => typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));

// The result is evidence for manual review only, never a credit instruction.
export function mergeReceiptPage(data: Page | null, previous: Match[], beforeLt?: string): Match[] | null {
  if (!data || !Number.isSafeInteger(data.scanned) || data.scanned < 0 || data.scanned > 20 ||
    !Array.isArray(data.matches) || (data.scanned === 0 && data.matches.length > 0) ||
    (data.nextCursor !== undefined && (data.scanned !== 20 || !cursor(data.nextCursor) ||
      (beforeLt !== undefined && BigInt(data.nextCursor) >= BigInt(beforeLt))))) return null;
  const groups = new Map<string, Match[]>();
  for (const m of data.matches) {
    if (!m || typeof m.eventId !== "string" || !/^[a-f0-9]{64}$/i.test(m.eventId) ||
      !Number.isSafeInteger(m.timestamp) || m.timestamp <= 0 || !Number.isFinite(new Date(m.timestamp * 1000).getTime())) return null;
    const id = m.eventId.toLowerCase();
    const group = groups.get(id) ?? [];
    if (group.length && group[0].timestamp !== m.timestamp) return null;
    group.push(m);
    groups.set(id, group);
  }
  if (groups.size > data.scanned) return null;
  const merged = beforeLt ? [...previous] : [];
  for (const [id, group] of groups) {
    const old = merged.filter(m => m.eventId.toLowerCase() === id);
    if (old.length) {
      if (old[0].timestamp !== group[0].timestamp || old.length !== Math.min(group.length,2)) return null;
    } else {
      merged.push(...group.slice(0,2));
    }
  }
  return merged.slice(0,2);
}
