"use client";

import { useEffect, useRef, useState } from "react";
import { banksterApiFetch } from "../lib/serverless-api.ts";

type Language = "en" | "ru" | "tt" | "zh" | "hi" | "es" | "ar";
type Observation = {
  transactionHash: string;
  logicalTime: string | null;
  source: string | null;
  destination: string;
  amountNano: string;
  timestamp: number | null;
  observedAt: string;
  finalityStatus: "unverified";
};

const copy: Record<Language, Record<string, string>> = {
  en: {
    finality: "Finality status", title: "TON testnet deposits", network: "TESTNET ONLY", address: "TON testnet address",
    sync: "Sync next page", syncing: "Syncing…", refresh: "Refresh history", loading: "Loading observations…", check: "Re-check provider", checking: "Checking…", providerSeen: "Provider returned the exact transaction; still unverified.", inconclusive: "No exact match in the provider response; inconclusive, not proof of a reorg.",
    empty: "No testnet observations saved yet.", help: "Enter a public TON testnet address. Each sync reads up to 100 transactions, stores inbound native TON facts, and saves a cursor for older history.", page: "Transactions in page", historyDone: "Available history edge reached; next sync checks the latest page.", moreHistory: "Older history page available; sync again to continue.",
    warning: "Observation only: these are testnet transactions, not customer funds. No balance is credited, and no deposit, withdrawal, custody or staking operation is performed.",
    error: "Could not complete the testnet request.", stored: "New observations saved", total: "Transfers returned", hash: "Transaction", amount: "Amount", date: "Block time", source: "From", destination: "To",
    noOrg: "Load an authenticated organization workspace first.", invalid: "Enter a valid TON address.", historyError: "Could not load saved observations."
  },
  ru: {
    finality: "Статус финальности", title: "Тестовые депозиты TON", network: "ТОЛЬКО TESTNET", address: "Адрес TON testnet",
    sync: "Загрузить следующую страницу", syncing: "Синхронизация…", refresh: "Обновить историю", loading: "Загрузка наблюдений…", check: "Перепроверить у провайдера", checking: "Проверка…", providerSeen: "Провайдер вернул точную транзакцию; статус всё ещё не подтверждён.", inconclusive: "Точного совпадения в ответе провайдера нет. Результат неопределённый, это не доказательство отката сети.",
    empty: "Сохранённых тестовых транзакций пока нет.", help: "Укажите публичный адрес TON testnet. Каждый запуск читает до 100 транзакций, сохраняет входящие переводы и курсор для продолжения истории.", page: "Транзакций на странице", historyDone: "Доступная история пройдена; следующий запуск проверит последние транзакции.", moreHistory: "Есть более старая страница истории; запустите синхронизацию ещё раз.",
    warning: "Только наблюдение: это тестовые транзакции, не средства клиентов. Баланс не пополняется; приём депозитов, вывод, хранение и стейкинг не выполняются.",
    error: "Не удалось выполнить запрос testnet.", stored: "Новых записей сохранено", total: "Получено переводов", hash: "Транзакция", amount: "Сумма", date: "Время блока", source: "От", destination: "Кому",
    noOrg: "Сначала откройте авторизованное рабочее пространство организации.", invalid: "Введите корректный TON-адрес.", historyError: "Не удалось загрузить сохранённую историю."
  },
  tt: {
    finality: "Финальлек статусы", title: "TON testnet күчерүләре", network: "TESTNET КЫНА", address: "TON testnet адресы",
    sync: "Киләсе битне синхронлаштыру", syncing: "Синхронлаштыру…", refresh: "Тарихны яңарту", loading: "Мәгълүмат йөкләнә…",
    empty: "Сакланган testnet күчерүләре юк.", help: "Ачык TON testnet адресын кертегез. Һәр синхронлаштыру 100 гә кадәр транзакцияне укый һәм иске тарих өчен курсор саклый.", page: "Биттәге транзакцияләр", historyDone: "Мөмкин булган тарих ахырына җиттек; киләсе синхронлаштыру соңгы битне тикшерәчәк.", moreHistory: "Искерәк тарих бите бар; дәвам итү өчен кабат синхронлаштырыгыз.",
    warning: "Бу бары тик күзәтү: тест челтәре транзакцияләре, клиент акчасы түгел. Баланс тулыландырылмый; депозит, чыгару, саклау яки стейкинг башкарылмый.",
    error: "Testnet соравын үтәп булмады.", stored: "Яңа язмалар сакланды", total: "Табылган күчерүләр", hash: "Транзакция", amount: "Сумма", date: "Блок вакыты", source: "Кемнән", destination: "Кемгә",
    noOrg: "Башта оешманың расланган эш киңлеген ачыгыз.", invalid: "Дөрес TON адресын кертегез.", historyError: "Сакланган тарихны йөкләп булмады."
  },
  zh: {
    finality: "最终性状态", title: "TON 测试网入账观察", network: "仅限测试网", address: "TON 测试网地址",
    sync: "同步下一页", syncing: "同步中…", refresh: "刷新记录", loading: "正在加载记录…",
    empty: "尚无已保存的测试网记录。", help: "输入公开的 TON 测试网地址。每次同步读取最多 100 笔交易，保存入账事实和历史分页游标。", page: "本页交易数", historyDone: "已到达当前可用历史边界；下次同步将检查最新交易。", moreHistory: "还有更早的历史页面；再次同步以继续。",
    warning: "仅供观察：这些是测试网交易，不是客户资金。不会增加余额，也不会执行存款、提款、托管或质押。",
    error: "无法完成测试网请求。", stored: "新增保存记录", total: "返回转账数", hash: "交易", amount: "金额", date: "区块时间", source: "来源", destination: "目标",
    noOrg: "请先打开已认证的组织工作区。", invalid: "请输入有效的 TON 地址。", historyError: "无法加载已保存记录。"
  },
  hi: {
    finality: "अंतिमता स्थिति", title: "TON टेस्टनेट जमा अवलोकन", network: "केवल टेस्टनेट", address: "TON टेस्टनेट पता",
    sync: "अगला पेज सिंक करें", syncing: "सिंक हो रहा है…", refresh: "इतिहास रीफ़्रेश करें", loading: "अवलोकन लोड हो रहे हैं…",
    empty: "अभी कोई टेस्टनेट अवलोकन सहेजा नहीं गया।", help: "सार्वजनिक TON टेस्टनेट पता दर्ज करें। हर सिंक अधिकतम 100 लेनदेन पढ़ता है और पुराने इतिहास के लिए कर्सर सहेजता है।", page: "पेज में लेनदेन", historyDone: "उपलब्ध इतिहास की सीमा मिल गई; अगला सिंक नवीनतम पेज जाँचेगा।", moreHistory: "पुराने इतिहास का अगला पेज उपलब्ध है; जारी रखने के लिए फिर सिंक करें।",
    warning: "केवल अवलोकन: ये टेस्टनेट लेनदेन हैं, ग्राहक की धनराशि नहीं। कोई बैलेंस क्रेडिट, जमा, निकासी, कस्टडी या स्टेकिंग नहीं होती।",
    error: "टेस्टनेट अनुरोध पूरा नहीं हो सका।", stored: "नई प्रविष्टियाँ सहेजी गईं", total: "प्राप्त ट्रांसफ़र", hash: "लेनदेन", amount: "राशि", date: "ब्लॉक समय", source: "से", destination: "को",
    noOrg: "पहले प्रमाणित संगठन कार्यक्षेत्र खोलें।", invalid: "मान्य TON पता दर्ज करें।", historyError: "सहेजा गया इतिहास लोड नहीं हो सका।"
  },
  es: {
    finality: "Estado de finalidad", title: "Depósitos de prueba TON", network: "SOLO TESTNET", address: "Dirección TON testnet",
    sync: "Sincronizar página siguiente", syncing: "Sincronizando…", refresh: "Actualizar historial", loading: "Cargando observaciones…",
    empty: "Todavía no hay observaciones de testnet guardadas.", help: "Introduce una dirección pública de TON testnet. Cada sincronización lee hasta 100 transacciones y guarda un cursor para continuar el historial antiguo.", page: "Transacciones de la página", historyDone: "Se alcanzó el límite del historial disponible; la próxima sincronización revisará la página más reciente.", moreHistory: "Hay una página de historial más antigua; vuelve a sincronizar para continuar.",
    warning: "Solo observación: son transacciones de prueba, no fondos de clientes. No se acredita saldo ni se realizan depósitos, retiros, custodia o staking.",
    error: "No se pudo completar la solicitud de testnet.", stored: "Nuevas observaciones guardadas", total: "Transferencias recibidas", hash: "Transacción", amount: "Importe", date: "Hora del bloque", source: "Desde", destination: "Hacia",
    noOrg: "Primero abre un espacio de trabajo de organización autenticado.", invalid: "Introduce una dirección TON válida.", historyError: "No se pudo cargar el historial guardado."
  },
  ar: {
    finality: "حالة النهائية", title: "مراقبة إيداعات TON التجريبية", network: "شبكة تجريبية فقط", address: "عنوان TON التجريبي",
    sync: "مزامنة الصفحة التالية", syncing: "جارٍ المزامنة…", refresh: "تحديث السجل", loading: "جارٍ تحميل السجلات…",
    empty: "لا توجد سجلات تجريبية محفوظة بعد.", help: "أدخل عنوان TON تجريبيًا عامًا. تقرأ كل مزامنة ما يصل إلى 100 معاملة وتحفظ مؤشرًا لمتابعة السجل الأقدم.", page: "معاملات الصفحة", historyDone: "تم الوصول إلى حد السجل المتاح؛ ستفحص المزامنة التالية أحدث صفحة.", moreHistory: "توجد صفحة أقدم؛ أعد المزامنة للمتابعة.",
    warning: "للمراقبة فقط: هذه معاملات تجريبية وليست أموال عملاء. لا يُضاف أي رصيد ولا تُنفذ عمليات إيداع أو سحب أو حفظ أو تخزين.",
    error: "تعذر إكمال طلب الشبكة التجريبية.", stored: "السجلات الجديدة المحفوظة", total: "التحويلات المستلمة", hash: "المعاملة", amount: "المبلغ", date: "وقت الكتلة", source: "من", destination: "إلى",
    noOrg: "افتح مساحة عمل مؤسسة موثقة أولًا.", invalid: "أدخل عنوان TON صالحًا.", historyError: "تعذر تحميل السجل المحفوظ."
  }
};

function formatTon(nano: string, locale: string) {
  if (!/^\d+$/.test(nano)) return "—";
  const value = BigInt(nano);
  const whole = value / 1_000_000_000n;
  const fraction = (value % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString(locale)}.${fraction} TON` : `${whole.toLocaleString(locale)} TON`;
}

export default function TonTestnetDeposits({
  organizationId, connectedAddress, language, enabled
}: {
  organizationId: string | null;
  connectedAddress: string;
  language: Language;
  enabled: boolean;
}) {
  const locale = ({ en: "en-US", ru: "ru-RU", tt: "tt-RU", zh: "zh-CN", hi: "hi-IN", es: "es-ES", ar: "ar" } as Record<Language, string>)[language];
  const tr = (key: string) => copy[language][key] ?? copy.en[key] ?? key;
  const [address, setAddress] = useState(connectedAddress);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [checkingHash, setCheckingHash] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);

  function beginRequest() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    return controller.signal;
  }

  useEffect(() => {
    if (!address.trim() && connectedAddress) setAddress(connectedAddress);
  }, [connectedAddress, address]);

  async function loadHistory() {
    if (!enabled || !organizationId) return;
    const signal = beginRequest();
    setObservations([]);
    setSyncing(false);
    setCheckingHash(null);
    setLoading(true);
    setError("");
    try {
      const response = await banksterApiFetch(`/api/ton/testnet-observations?organizationId=${encodeURIComponent(organizationId)}&limit=100`, {
        credentials: "same-origin", cache: "no-store", signal
      });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.observations)) throw new Error("history");
      if (!signal.aborted) setObservations(payload.observations as Observation[]);
    } catch {
      if (!signal.aborted) { setMessage(""); setError(tr("historyError")); }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (!enabled || !organizationId) {
      setObservations([]);
      return;
    }
    void loadHistory();
    return () => pending.current?.abort();
  }, [enabled, organizationId]);

  async function sync() {
    const value = address.trim();
    if (!organizationId) { setError(tr("noOrg")); return; }
    if (!value) { setError(tr("invalid")); return; }
    const signal = beginRequest();
    setSyncing(true);
    setError("");
    setMessage("");
    try {
      const response = await banksterApiFetch("/api/ton/testnet-deposits", {
        method: "POST", signal,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, address: value })
      });
      const payload = await response.json();
      if (signal.aborted) return;
      if (!response.ok || payload.observationOnly !== true || payload.ledgerCredited !== false) {
        throw new Error(typeof payload.error === "string" ? payload.error : "sync");
      }
      setMessage(`${tr("stored")}: ${payload.newlyStored ?? 0} · ${tr("total")}: ${payload.observed ?? 0} · ${tr("page")}: ${payload.pageTransactions ?? 0} · ${tr(payload.historyPageComplete ? "historyDone" : "moreHistory")}`);
      await loadHistory();
    } catch (cause) {
      if (signal.aborted) return;
      setObservations([]);
      setError(cause instanceof Error && cause.message !== "sync" ? cause.message : tr("error"));
    } finally {
      if (!signal.aborted) setSyncing(false);
    }
  }

async function recheck(transactionHash: string) {
  if (!organizationId) { setError(tr("noOrg")); return; }
  const signal = beginRequest();
  setCheckingHash(transactionHash);
  setError("");
  setMessage("");
  try {
    const response = await banksterApiFetch("/api/ton/testnet-observations/check", {
      method: "POST", signal,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId, transactionHash })
    });
    const payload = await response.json();
    if (signal.aborted) return;
    if (response.ok && payload.checkResult === "inconclusive" && payload.finalityStatus === "unverified") {
      setMessage(tr("inconclusive"));
    } else if (response.ok && payload.checkResult === "provider_seen" && payload.finalityStatus === "unverified") {
      setMessage(tr("providerSeen"));
    } else {
      throw new Error(typeof payload.error === "string" ? payload.error : "check");
    }
  } catch (cause) {
    if (signal.aborted) return;
    setObservations([]);
    setError(cause instanceof Error && cause.message !== "check" ? cause.message : tr("error"));
  } finally {
    if (!signal.aborted) setCheckingHash(null);
  }
  }

  return (
    <section className="data-card workspace-placeholder">
      <div className="card-heading">
        <div><span className="card-icon">↧</span><h2>{tr("title")}</h2></div>
        <span className="count">{tr("network")}</span>
      </div>
      <p className="demo-disclaimer">{tr("help")}</p>
      <div className="demo-form">
        <label>{tr("address")}
          <input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="EQ… / UQ…" autoComplete="off" maxLength={128} spellCheck={false} />
        </label>
        <button type="button" disabled={!enabled || !organizationId || syncing || loading || checkingHash !== null} onClick={() => void sync()}>
          {syncing ? tr("syncing") : tr("sync")}
        </button>
        <button type="button" className="export-button" disabled={!enabled || !organizationId || loading || syncing || checkingHash !== null} onClick={() => { setMessage(""); void loadHistory(); }}>
          {tr("refresh")}
        </button>
      </div>
      {!organizationId && <p className="demo-disclaimer">{tr("noOrg")}</p>}
      {error && <p className="demo-disclaimer" role="alert">{error}</p>}
      {message && <p className="demo-disclaimer" role="status">{message}</p>}
      <p className="demo-disclaimer">{tr("warning")}</p>
      <div className="demo-records">
        {loading ? <div className="empty-transactions"><b>{tr("loading")}</b></div> :
          error ? null : observations.length ? observations.map((item) => (
            <div className="demo-record" key={item.transactionHash}>
              <span>
                <b>{tr("amount")}: {formatTon(item.amountNano, locale)}</b>
                <small>{tr("hash")}: <code>{item.transactionHash.slice(0, 18)}…</code></small>
                <small>{tr("finality")}: {item.finalityStatus}</small>
                <small>{tr("source")}: {item.source ?? "—"}</small>
                <small>{tr("destination")}: {item.destination}</small>
                <button type="button" className="export-button" disabled={!enabled || !organizationId || checkingHash !== null || syncing} onClick={() => void recheck(item.transactionHash)}>{checkingHash === item.transactionHash ? tr("checking") : tr("check")}</button>
              </span>
              <strong>{item.timestamp ? new Date(item.timestamp * 1000).toLocaleString(locale) : new Date(item.observedAt).toLocaleString(locale)}</strong>
            </div>
          )) : <div className="empty-transactions"><b>{tr("empty")}</b></div>}
      </div>
    </section>
  );
}
