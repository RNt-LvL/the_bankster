import { useEffect, useRef, useState } from "react";
import { getTelegramServerlessClient } from "../lib/telegram-serverless.ts";

type Match = { eventId: string; timestamp: number };
type Page = { matches: Match[]; scanned: number; nextCursor?: string };
const cursor = (value: unknown) => typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
function isPage(data: Page | null, previous?: string): data is Page {
  return !!data && Number.isSafeInteger(data.scanned) && data.scanned >= 0 && data.scanned <= 20 &&
    Array.isArray(data.matches) && data.matches.every(m => m && typeof m.eventId === "string" && /^[a-f0-9]{64}$/i.test(m.eventId) &&
      Number.isSafeInteger(m.timestamp) && m.timestamp > 0 && Number.isFinite(new Date(m.timestamp * 1000).getTime())) &&
    (data.nextCursor === undefined || (cursor(data.nextCursor) && (previous === undefined || BigInt(data.nextCursor) < BigInt(previous))));
}

// Read-only provider evidence. Mount with a key tied to the exact request, so
// changing recipient, asset, amount, or reference cancels the previous check.
export default function ReceiptLookup({ address, currency, amount, reference, language }: {
  address: string; currency: "TON" | "USDT"; amount: string; reference: string; language: string;
}) {
  const ru = language === "ru";
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [nextCursor, setNextCursor] = useState<string>();
  const [matches, setMatches] = useState<Match[]>([]);
  const [scanned, setScanned] = useState<number>();
  const [error, setError] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  async function checkReceipt(beforeLt?: string) {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError(false);
    try {
      const client = getTelegramServerlessClient();
      if (!client) throw new Error("Telegram unavailable");
      const data = await client.call<Page>("checkInvoiceTransfer", {
        address, currency, amount, reference, ...(beforeLt ? {beforeLt} : {})
      }, { timeoutMs: 15000, signal: request.signal });
      if (!isPage(data, beforeLt)) throw new Error("Invalid activity page");
      if (request.signal.aborted) return;
      setNextCursor(data.nextCursor);
      setMatches(previous => {
        if (!beforeLt) return data.matches.slice(0, 2);
        // A provider can repeat a boundary event on the next page. Suppress
        // only earlier pages' IDs; two actions in one event remain ambiguous.
        const seen = new Set(previous.map(m => m.eventId.toLowerCase()));
        return [...previous, ...data.matches.filter(m => !seen.has(m.eventId.toLowerCase()))].slice(0, 2);
      });
      setScanned(data.scanned);
    } catch { if (!request.signal.aborted) setError(true); }
    finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return <>
    <button type="button" className="export-button" disabled={busy} onClick={() => checkReceipt()}>{busy ? "…" : ru ? "Проверить поступление" : "Check transfer"}</button>
    {nextCursor && <button type="button" className="export-button" disabled={busy} onClick={() => checkReceipt(nextCursor)}>{ru ? "Проверить более ранние события" : "Check earlier events"}</button>}
    {error && <p role="status">{ru ? "Проверка недоступна. Повторите через 15 секунд." : "Check unavailable. Retry in 15 seconds."}</p>}
    {!error && matches.length > 1 && <p role="status">{ru ? "Несколько совпадений. Проверьте вручную." : "Multiple matches. Review manually."}</p>}
    {!error && matches.length === 1 && <p role="status">{ru ? "Найден входящий перевод. Сверьте в кошельке: " : "Incoming transfer found. Review in wallet: "}
      {new Date(matches[0].timestamp * 1000).toLocaleString(language)} · <bdi>{matches[0].eventId}</bdi></p>}
    {!busy && !error && scanned !== undefined && matches.length === 0 && <p role="status">{ru ? `На этой странице событий (${scanned}) совпадений нет. Проверьте историю кошелька.` : `No match in recent events (${scanned} on this page). Check wallet history.`}</p>}
  </>;
}
