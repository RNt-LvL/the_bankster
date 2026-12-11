"use client";

import { useEffect, useState } from "react";

type Language = "en" | "ru" | "tt" | "zh" | "hi" | "es" | "ar";
type Observation = {
  transactionHash: string;
  logicalTime: string | null;
  source: string | null;
  destination: string;
  amountNano: string;
  timestamp: number | null;
  observedAt: string;
};

const copy: Record<Language, Record<string, string>> = {
  en: {
    title: "TON testnet deposits", network: "TESTNET ONLY", address: "TON testnet address",
    sync: "Sync testnet", syncing: "Syncing…", refresh: "Refresh history", loading: "Loading observations…",
    empty: "No testnet observations saved yet.", help: "Enter a public TON testnet address. Sync reads up to 100 recent inbound native TON transfers and saves their facts to this organization.",
    warning: "Observation only: these are testnet transactions, not customer funds. No balance is credited, and no deposit, withdrawal, custody or staking operation is performed.",
    error: "Could not complete the testnet request.", stored: "New observations saved", total: "Transfers returned", hash: "Transaction", amount: "Amount", date: "Block time", source: "From", destination: "To",
    noOrg: "Load an authenticated organization workspace first.", invalid: "Enter a valid TON address.", historyError: "Could not load saved observations."
  },
  ru: {
    title: "Тестовые депозиты TON", network: "ТОЛЬКО TESTNET", address: "Адрес TON testnet",
    sync: "Синхронизировать testnet", syncing: "Синхронизация…", refresh: "Обновить историю", loading: "Загрузка наблюдений…",
    empty: "Сохранённых тестовых транзакций пока нет.", help: "Укажите публичный адрес TON testnet. Синхронизация проверяет до 20 последних 100 входящих переводов TON и сохраняет сведения в организации.",
    warning: "Только наблюдение: это тестовые транзакции, не средства клиентов. Баланс не пополняется; приём депозитов, вывод, хранение и стейкинг не выполняются.",
    error: "Не удалось выполнить запрос testnet.", stored: "Новых записей сохранено", total: "Получено переводов", hash: "Транзакция", amount: "Сумма", date: "Время блока", source: "От", destination: "Кому",
    noOrg: "Сначала откройте авторизованное рабочее пространство организации.", invalid: "Введите корректный TON-адрес.", historyError: "Не удалось загрузить сохранённую историю."
  },
  tt: {
    title: "TON testnet күчерүләре", network: "TESTNET КЫНА", address: "TON testnet адресы",
    sync: "Testnet белән синхронлаштыру", syncing: "Синхронлаштыру…", refresh: "Тарихны яңарту", loading: "Мәгълүмат йөкләнә…",
    empty: "Сакланган testnet күчерүләре юк.", help: "Ачык TON testnet адресын кертегез. Синхронлаштыру соңгы 100 керүче TON күчерүен карый һәм оешмада саклый.",
    warning: "Бу бары тик күзәтү: тест челтәре транзакцияләре, клиент акчасы түгел. Баланс тулыландырылмый; депозит, чыгару, саклау яки стейкинг башкарылмый.",
    error: "Testnet соравын үтәп булмады.", stored: "Яңа язмалар сакланды", total: "Табылган күчерүләр", hash: "Транзакция", amount: "Сумма", date: "Блок вакыты", source: "Кемнән", destination: "Кемгә",
    noOrg: "Башта оешманың расланган эш киңлеген ачыгыз.", invalid: "Дөрес TON адресын кертегез.", historyError: "Сакланган тарихны йөкләп булмады."
  },
  zh: {
    title: "TON 测试网入账观察", network: "仅限测试网", address: "TON 测试网地址",
    sync: "同步测试网", syncing: "同步中…", refresh: "刷新记录", loading: "正在加载记录…",
    empty: "尚无已保存的测试网记录。", help: "输入公开的 TON 测试网地址。同步最多读取最近 100 笔原生 TON 入账并保存到此组织。",
    warning: "仅供观察：这些是测试网交易，不是客户资金。不会增加余额，也不会执行存款、提款、托管或质押。",
    error: "无法完成测试网请求。", stored: "新增保存记录", total: "返回转账数", hash: "交易", amount: "金额", date: "区块时间", source: "来源", destination: "目标",
    noOrg: "请先打开已认证的组织工作区。", invalid: "请输入有效的 TON 地址。", historyError: "无法加载已保存记录。"
  },
  hi: {
    title: "TON टेस्टनेट जमा अवलोकन", network: "केवल टेस्टनेट", address: "TON टेस्टनेट पता",
    sync: "टेस्टनेट सिंक करें", syncing: "सिंक हो रहा है…", refresh: "इतिहास रीफ़्रेश करें", loading: "अवलोकन लोड हो रहे हैं…",
    empty: "अभी कोई टेस्टनेट अवलोकन सहेजा नहीं गया।", help: "सार्वजनिक TON टेस्टनेट पता दर्ज करें। सिंक हाल के अधिकतम 100 आने वाले TON ट्रांसफ़र पढ़कर संगठन में सहेजता है।",
    warning: "केवल अवलोकन: ये टेस्टनेट लेनदेन हैं, ग्राहक की धनराशि नहीं। कोई बैलेंस क्रेडिट, जमा, निकासी, कस्टडी या स्टेकिंग नहीं होती।",
    error: "टेस्टनेट अनुरोध पूरा नहीं हो सका।", stored: "नई प्रविष्टियाँ सहेजी गईं", total: "प्राप्त ट्रांसफ़र", hash: "लेनदेन", amount: "राशि", date: "ब्लॉक समय", source: "से", destination: "को",
    noOrg: "पहले प्रमाणित संगठन कार्यक्षेत्र खोलें।", invalid: "मान्य TON पता दर्ज करें।", historyError: "सहेजा गया इतिहास लोड नहीं हो सका।"
  },
  es: {
    title: "Depósitos de prueba TON", network: "SOLO TESTNET", address: "Dirección TON testnet",
    sync: "Sincronizar testnet", syncing: "Sincronizando…", refresh: "Actualizar historial", loading: "Cargando observaciones…",
    empty: "Todavía no hay observaciones de testnet guardadas.", help: "Introduce una dirección pública de TON testnet. La sincronización consulta hasta 100 transferencias entrantes recientes y guarda sus datos en esta organización.",
    warning: "Solo observación: son transacciones de prueba, no fondos de clientes. No se acredita saldo ni se realizan depósitos, retiros, custodia o staking.",
    error: "No se pudo completar la solicitud de testnet.", stored: "Nuevas observaciones guardadas", total: "Transferencias recibidas", hash: "Transacción", amount: "Importe", date: "Hora del bloque", source: "Desde", destination: "Hacia",
    noOrg: "Primero abre un espacio de trabajo de organización autenticado.", invalid: "Introduce una dirección TON válida.", historyError: "No se pudo cargar el historial guardado."
  },
  ar: {
    title: "مراقبة إيداعات TON التجريبية", network: "شبكة تجريبية فقط", address: "عنوان TON التجريبي",
    sync: "مزامنة الشبكة التجريبية", syncing: "جارٍ المزامنة…", refresh: "تحديث السجل", loading: "جارٍ تحميل السجلات…",
    empty: "لا توجد سجلات تجريبية محفوظة بعد.", help: "أدخل عنوان TON تجريبيًا عامًا. تفحص المزامنة أحدث 100 تحويل وارد وتحفظ بياناتها في المؤسسة.",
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
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!address.trim() && connectedAddress) setAddress(connectedAddress);
  }, [connectedAddress, address]);

  async function loadHistory(signal?: AbortSignal) {
    if (!organizationId) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/ton/testnet-observations?organizationId=${encodeURIComponent(organizationId)}&limit=100`, {
        credentials: "same-origin", cache: "no-store", signal
      });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.observations)) throw new Error("history");
      if (!signal?.aborted) setObservations(payload.observations as Observation[]);
    } catch {
      if (!signal?.aborted) setError(tr("historyError"));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (!enabled || !organizationId) {
      setObservations([]);
      return;
    }
    const controller = new AbortController();
    void loadHistory(controller.signal);
    return () => controller.abort();
  }, [enabled, organizationId]);

  async function sync() {
    const value = address.trim();
    if (!organizationId) { setError(tr("noOrg")); return; }
    if (!value) { setError(tr("invalid")); return; }
    setSyncing(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/ton/testnet-deposits", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, address: value })
      });
      const payload = await response.json();
      if (!response.ok || payload.observationOnly !== true || payload.ledgerCredited !== false) {
        throw new Error(typeof payload.error === "string" ? payload.error : "sync");
      }
      setMessage(`${tr("stored")}: ${payload.newlyStored ?? 0} · ${tr("total")}: ${payload.observed ?? 0}`);
      await loadHistory();
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== "sync" ? cause.message : tr("error"));
    } finally {
      setSyncing(false);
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
        <button type="button" disabled={!enabled || !organizationId || syncing || loading} onClick={() => void sync()}>
          {syncing ? tr("syncing") : tr("sync")}
        </button>
        <button type="button" className="export-button" disabled={!enabled || !organizationId || loading || syncing} onClick={() => void loadHistory()}>
          {tr("refresh")}
        </button>
      </div>
      {!organizationId && <p className="demo-disclaimer">{tr("noOrg")}</p>}
      {error && <p className="demo-disclaimer" role="alert">{error}</p>}
      {message && <p className="demo-disclaimer" role="status">{message}</p>}
      <p className="demo-disclaimer">{tr("warning")}</p>
      <div className="demo-records">
        {loading ? <div className="empty-transactions"><b>{tr("loading")}</b></div> :
          observations.length ? observations.map((item) => (
            <div className="demo-record" key={item.transactionHash}>
              <span>
                <b>{tr("amount")}: {formatTon(item.amountNano, locale)}</b>
                <small>{tr("hash")}: <code>{item.transactionHash.slice(0, 18)}…</code></small>
                <small>{tr("source")}: {item.source ?? "—"}</small>
                <small>{tr("destination")}: {item.destination}</small>
              </span>
              <strong>{item.timestamp ? new Date(item.timestamp * 1000).toLocaleString(locale) : new Date(item.observedAt).toLocaleString(locale)}</strong>
            </div>
          )) : <div className="empty-transactions"><b>{tr("empty")}</b></div>}
      </div>
    </section>
  );
}
