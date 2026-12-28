import { useEffect, useState } from "react";
import { getTelegramServerlessClient } from "../lib/telegram-serverless.ts";
import { invoiceRequest, paymentReference, type InvoiceRequestInput } from "../lib/invoice-request.ts";

const messages = {
  ru: ["Запросить перевод", "Подключите кошелёк получателя в разделе личных счетов (основная сеть TON).", "Сумма недоступна для перевода. У USDT не более 6 знаков после запятой.", "Подтверждаю, что это кошелёк организации", "Копировать ссылку", "Скопировано", "Скопируйте ссылку вручную", "Проверьте поступление в кошельке. Отправленная ссылка продолжит действовать даже после отмены черновика."],
  en: ["Request a transfer", "Connect the receiving wallet in personal accounts (TON mainnet).", "Unsupported transfer amount. USDT supports up to 6 decimals.", "I confirm this wallet belongs to the organization", "Copy link", "Copied", "Copy manually", "Verify receipt in the wallet. A shared link stays usable even after the draft is voided."],
  zh: ["请求转账", "请在个人账户连接收款钱包（TON 主网）。", "金额无效。USDT 最多 6 位小数。", "我确认该钱包属于此组织", "复制链接", "已复制", "请手动复制", "请在钱包核实到账。草稿作废后链接仍可使用。"],
  hi: ["भुगतान का अनुरोध", "व्यक्तिगत खाते में TON मेननेट वॉलेट जोड़ें।", "अमान्य राशि। USDT में अधिकतम 6 दशमलव हैं।", "यह संगठन का वॉलेट है", "लिंक कॉपी करें", "कॉपी हुआ", "खुद कॉपी करें", "वॉलेट में पुष्टि करें। ड्राफ्ट रद्द होने पर भी लिंक चलेगा।"],
  es: ["Solicitar transferencia", "Conecta la cartera de destino en cuentas personales (red principal TON).", "Importe no válido. USDT admite 6 decimales.", "Confirmo que esta cartera es de la organización", "Copiar enlace", "Copiado", "Copia manualmente", "Verifica el ingreso en la cartera. Anular el borrador no invalida el enlace."],
  ar: ["طلب تحويل", "اربط محفظة الاستلام في الحسابات الشخصية على شبكة TON الرئيسية.", "مبلغ غير صالح. يدعم USDT ست منازل عشرية.", "أؤكد أن المحفظة تخص المؤسسة", "نسخ الرابط", "تم النسخ", "انسخ يدويًا", "تحقق من وصول المبلغ في المحفظة. يبقى الرابط صالحًا بعد إلغاء المسودة."],
  tt: ["Күчерү сорарга", "Шәхси хисапта TON төп челтәре капчыгын тоташтырыгыз.", "Сумма яраксыз. USDT өчен 6 урынга кадәр.", "Бу оешма капчыгы булуын раслыйм", "Сылтаманы күчерү", "Күчерелде", "Кулдан күчерегез", "Акча керүен капчыкта тикшерегез. Караламаны бетерү сылтаманы гамәлдән чыгармый."]
};

export default function InvoiceRequest({ workspace, invoice, address, chain, role, language }: {
  workspace: string; invoice: InvoiceRequestInput & { id: string }; address: string; chain?: string; role?: string; language: keyof typeof messages;
}) {
  const [approved, setApproved] = useState(false);
  const [message, setMessage] = useState("");
  const [reference, setReference] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const ru = language === "ru";
  useEffect(() => {
    let live = true;
    if (address && role === "owner" && invoice.status === "Draft") {
      paymentReference(workspace, invoice.id, address).then(ref => { if (live) setReference(ref); })
        .catch(() => { if (live) setReference("error"); });
    }
    return () => { live = false; };
  }, [workspace, invoice.id, address, role, invoice.status]);
  if (role !== "owner" || invoice.status !== "Draft") return null;
  const [title, connect, invalid, confirm, copy, copied, manual, note] = messages[language];
  if (address && !reference) return <p role="status">…</p>;
  if (reference === "error") return <p role="alert">{ru ? "Не удалось подготовить запрос. Откройте счёт заново." : "Could not prepare request. Reopen this draft."}</p>;
  const request = invoiceRequest(invoice, address, chain, role, title, reference);
  if (!request) return <p className="invoice-transfer">{!address || chain !== "-239" ? connect : invalid}</p>;
  const { link, share, amount, details } = request;
  async function checkReceipt(beforeLt?: string) {
    if (!approved || busy || !reference) return;
    setBusy(true); setResult("");
    try {
      const client = getTelegramServerlessClient();
      if (!client) throw new Error();
      const data = await client.call<{matches: {eventId:string; timestamp:number}[]; scanned:number;nextCursor?:string}>("checkInvoiceTransfer", {
        address, currency: invoice.currency, amount: new URL(link).searchParams.get("amount"), reference, ...(beforeLt ? {beforeLt} : {})
      }, {timeoutMs: 15000});
      if (!Array.isArray(data?.matches) || !Number.isSafeInteger(data.scanned) || data.scanned < 0 || data.scanned > 20) throw new Error();
      setNextCursor(typeof data.nextCursor === "string" && /^[1-9]\d{0,15}$/.test(data.nextCursor) ? data.nextCursor : null);
      if (data.matches.length > 1) setResult(ru ? "Несколько совпадений. Проверьте вручную." : "Multiple matches. Review manually.");
      else if (!data.matches.length) setResult(ru ? `На этой странице событий (${data.scanned}) совпадений нет. Проверьте историю кошелька.` : `No match in recent events (${data.scanned} on this page). Check wallet history.`);
      else {
        const item = data.matches[0];
        if (!/^[a-f0-9]{64}$/i.test(item.eventId)) throw new Error();
        setResult((ru ? "Найден входящий перевод. Сверьте в кошельке: " : "Incoming transfer found. Review in wallet: ") + new Date(item.timestamp*1000).toLocaleString(language) + " · " + item.eventId);
      }
    } catch { setResult(ru ? "Проверка недоступна. Повторите через 15 секунд." : "Check unavailable. Retry in 15 seconds."); }
    finally { setBusy(false); }
  }
  function openChat() {
    if (!approved) return;
    const bridge = (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } } }).Telegram?.WebApp;
    try {
      if (bridge?.openTelegramLink) bridge.openTelegramLink(share);
      else window.location.assign(share);
    } catch { setMessage(manual); }
  }
  return <section className="invoice-transfer">
    <h3>{title} · <bdi>{amount} {invoice.currency}</bdi></h3>
    <code dir="ltr" className="wallet-address-value">{address}</code>
    <label><input type="checkbox" checked={approved} onChange={e => { setApproved(e.target.checked); setMessage(""); }} /> {confirm}</label>
    {approved && <>
      <div><button type="button" className="export-button" onClick={openChat}>Telegram ↗</button>
      <button type="button" className="export-button" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setMessage(copied); } catch { setMessage(manual); }
      }}>{copy}</button>
      <button type="button" className="export-button" onClick={async () => {
        try { await navigator.clipboard.writeText(details); setMessage(ru ? "Реквизиты скопированы" : "Payment details copied"); }
        catch { setMessage(manual); }
      }}>{ru ? "Скопировать реквизиты" : "Copy payment details"}</button></div>
      <p>{ru ? "Сохраните комментарий в переводе. По нему проверяется до 20 событий TON за запрос:" : "Keep this transfer comment to search up to 20 TON events per request:"} <bdi>{reference}</bdi></p>
      <button type="button" className="export-button" disabled={busy} onClick={() => checkReceipt()}>{busy ? "…" : ru ? "Проверить поступление" : "Check transfer"}</button>
      {nextCursor && <button type="button" className="export-button" disabled={busy} onClick={() => checkReceipt(nextCursor)}>{ru ? "Проверить более ранние события" : "Check earlier events"}</button>}
      {result && <p role="status">{result}</p>}
      {message && <p role="status">{message}</p>}
      {message === manual && <><code className="wallet-address-value" dir="ltr">{link}</code><code className="wallet-address-value payment-details" dir="ltr">{details}</code></>}
    </>}
    <p>{note}</p>
  </section>;
}
