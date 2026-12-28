import { useEffect, useRef, useState } from "react";
import { getTelegramServerlessClient } from "../lib/telegram-serverless.ts";

import { mergeReceiptPage, type Match, type Page } from "../lib/receipt-pages.ts";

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
      const merged = mergeReceiptPage(data, matches, beforeLt);
      if (!merged) throw new Error("Invalid activity page");
      if (request.signal.aborted) return;
      setNextCursor(data.nextCursor);
      setMatches(merged);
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
    {!busy && !error && matches.length > 1 && <p role="status">{ru ? "Несколько совпадений. Проверьте вручную." : "Multiple matches. Review manually."}</p>}
    {!busy && !error && matches.length === 1 && <p role="status">{ru ? "Найден входящий перевод. Сверьте в кошельке: " : "Incoming transfer found. Review in wallet: "}
      {new Date(matches[0].timestamp * 1000).toLocaleString(language)} · <bdi>{matches[0].eventId}</bdi></p>}
    {!busy && !error && scanned !== undefined && matches.length === 0 && <p role="status">{ru ? `На этой странице событий (${scanned}) совпадений нет. Проверьте историю кошелька.` : `No match in recent events (${scanned} on this page). Check wallet history.`}</p>}
  </>;
}
