import { useState } from "react";
import { newPaymentReference, paymentRequestDetails, receiveLink, telegramRequest } from "../lib/receive-link.ts";
import ReceiptLookup from "./ReceiptLookup.tsx";

const labels = {
  en: ["Request payment", "Copy link", "Copied", "Check receipt in your wallet. This link is not proof of payment.", "Enter a positive amount with up to 6 decimals for USDT or 9 for TON.", "Select and copy the link manually."],
  ru: ["Запросить перевод", "Скопировать ссылку", "Скопировано", "Проверьте поступление в кошельке. Ссылка не подтверждает оплату.", "Введите сумму больше нуля: до 6 знаков после запятой для USDT или до 9 для TON.", "Выделите и скопируйте ссылку вручную."],
  tt: ["Күчерүне сорау", "Сылтаманы күчереп алу", "Күчерелде", "Акчаның керүен янчыктан тикшерегез. Сылтама түләүне расламый.", "Нульдән зур сумма кертегез: USDT өчен 6, TON өчен 9 билгегә кадәр.", "Сылтаманы сайлап, кулдан күчерегез."],
  es: ["Solicitar pago", "Copiar enlace", "Copiado", "Comprueba el ingreso en tu cartera. El enlace no acredita el pago.", "Introduce un importe positivo, hasta 6 decimales para USDT o 9 para TON.", "Selecciona y copia el enlace manualmente."],
  zh: ["请求付款", "复制链接", "已复制", "请在钱包中核实到账。链接不是付款凭证。", "请输入正数，USDT 最多 6 位小数，TON 最多 9 位。", "请手动选择并复制链接。"],
  hi: ["भुगतान का अनुरोध", "लिंक कॉपी करें", "कॉपी हो गया", "अपने वॉलेट में राशि की पुष्टि करें। लिंक भुगतान का प्रमाण नहीं है।", "धनात्मक राशि दर्ज करें: USDT के लिए 6 और TON के लिए 9 दशमलव स्थान तक।", "लिंक चुनकर मैन्युअल रूप से कॉपी करें।"],
  ar: ["طلب الدفع", "نسخ الرابط", "تم النسخ", "تحقق من وصول المبلغ في محفظتك. الرابط ليس إثباتًا للدفع.", "أدخل مبلغًا موجبًا حتى 6 منازل عشرية لـ USDT أو 9 لـ TON.", "حدد الرابط وانسخه يدويًا."],
};

const detailsLabels = {
  en: ["Copy payment details", "Payment details copied"],
  ru: ["Скопировать реквизиты", "Реквизиты скопированы"],
  tt: ["Реквизитларны күчереп алу", "Реквизитлар күчерелде"],
  es: ["Copiar datos del pago", "Datos del pago copiados"],
  zh: ["复制付款信息", "已复制付款信息"],
  hi: ["भुगतान विवरण कॉपी करें", "भुगतान विवरण कॉपी हो गया"],
  ar: ["انسخ تفاصيل الدفع", "نُسخت تفاصيل الدفع"],
};

export default function ReceiveRequest({ address, chain, language, amountLabel }: {
  address: string; chain: string | undefined; language: keyof typeof labels; amountLabel: string;
}) {
  const [asset, setAsset] = useState<"TON" | "USDT">("TON");
  const [amount, setAmount] = useState("");
  const [status, setStatus] = useState("");
  const [reference, setReference] = useState("");
  const [title, copy, copied, notice, invalid, manual] = labels[language];
  const ru = language === "ru";
  const validLink = receiveLink(address, chain, asset, amount);
  const comment = reference.trim() || undefined;
  const link = receiveLink(address, chain, asset, amount, comment);
  const share = telegramRequest(address, chain, asset, amount, title, comment);
  const details = link ? paymentRequestDetails(address, asset, amount, title, comment) : null;
  const [copyDetails, detailsCopied] = detailsLabels[language];
  function shareRequest() {
    if (!share) return;
    const bridge = (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } } }).Telegram?.WebApp;
    try {
      if (bridge?.openTelegramLink) bridge.openTelegramLink(share);
      else window.location.assign(share);
    } catch { setStatus(manual); }
  }
  async function copyLink() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setStatus(copied); }
    catch { setStatus(manual); }
  }
  async function copyPaymentDetails() {
    if (!details) return;
    try { await navigator.clipboard.writeText(details); setStatus(detailsCopied); }
    catch { setStatus(manual); }
  }
  return <>
    <h3>{title} · {asset}</h3>
    <div className="demo-form">
      <label>{amountLabel}<input inputMode="decimal" dir="ltr" value={amount} maxLength={30} onChange={(e) => { setAmount(e.target.value); setStatus(""); }} /></label>
      <select aria-label="TON / USDT" value={asset} onChange={(e) => { setAsset(e.target.value === "USDT" ? "USDT" : "TON"); setStatus(""); }}><option>TON</option><option>USDT</option></select>
      <button type="button" disabled={!link} onClick={copyLink}>{copy}</button>
    </div>
    {share && <button className="export-button" type="button" onClick={shareRequest}>{title} · Telegram ↗</button>}
    {details && <button className="export-button" type="button" onClick={copyPaymentDetails}>{copyDetails}</button>}
    {details && status === manual && <code className="wallet-address-value payment-details" dir="ltr">{details}</code>}
    {link && <code className="wallet-address-value" dir="ltr">{link}</code>}
    {amount && !validLink && <p role="alert">{invalid}</p>}
    <details className="receipt-options">
      <summary>{ru ? "Комментарий и поиск поступления" : "Comment and receipt lookup"}</summary>
      <p>{ru ? "Создайте комментарий перед отправкой запроса или вставьте комментарий из прошлого запроса. Для поиска укажите ту же сумму и валюту." : "Create a comment before sharing, or paste it from an earlier request. Search using the same amount and asset."}</p>
      <div className="demo-form">
        <label>{ru ? "Комментарий к переводу" : "Transfer comment"}<input dir="ltr" value={reference} maxLength={35} spellCheck={false} onChange={(e) => { setReference(e.target.value); setStatus(""); }} /></label>
        <button type="button" onClick={() => { setReference(newPaymentReference()); setStatus(""); }}>{ru ? "Новый комментарий" : "New transfer comment"}</button>
      </div>
      {comment && !/^BK-[a-f0-9]{32}$/.test(comment) && <p role="alert">{ru ? "Скопируйте комментарий целиком из сообщения с запросом." : "Paste the complete comment from the shared request."}</p>}
      {link && comment && <ReceiptLookup key={link} address={address} currency={asset} amount={new URL(link).searchParams.get("amount")!} reference={comment} language={language} />}
    </details>
    {status && <p role="status">{status}</p>}
    <p>{notice}</p>
  </>;
}
