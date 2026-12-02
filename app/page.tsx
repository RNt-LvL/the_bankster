"use client";

import { useEffect, useRef, useState } from "react";
import { TonConnectButton, useTonAddress, useTonWallet } from "@tonconnect/ui-react";
import { buildCsv } from "../lib/csv.ts";

type Mode = "personal" | "business";
type TonTransaction = {
  hash: string | null;
  timestamp: number | null;
  incomingNano: string;
  incomingFrom: string | null;
  outgoing: Array<{ nano: string; destination: string | null }>;
};
type TonAccount = { balanceNano: string; priceUsd: number | null; usdtBalance: string | null; usdtPriceUsd: number | null; transactions: TonTransaction[]; fetchedAt: string };
type DemoCustomer = { id: string; name: string; email: string };
type DemoInvoice = { id: string; customer: string; amount: number; currency: string; createdAt: string; status: "Draft" };
const DEMO_STORAGE_KEY = "the-bankster-b2b-demo-v1";
type Language = "en" | "zh" | "hi" | "es" | "ar" | "ru" | "tt";
const LANGUAGE_LABELS: Record<Language, string> = { en: "English", zh: "中文", hi: "हिन्दी", es: "Español", ar: "العربية", ru: "Русский", tt: "Татарча" };
const TRANSLATIONS: Record<Language, Record<string, string>> = {"en":{},"ru":{"EN":"English","RU":"Русский","TT":"Татарча","ZH":"中文","HI":"हिन्दी","ES":"Español","AR":"العربية","Personal account":"Личный счёт","Demo business":"Демо-бизнес","Private workspace":"Личное пространство","Business workspace":"Бизнес-пространство","WORKSPACE":"РАБОЧЕЕ ПРОСТРАНСТВО","PERSONAL FINANCE":"ЛИЧНЫЕ ФИНАНСЫ","BUSINESS FINANCE":"БИЗНЕС-ФИНАНСЫ","Primary Account":"Основной счёт","Company Account":"Счёт компании","DEMO MODE":"ДЕМО-РЕЖИМ","Balances":"Баланс","History":"История","TOTAL WALLET ASSETS":"ВСЕ АКТИВЫ КОШЕЛЬКА","CONNECTED WALLET BALANCE · DEMO":"БАЛАНС ПОДКЛЮЧЁННОГО КОШЕЛЬКА · ДЕМО","Withdraw":"Вывести","Top up":"Пополнить","Transfer":"Перевести","Create invoice":"Создать счёт","BUSINESS WORKSPACE":"БИЗНЕС-ПРОСТРАНСТВО","Company operations":"Операции компании","LOCAL DEMO":"ЛОКАЛЬНОЕ ДЕМО","Backup ↓":"Резервная копия ↓","Restore ↑":"Восстановить ↑","DRAFT INVOICES":"ЧЕРНОВИКИ СЧЕТОВ","CUSTOMERS":"КЛИЕНТЫ","PAYMENT VOLUME":"ОБЪЁМ ПЛАТЕЖЕЙ","Saved in this browser":"Сохранено в этом браузере","Local demo records":"Локальные демо-записи","No payment processor connected":"Платёжная система не подключена","My assets":"Мои активы","Connected wallet":"Подключённый кошелёк","Transactions":"Транзакции","Wallet activity":"Активность кошелька","Recent transactions":"Последние транзакции","TON MAINNET":"СЕТЬ TON","ASSET":"АКТИВ","BALANCE":"БАЛАНС","PRICE":"ЦЕНА","ALLOCATION":"ДОЛЯ","All":"Все","Stablecoins":"Стейблкоины","Crypto":"Криптовалюта","Verified data only":"Только проверенные данные","Refresh ↻":"Обновить ↻","Refreshing…":"Обновление…","Loading wallet data":"Загрузка данных кошелька","No verified assets to display":"Нет подтверждённых активов","Toncoin":"Тонкоин","Market price unavailable":"Цена недоступна","USD value unavailable":"Стоимость в USD недоступна","Unavailable":"Недоступно","Retry later":"Повторите позже","TYPE":"ТИП","AMOUNT":"СУММА","DATE":"ДАТА","Outgoing":"Исходящая","Incoming":"Входящая","View ↗":"Открыть ↗","Date unavailable":"Дата недоступна","Loading activity":"Загрузка истории","No verified transactions":"Нет подтверждённых транзакций","Customers":"Клиенты","Invoices":"Счета","Customer name":"Имя клиента","Email address":"Электронная почта","Company or person":"Компания или физлицо","Add customer":"Добавить клиента","Remove":"Удалить","No customers added":"Клиентов пока нет","Add a sample customer. Data stays in this browser only.":"Добавьте клиента. Данные хранятся только в этом браузере.","Export CSV ↓":"Экспорт CSV ↓","DRAFTS ONLY":"ТОЛЬКО ЧЕРНОВИКИ","Customer":"Клиент","Choose customer":"Выберите клиента","Amount (USDT)":"Сумма (USDT)","Create draft":"Создать черновик","No draft invoices":"Черновиков счетов пока нет","Add a customer first, then create a local draft.":"Сначала добавьте клиента, затем создайте черновик.","NOT CONNECTED":"НЕ ПОДКЛЮЧЕНО","is not connected yet":"пока не подключено","Analytics":"Аналитика","Cards":"Карты","Activity":"История","Team":"Команда","Settings":"Настройки","Home":"Главная","Overview":"Обзор","Accounts":"Счета","Read-only TON wallet preview. This app does not hold or transfer funds.":"Предварительный просмотр TON-кошелька только для чтения. Приложение не хранит и не переводит средства."},"tt":{"EN":"English","RU":"Русский","TT":"Татарча","ZH":"中文","HI":"हिन्दी","ES":"Español","AR":"العربية","Personal account":"Шәхси хисап","Demo business":"Демо-бизнес","Private workspace":"Шәхси эш урыны","Business workspace":"Бизнес эш урыны","WORKSPACE":"ЭШ МӘЙДАНЫ","PERSONAL FINANCE":"ШӘХСИ ФИНАНСЛАР","BUSINESS FINANCE":"БИЗНЕС ФИНАНСЛАРЫ","Primary Account":"Төп хисап","Company Account":"Компания хисабы","DEMO MODE":"ДЕМО РЕЖИМЫ","Balances":"Баланслар","History":"Тарих","TOTAL WALLET ASSETS":"КӘҖӘДӘГЕ БАРЛЫК АКТИВЛАР","CONNECTED WALLET BALANCE · DEMO":"ТОТАШТЫРЫЛГАН КӘҖӘ БАЛАНСЫ · ДЕМО","Withdraw":"Чыгару","Top up":"Тулыландыру","Transfer":"Күчерү","Create invoice":"Хисап-фактура төзү","BUSINESS WORKSPACE":"БИЗНЕС ЭШ МӘЙДАНЫ","Company operations":"Компания эшләре","LOCAL DEMO":"ҖИРЛЕ ДЕМО","Backup ↓":"Күчермәне саклау ↓","Restore ↑":"Торгызу ↑","DRAFT INVOICES":"ХИСАП-ФАКТУРА ПРОЕКТЛАРЫ","CUSTOMERS":"КЛИЕНТЛАР","PAYMENT VOLUME":"ТҮЛӘҮ КҮЛӘМЕ","Saved in this browser":"Бу браузерда сакланган","Local demo records":"Җирле демо язмалары","No payment processor connected":"Түләү системасы тоташтырылмаган","My assets":"Минем активларым","Connected wallet":"Тоташтырылган кичә","Transactions":"Транзакцияләр","Wallet activity":"Кичә эшчәнлеге","Recent transactions":"Соңгы транзакцияләр","TON MAINNET":"TON ТӨП ЧЕЛТӘРЕ","ASSET":"АКТИВ","BALANCE":"БАЛАНС","PRICE":"БӘЯ","ALLOCATION":"ӨЛЕШ","All":"Барысы","Stablecoins":"Стейблкоиннар","Crypto":"Криптовалюта","Verified data only":"Тикшерелгән мәгълүмат кына","Refresh ↻":"Яңарту ↻","Refreshing…":"Яңартыла…","Loading wallet data":"Кичә мәгълүматы йөкләнә","No verified assets to display":"Күрсәтер өчен расланган активлар юк","Toncoin":"Тонкоин","Market price unavailable":"Базар бәясе юк","USD value unavailable":"USD бәясе юк","Unavailable":"Мөмкин түгел","Retry later":"Соңрак кабатлагыз","TYPE":"ТӨР","AMOUNT":"СУММА","DATE":"ДАТА","Outgoing":"Чыгыш","Incoming":"Керем","View ↗":"Карау ↗","Date unavailable":"Дата юк","Loading activity":"Эшчәнлек йөкләнә","No verified transactions":"Расланган транзакцияләр юк","Customers":"Клиентлар","Invoices":"Хисап-фактуралар","Customer name":"Клиент исеме","Email address":"Электрон почта","Company or person":"Компания яки шәхес","Add customer":"Клиент өстәү","Remove":"Бетерү","No customers added":"Клиентлар өстәлмәгән","Add a sample customer. Data stays in this browser only.":"Клиент өстәгез. Мәгълүмат бу браузерда гына саклана.","Export CSV ↓":"CSV чыгару ↓","DRAFTS ONLY":"ПРОЕКТЛАР ГЫНА","Customer":"Клиент","Choose customer":"Клиентны сайлагыз","Amount (USDT)":"Сумма (USDT)","Create draft":"Проект төзү","No draft invoices":"Хисап-фактура проектлары юк","Add a customer first, then create a local draft.":"Башта клиент өстәгез, аннары проект төзегез.","NOT CONNECTED":"ТОТАШТЫРЫЛМАГАН","is not connected yet":"әле тоташтырылмаган","Analytics":"Аналитика","Cards":"Карталар","Activity":"Тарих","Team":"Команда","Settings":"Көйләүләр","Home":"Баш бит","Overview":"Гомуми күзәтү","Accounts":"Хисаплар","Read-only TON wallet preview. This app does not hold or transfer funds.":"TON кичәсе мәгълүматын карау гына. Кушымта акчаны сакламый һәм күчерми."},"es":{"Personal account":"Cuenta personal","Demo business":"Empresa de demostración","Private workspace":"Espacio personal","Business workspace":"Espacio empresarial","WORKSPACE":"ESPACIO DE TRABAJO","PERSONAL FINANCE":"FINANZAS PERSONALES","BUSINESS FINANCE":"FINANZAS EMPRESARIALES","Primary Account":"Cuenta principal","Company Account":"Cuenta de empresa","DEMO MODE":"MODO DEMO","Balances":"Saldos","History":"Historial","TOTAL WALLET ASSETS":"ACTIVOS TOTALES DE LA BILLETERA","Withdraw":"Retirar","Top up":"Añadir fondos","Transfer":"Transferir","Create invoice":"Crear factura","BUSINESS WORKSPACE":"ESPACIO EMPRESARIAL","Company operations":"Operaciones de la empresa","LOCAL DEMO":"DEMO LOCAL","Backup ↓":"Copia de seguridad ↓","Restore ↑":"Restaurar ↑","DRAFT INVOICES":"FACTURAS BORRADOR","CUSTOMERS":"CLIENTES","PAYMENT VOLUME":"VOLUMEN DE PAGOS","Saved in this browser":"Guardado en este navegador","My assets":"Mis activos","Connected wallet":"Billetera conectada","Transactions":"Transacciones","Wallet activity":"Actividad de la billetera","Recent transactions":"Transacciones recientes","Customers":"Clientes","Invoices":"Facturas","Customer name":"Nombre del cliente","Email address":"Correo electrónico","Add customer":"Añadir cliente","Remove":"Eliminar","No customers added":"No hay clientes","Export CSV ↓":"Exportar CSV ↓","Customer":"Cliente","Choose customer":"Elegir cliente","Amount (USDT)":"Importe (USDT)","Create draft":"Crear borrador","No draft invoices":"No hay facturas borrador","Analytics":"Analítica","Cards":"Tarjetas","Activity":"Actividad","Team":"Equipo","Settings":"Ajustes","Home":"Inicio","Overview":"Resumen","Accounts":"Cuentas"},"hi":{"Personal account":"व्यक्तिगत खाता","Demo business":"डेमो व्यवसाय","Private workspace":"निजी कार्यक्षेत्र","Business workspace":"व्यावसायिक कार्यक्षेत्र","WORKSPACE":"कार्यक्षेत्र","PERSONAL FINANCE":"व्यक्तिगत वित्त","BUSINESS FINANCE":"व्यावसायिक वित्त","Primary Account":"मुख्य खाता","Company Account":"कंपनी खाता","DEMO MODE":"डेमो मोड","Balances":"शेष राशि","History":"इतिहास","TOTAL WALLET ASSETS":"कुल वॉलेट संपत्ति","Withdraw":"निकालें","Top up":"जमा करें","Transfer":"स्थानांतरित करें","Create invoice":"इनवॉइस बनाएँ","BUSINESS WORKSPACE":"व्यावसायिक कार्यक्षेत्र","Company operations":"कंपनी संचालन","LOCAL DEMO":"स्थानीय डेमो","Backup ↓":"बैकअप ↓","Restore ↑":"पुनर्स्थापित करें ↑","DRAFT INVOICES":"ड्राफ़्ट इनवॉइस","CUSTOMERS":"ग्राहक","PAYMENT VOLUME":"भुगतान मात्रा","Saved in this browser":"इस ब्राउज़र में सहेजा गया","My assets":"मेरी संपत्तियाँ","Connected wallet":"कनेक्ट किया गया वॉलेट","Transactions":"लेन-देन","Wallet activity":"वॉलेट गतिविधि","Recent transactions":"हाल के लेन-देन","Customers":"ग्राहक","Invoices":"इनवॉइस","Customer name":"ग्राहक का नाम","Email address":"ईमेल पता","Add customer":"ग्राहक जोड़ें","Remove":"हटाएँ","No customers added":"कोई ग्राहक नहीं","Export CSV ↓":"CSV निर्यात करें ↓","Customer":"ग्राहक","Choose customer":"ग्राहक चुनें","Amount (USDT)":"राशि (USDT)","Create draft":"ड्राफ़्ट बनाएँ","No draft invoices":"कोई ड्राफ़्ट इनवॉइस नहीं","Analytics":"विश्लेषण","Cards":"कार्ड","Activity":"गतिविधि","Team":"टीम","Settings":"सेटिंग्स","Home":"होम","Overview":"अवलोकन","Accounts":"खाते"},"zh":{"Personal account":"个人账户","Demo business":"演示企业","Private workspace":"个人工作区","Business workspace":"企业工作区","WORKSPACE":"工作区","PERSONAL FINANCE":"个人财务","BUSINESS FINANCE":"企业财务","Primary Account":"主账户","Company Account":"公司账户","DEMO MODE":"演示模式","Balances":"余额","History":"历史记录","TOTAL WALLET ASSETS":"钱包总资产","Withdraw":"提现","Top up":"充值","Transfer":"转账","Create invoice":"创建发票","BUSINESS WORKSPACE":"企业工作区","Company operations":"公司运营","LOCAL DEMO":"本地演示","Backup ↓":"备份 ↓","Restore ↑":"恢复 ↑","DRAFT INVOICES":"发票草稿","CUSTOMERS":"客户","PAYMENT VOLUME":"支付总额","Saved in this browser":"保存在此浏览器","My assets":"我的资产","Connected wallet":"已连接的钱包","Transactions":"交易","Wallet activity":"钱包活动","Recent transactions":"最近交易","Customers":"客户","Invoices":"发票","Customer name":"客户名称","Email address":"电子邮件","Add customer":"添加客户","Remove":"删除","No customers added":"暂无客户","Export CSV ↓":"导出 CSV ↓","Customer":"客户","Choose customer":"选择客户","Amount (USDT)":"金额 (USDT)","Create draft":"创建草稿","No draft invoices":"暂无发票草稿","Analytics":"分析","Cards":"卡片","Activity":"活动","Team":"团队","Settings":"设置","Home":"首页","Overview":"概览","Accounts":"账户"},"ar":{"Personal account":"الحساب الشخصي","Demo business":"شركة تجريبية","Private workspace":"مساحة خاصة","Business workspace":"مساحة العمل التجارية","WORKSPACE":"مساحة العمل","PERSONAL FINANCE":"التمويل الشخصي","BUSINESS FINANCE":"تمويل الأعمال","Primary Account":"الحساب الرئيسي","Company Account":"حساب الشركة","DEMO MODE":"الوضع التجريبي","Balances":"الأرصدة","History":"السجل","TOTAL WALLET ASSETS":"إجمالي أصول المحفظة","Withdraw":"سحب","Top up":"إيداع","Transfer":"تحويل","Create invoice":"إنشاء فاتورة","BUSINESS WORKSPACE":"مساحة العمل التجارية","Company operations":"عمليات الشركة","LOCAL DEMO":"عرض محلي","Backup ↓":"نسخ احتياطي ↓","Restore ↑":"استعادة ↑","DRAFT INVOICES":"مسودات الفواتير","CUSTOMERS":"العملاء","PAYMENT VOLUME":"حجم المدفوعات","Saved in this browser":"محفوظ في هذا المتصفح","My assets":"أصولي","Connected wallet":"المحفظة المتصلة","Transactions":"المعاملات","Wallet activity":"نشاط المحفظة","Recent transactions":"المعاملات الأخيرة","Customers":"العملاء","Invoices":"الفواتير","Customer name":"اسم العميل","Email address":"البريد الإلكتروني","Add customer":"إضافة عميل","Remove":"إزالة","No customers added":"لا يوجد عملاء","Export CSV ↓":"تصدير CSV ↓","Customer":"العميل","Choose customer":"اختر العميل","Amount (USDT)":"المبلغ (USDT)","Create draft":"إنشاء مسودة","No draft invoices":"لا توجد مسودات فواتير","Analytics":"التحليلات","Cards":"البطاقات","Activity":"النشاط","Team":"الفريق","Settings":"الإعدادات","Home":"الرئيسية","Overview":"نظرة عامة","Accounts":"الحسابات"}};


export default function Home() {
  const address = useTonAddress();
  const wallet = useTonWallet();
  const [mode, setMode] = useState<Mode>("personal");
  const [language, setLanguage] = useState<Language>("en");
  const [languageLoaded, setLanguageLoaded] = useState(false);
  const t = (value: string) => TRANSLATIONS[language][value] ?? value;
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("the-bankster-language");
      if (saved && ["en","zh","hi","es","ar","ru","tt"].includes(saved)) setLanguage(saved as Language);
    } catch {}
    setLanguageLoaded(true);
  }, []);
  useEffect(() => {
    if (languageLoaded) { try { window.localStorage.setItem("the-bankster-language", language); } catch {} }
  }, [language, languageLoaded]);
  const [active, setActive] = useState("Accounts");
  const [copied, setCopied] = useState(false);
  const [tonAccount, setTonAccount] = useState<TonAccount | null>(null);
  const [tonError, setTonError] = useState("");
  const [tonLoading, setTonLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [demoCustomers, setDemoCustomers] = useState<DemoCustomer[]>([]);
  const [demoInvoices, setDemoInvoices] = useState<DemoInvoice[]>([]);
  const [demoLoaded, setDemoLoaded] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [storageWarning, setStorageWarning] = useState("");
  const [backupMessage, setBackupMessage] = useState("");
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [invoiceCustomer, setInvoiceCustomer] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DEMO_STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (!parsed || typeof parsed !== "object") throw new Error("Saved workspace data is invalid.");
        const data = parsed as { customers?: unknown; invoices?: unknown };
        if (!Array.isArray(data.customers) || !Array.isArray(data.invoices)) {
          throw new Error("Saved workspace data is incomplete. Import a backup to recover it.");
        }
        const customers = data.customers as DemoCustomer[];
        const invoices = data.invoices as DemoInvoice[];
        const validCustomers = customers.every((item) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.email === "string");
        const validInvoices = invoices.every((item) => item && typeof item.id === "string" && typeof item.customer === "string" && typeof item.amount === "number" && Number.isFinite(item.amount) && item.amount > 0 && item.currency === "USDT" && typeof item.createdAt === "string" && !Number.isNaN(Date.parse(item.createdAt)) && item.status === "Draft");
        if (!validCustomers || !validInvoices) throw new Error("Saved workspace data failed validation. Import a backup to recover it.");
        setDemoCustomers(customers);
        setDemoInvoices(invoices);
      }
      setStorageReady(true);
    } catch (error) {
      setStorageWarning(error instanceof Error ? error.message : "Could not read browser storage. Import a backup to recover your records.");
    }
    setDemoLoaded(true);
  }, []);

  useEffect(() => {
    if (!demoLoaded || !storageReady) return;
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ customers: demoCustomers, invoices: demoInvoices }));
      setStorageWarning("");
    } catch {
      setStorageWarning("Browser storage is unavailable or full. Your latest changes may not be saved; export a backup now.");
    }
  }, [demoCustomers, demoInvoices, demoLoaded, storageReady]);

  function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
    const blob = new Blob([buildCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportCustomers() {
    downloadCsv("the-bankster-customers.csv", [
      ["Customer name", "Email"],
      ...demoCustomers.map((customer) => [customer.name, customer.email])
    ]);
  }

  function exportInvoices() {
    downloadCsv("the-bankster-draft-invoices.csv", [
      ["Customer", "Amount", "Currency", "Status", "Created at"],
      ...demoInvoices.map((invoice) => [invoice.customer, invoice.amount, invoice.currency, invoice.status, invoice.createdAt])
    ]);
  }

  function exportWorkspaceBackup() {
    const backup = {
      format: "the-bankster-b2b-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      customers: demoCustomers,
      invoices: demoInvoices,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `the-bankster-b2b-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setBackupMessage("Backup exported. Keep this file somewhere safe.");
  }

  async function importWorkspaceBackup(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setBackupMessage("Backup file is too large (maximum 2 MB).");
      return;
    }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("Invalid backup file.");
      const data = parsed as { format?: unknown; version?: unknown; customers?: unknown; invoices?: unknown };
      if (data.format !== "the-bankster-b2b-backup" || data.version !== 1 ||
          !Array.isArray(data.customers) || !Array.isArray(data.invoices)) {
        throw new Error("This is not a supported THE BANKSTER backup.");
      }
      const customers = data.customers as DemoCustomer[];
      const invoices = data.invoices as DemoInvoice[];
      const validCustomers = customers.every((item) => item && typeof item.id === "string" &&
        typeof item.name === "string" && typeof item.email === "string");
      const validInvoices = invoices.every((item) => item && typeof item.id === "string" &&
        typeof item.customer === "string" && typeof item.amount === "number" &&
        Number.isFinite(item.amount) && item.amount > 0 && item.currency === "USDT" &&
        typeof item.createdAt === "string" && !Number.isNaN(Date.parse(item.createdAt)) && item.status === "Draft");
      if (!validCustomers || !validInvoices || customers.length > 10000 || invoices.length > 10000) {
        throw new Error("Backup data failed validation. Your current records were not changed.");
      }
      if (new Set(customers.map((item) => item.id)).size !== customers.length ||
          new Set(invoices.map((item) => item.id)).size !== invoices.length) {
        throw new Error("Backup contains duplicate record IDs. Your current records were not changed.");
      }
      if (!window.confirm(`Restore ${customers.length} customers and ${invoices.length} draft invoices? This replaces the records currently saved in this browser.`)) return;
      const restored = JSON.stringify({ customers, invoices });
      try {
        window.localStorage.setItem(DEMO_STORAGE_KEY, restored);
      } catch {
        throw new Error("Could not save this backup in browser storage (it may be full). Your current records were not changed.");
      }
      setDemoCustomers(customers);
      setDemoInvoices(invoices);
      setStorageReady(true);
      setStorageWarning("");
      setBackupMessage("Backup restored in this browser. Export a fresh copy after making changes.");
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : "Could not read this backup file.");
    }
  }

  function addDemoCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = customerName.trim(), email = customerEmail.trim();
    if (!name || !email) return;
    setDemoCustomers((items) => [...items, { id: crypto.randomUUID(), name, email }]);
    setCustomerName(""); setCustomerEmail("");
  }

  function addDemoInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(invoiceAmount);
    if (!invoiceCustomer || !Number.isFinite(amount) || amount <= 0) return;
    setDemoInvoices((items) => [...items, { id: crypto.randomUUID(), customer: invoiceCustomer, amount, currency: "USDT", createdAt: new Date().toISOString(), status: "Draft" }]);
    setInvoiceAmount("");
  }

  useEffect(() => {
    window.Telegram?.WebApp?.ready();
    window.Telegram?.WebApp?.expand();
  }, []);

  useEffect(() => {
    if (!address) {
      setTonAccount(null);
      setTonError("");
      setTonLoading(false);
      return;
    }
    const controller = new AbortController();
    // Clear the previous wallet immediately so balances never flash across accounts.
    setTonAccount(null);
    setTonLoading(true);
    setTonError("");
    fetch(`/api/ton/account?address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "TON data is unavailable.");
        return data as TonAccount;
      })
      .then(setTonAccount)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setTonAccount(null);
          setTonError(error instanceof Error ? error.message : "Could not load TON data.");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setTonLoading(false); });
    return () => controller.abort();
  }, [address, refreshKey]);

  const tonAmount = tonAccount ? Number(tonAccount.balanceNano) / 1_000_000_000 : null;
  const tonBalance = tonAmount === null
    ? null
    : tonAmount.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const tonValueUsd = tonAmount !== null && tonAccount?.priceUsd !== null && tonAccount?.priceUsd !== undefined
    ? tonAmount * tonAccount.priceUsd
    : null;
  const usdtAmount = tonAccount?.usdtBalance !== null && tonAccount?.usdtBalance !== undefined
    ? Number(BigInt(tonAccount.usdtBalance)) / 1_000_000 : null;
  const usdtValueUsd = usdtAmount !== null && tonAccount?.usdtPriceUsd !== null && tonAccount?.usdtPriceUsd !== undefined
    ? usdtAmount * tonAccount.usdtPriceUsd : null;
  const totalValueUsd = tonValueUsd !== null || usdtValueUsd !== null
    ? (tonValueUsd ?? 0) + (usdtValueUsd ?? 0) : null;
  const formatUsd = (value: number) => value.toLocaleString("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 2
  });

  function formatTransactionDate(timestamp: number | null) {
    return timestamp
      ? new Date(timestamp * 1000).toLocaleString()
      : t("Date unavailable");
  }

  async function copyAddress() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  const nav = mode === "personal"
    ? ["Home", "Analytics", "Accounts", "Cards", "Activity", "Settings"]
    : ["Overview", "Analytics", "Accounts", "Invoices", "Customers", "Team", "Settings"];

  return (
    <main className="app-shell" dir={language === "ar" ? "rtl" : "ltr"}>
      <aside className="sidebar">
        <a className="logo" href="#" aria-label="The Bankster home">
          <span className="logo-symbol">B</span>
          <span className="logo-type"><small>THE</small><b>BANKSTER</b></span>
        </a>
        <div className="workspace">
          <div className="avatar">{mode === "personal" ? "ME" : "CO"}</div>
          <div><b>{t(mode === "personal" ? "Personal account" : "Demo business")}</b><small>{t(mode === "personal" ? "Private workspace" : "Business workspace")}</small></div>
        </div>
        <div className="mode-switch" aria-label="Account type">
          <button className={mode === "personal" ? "selected" : ""} onClick={() => { setMode("personal"); setActive("Accounts"); }}>B2C</button>
          <button className={mode === "business" ? "selected" : ""} onClick={() => { setMode("business"); setActive("Accounts"); }}>B2B</button>
        </div>
        <p className="nav-label">{t("WORKSPACE")}</p>
        <nav className="nav-list">
          {nav.map((item) => (
            <button key={item} className={active === item ? "nav-item active" : "nav-item"} onClick={() => setActive(item)}>
              <span className="nav-icon">{({Home:"⌂",Overview:"⌂",Analytics:"▥",Accounts:"◎",Cards:"▤",Activity:"↔",Invoices:"▧",Customers:"♙",Team:"♧",Settings:"⚙"} as Record<string,string>)[item]}</span>{item}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <label className="language-picker" aria-label="Language"><span>🌐</span><select value={language} onChange={(event) => setLanguage(event.target.value as Language)}>{(Object.keys(LANGUAGE_LABELS) as Language[]).map((code) => <option key={code} value={code}>{LANGUAGE_LABELS[code]}</option>)}</select></label>
          <div className="profile"><div className="profile-avatar">{address ? address.slice(2,4).toUpperCase() : "G"}</div><div><b>{address ? "Connected wallet" : "Guest account"}</b><small>{address ? address.slice(0,6)+"…"+address.slice(-5) : "Preview workspace"}</small></div></div>
          {address && <button className="copy-address" onClick={copyAddress}>{copied ? "Address copied" : "Copy wallet address"}</button>}
        </div>
      </aside>

      <section className="main-panel">
        <header className="mobile-header">
          <a className="logo dark-logo" href="#"><span className="logo-symbol">B</span><span className="logo-type"><small>THE</small><b>BANKSTER</b></span></a>
          <span className="preview-tag">DEMO</span>
        </header>
        <div className="page-heading">
          <div><p className="overline">{t(mode === "personal" ? "PERSONAL FINANCE" : "BUSINESS FINANCE")}</p><h1>{active} <span>/</span> <small>{t(mode === "personal" ? "Primary Account" : "Company Account")}</small></h1></div>
          <div className="heading-right"><span className="demo-pill"><i /> {t("DEMO MODE")}</span><div className="connect"><TonConnectButton /></div></div>
        </div>

        <div className="tabs"><button className={active !== "Activity" ? "tab-active" : ""} onClick={() => setActive("Accounts")}>{t("Balances")}</button><button className={active === "Activity" ? "tab-active" : ""} onClick={() => setActive("Activity")}>{t("History")}</button></div>
        {mode === "business" && storageWarning && <p className="demo-disclaimer" role="alert">{storageWarning}</p>}

        <section className="total-card">
          <div><p className="overline">{t(mode === "personal" ? "TOTAL WALLET ASSETS" : "CONNECTED WALLET BALANCE · DEMO")}</p><div className="total-value">{tonBalance ?? "—"} <small>TON</small></div>{totalValueUsd !== null && <p className="usd-estimate">≈ {formatUsd(totalValueUsd)} estimated portfolio value</p>}<p className="muted">{mode === "business" ? "Demo only — this is the connected wallet, not a company treasury." : tonLoading ? "Loading verified on-chain balance…" : tonError || (address ? "Read-only data from TON mainnet." : "Connect a wallet to load your on-chain balance.")}</p></div>
          <div className="quick-actions">
            <button disabled title="Not available in demo">↗ <span>{t("Withdraw")}</span></button>
            <button disabled title="Not available in demo">＋ <span>{t("Top up")}</span></button>
            <button disabled title="Not available in demo">⇄ <span>{t("Transfer")}</span></button>
            {mode === "business" && <button className="primary-action" disabled title="Invoice creation is not connected">＋ <span>{t("Create invoice")}</span></button>}
          </div>
        </section>

        {mode === "business" && active === "Overview" && <section className="business-overview">
          <div className="business-overview-heading"><div><p className="overline">{t("BUSINESS WORKSPACE")}</p><h2>{t("Company operations")}</h2></div><div className="demo-heading-actions"><span className="setup-status">{t("LOCAL DEMO")}</span><button type="button" className="export-button" onClick={exportWorkspaceBackup}>{t("Backup ↓")}</button><button type="button" className="export-button" onClick={() => backupInputRef.current?.click()}>{t("Restore ↑")}</button><input ref={backupInputRef} type="file" accept="application/json,.json" onChange={importWorkspaceBackup} hidden /></div></div>
          <div className="business-metrics">
            <div><small>{t("DRAFT INVOICES")}</small><b>{demoInvoices.length}</b><span>{t("Saved in this browser")}</span></div>
            <div><small>{t("CUSTOMERS")}</small><b>{demoCustomers.length}</b><span>{t("Local demo records")}</span></div>
            <div><small>{t("PAYMENT VOLUME")}</small><b>—</b><span>{t("No payment processor connected")}</span></div>
          </div>
          <p className="business-note">This workspace is a product preview. Customer records and draft invoices are stored only in this browser. Use Backup to save both lists into one JSON file and Restore to load that file on this or another device. No business backend or payment processing is connected.</p>{(storageWarning || backupMessage) && <p className="demo-disclaimer" role="status">{storageWarning || backupMessage}</p>}
        </section>}
        {(active === "Accounts" || active === "Home" || active === "Overview") && <div className="content-grid">
          <section className="data-card asset-card">
            <div className="card-heading"><div><span className="card-icon">▣</span><h2>{mode === "personal" ? t("My assets") : t("Connected wallet")}</h2></div><div className="asset-card-actions"><span className="count">{tonAccount ? (usdtAmount !== null ? "2 ASSETS" : "1 ASSET") : "0 ASSETS"}</span>{address && <button className="refresh-button" onClick={() => setRefreshKey((key) => key + 1)} disabled={tonLoading}>{tonLoading ? t("Refreshing…") : t("Refresh ↻")}</button>}</div></div>
            <div className="asset-filters"><span className="filter-active">{t("All")}</span><span>{t("Stablecoins")}</span><span>{t("Crypto")}</span><span className="filter-note">{t("Verified data only")}</span></div>
            <div className="table-head"><span>{t("ASSET")}</span><span>{t("BALANCE")}</span><span>{t("PRICE")}</span><span>{t("ALLOCATION")}</span></div>
            {tonAccount ? <div className="asset-rows"><div className="asset-live-row"><span><b>{t("Toncoin")}</b><small>TON · TON mainnet</small></span><b>{tonBalance} TON</b><small>{tonAccount.priceUsd !== null ? `${formatUsd(tonAccount.priceUsd)} / TON` : t("Market price unavailable")}</small><small>{tonValueUsd !== null ? `${formatUsd(tonValueUsd)} estimated value` : t("USD value unavailable")}</small></div>{usdtAmount !== null && <div className="asset-live-row"><span><b>Tether USD</b><small>USDT · verified TON jetton</small></span><b>{usdtAmount.toLocaleString("en-US",{maximumFractionDigits:2})} USDT</b><small>{tonAccount.usdtPriceUsd !== null ? `${formatUsd(tonAccount.usdtPriceUsd)} / USDT` : t("Market price unavailable")}</small><small>{usdtValueUsd !== null ? `${formatUsd(usdtValueUsd)} estimated value` : usdtAmount === 0 ? "No USDT held in this wallet" : t("USD value unavailable")}</small></div>}{tonAccount.usdtBalance === null && <div className="asset-live-row"><span><b>Tether USD</b><small>USDT · TON mainnet</small></span><b>Unavailable</b><small>Jetton data provider did not return a verified balance.</small><small>Retry later</small></div>}</div> : <div className="empty-assets"><span className="empty-mark">◇</span><b>{tonLoading ? "Loading wallet data" : "No verified assets to display"}</b><small>{tonError || "Connect a wallet to load supported assets."}</small></div>}
          </section>

          <section className="data-card transactions-card">
            <div className="card-heading"><div><span className="card-icon">↔</span><h2>{mode === "personal" ? t("Transactions") : t("Wallet activity")}</h2></div><span className="arrow">›</span></div>
            <div className="transaction-head"><span>{t("TYPE")}</span><span>{t("AMOUNT")}</span><span>{t("DATE")}</span></div>
            {tonAccount?.transactions.length ? <div className="live-transactions">{tonAccount.transactions.map((tx, index) => <div className="live-transaction" key={tx.hash ?? index}><span><b>{tx.outgoing.length ? t("Outgoing") : t("Incoming")}</b><small>{formatTransactionDate(tx.timestamp)}</small></span><span>{tx.outgoing.length ? `−${(Number(tx.outgoing.reduce((sum, item) => sum + BigInt(item.nano || "0"), 0n)) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON` : `+${(Number(BigInt(tx.incomingNano || "0")) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON`}</span><a href={tx.hash ? `https://tonviewer.com/transaction/${tx.hash}` : undefined} target="_blank" rel="noreferrer">{tx.hash ? "View ↗" : "—"}</a></div>)}</div> : <div className="empty-transactions"><span className="empty-mark">⌁</span><b>{tonLoading ? t("Loading activity") : t("No verified transactions")}</b><small>{tonError || (address ? "No recent transactions returned by TON." : "Connect a wallet to view on-chain activity.")}</small></div>}
          </section>
        </div>}
        {active === "Activity" && <section className="data-card activity-page">
          <div className="card-heading"><div><span className="card-icon">↔</span><h2>{t("Recent transactions")}</h2></div><span className="count">{t("TON MAINNET")}</span></div>
          <div className="transaction-head"><span>{t("TYPE")}</span><span>{t("AMOUNT")}</span><span>{t("DATE")}</span></div>
          {tonAccount?.transactions.length ? <div className="live-transactions">{tonAccount.transactions.map((tx, index) => <div className="live-transaction" key={tx.hash ?? index}><span><b>{tx.outgoing.length ? t("Outgoing") : t("Incoming")}</b><small>{formatTransactionDate(tx.timestamp)}</small></span><span>{tx.outgoing.length ? `−${(Number(tx.outgoing.reduce((sum, item) => sum + BigInt(item.nano || "0"), 0n)) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON` : `+${(Number(BigInt(tx.incomingNano || "0")) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON`}</span><a href={tx.hash ? `https://tonviewer.com/transaction/${tx.hash}` : undefined} target="_blank" rel="noreferrer">{tx.hash ? "View ↗" : "—"}</a></div>)}</div> : <div className="empty-transactions"><span className="empty-mark">⌁</span><b>{tonLoading ? t("Loading activity") : t("No verified transactions")}</b><small>{tonError || (address ? "No recent transactions returned by TON." : "Connect a wallet to view on-chain activity.")}</small></div>}
        </section>}
        {mode === "business" && active === "Customers" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">♙</span><h2>{t("Customers")}</h2></div><div className="demo-heading-actions"><span className="count">{t("LOCAL DEMO")}</span><button type="button" className="export-button" onClick={exportCustomers} disabled={!demoCustomers.length}>{t("Export CSV ↓")}</button></div></div>
          <form className="demo-form" onSubmit={addDemoCustomer}>
            <label>{t("Customer name")}<input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder={t("Company or person")} maxLength={80} required /></label>
            <label>{t("Email address")}<input type="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} placeholder="name@example.com" maxLength={120} required /></label>
            <button type="submit">＋ {t("Add customer")}</button>
          </form>
          <div className="demo-records">{demoCustomers.length ? demoCustomers.map((customer) => <div className="demo-record" key={customer.id}><span><b>{customer.name}</b><small>{customer.email}</small></span><button type="button" onClick={() => setDemoCustomers((items) => items.filter((item) => item.id !== customer.id))}>{t("Remove")}</button></div>) : <div className="empty-transactions"><b>{t("No customers added")}</b><small>{t("Add a sample customer. Data stays in this browser only.")}</small></div>}</div>
          <p className="demo-disclaimer">Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.</p>
        </section>}
        {mode === "business" && active === "Invoices" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">▧</span><h2>{t("Invoices")}</h2></div><div className="demo-heading-actions"><span className="count">{t("DRAFTS ONLY")}</span><button type="button" className="export-button" onClick={exportInvoices} disabled={!demoInvoices.length}>{t("Export CSV ↓")}</button></div></div>
          <form className="demo-form" onSubmit={addDemoInvoice}>
            <label>{t("Customer")}<select value={invoiceCustomer} onChange={(event) => setInvoiceCustomer(event.target.value)} required><option value="">{t("Choose customer")}</option>{demoCustomers.map((customer) => <option key={customer.id} value={customer.name}>{customer.name}</option>)}</select></label>
            <label>{t("Amount (USDT)")}<input type="number" min="0.01" step="0.01" value={invoiceAmount} onChange={(event) => setInvoiceAmount(event.target.value)} placeholder="100.00" required /></label>
            <button type="submit" disabled={!demoCustomers.length}>＋ {t("Create draft")}</button>
          </form>
          <div className="demo-records">{demoInvoices.length ? demoInvoices.map((invoice) => <div className="demo-record" key={invoice.id}><span><b>{invoice.customer}</b><small>{new Date(invoice.createdAt).toLocaleDateString()} · {invoice.status}</small></span><strong>{invoice.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {invoice.currency}</strong><button type="button" onClick={() => setDemoInvoices((items) => items.filter((item) => item.id !== invoice.id))}>{t("Remove")}</button></div>) : <div className="empty-transactions"><b>{t("No draft invoices")}</b><small>{t("Add a customer first, then create a local draft.")}</small></div>}</div>
          <p className="demo-disclaimer">Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.</p>
        </section>}
        {active !== "Accounts" && active !== "Home" && active !== "Overview" && active !== "Activity" && active !== "Customers" && active !== "Invoices" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">{active === "Analytics" ? "▥" : active === "Settings" ? "⚙" : "◇"}</span><h2>{active}</h2></div><span className="count">{t("NOT CONNECTED")}</span></div>
          <div className="placeholder-content"><span className="empty-mark">◇</span><b>{t(active)} {t("is not connected yet")}</b><p>{active === "Analytics" ? "Verified reporting will appear here when the required account and transaction data sources are connected." : active === "Cards" ? "Card issuing and card transaction services are not integrated in this preview." : active === "Invoices" ? "Business invoicing is not connected. No invoices can be created or paid here." : active === "Customers" ? "Customer records and a secure business database have not been connected." : active === "Team" ? "Business users, invitations and role permissions are not configured yet." : "Account preferences and security controls will be added when the authenticated account service is available."}</p></div>
        </section>}
        <footer className="page-footer"><span>THE BANKSTER</span><span>PRIVATE · BUSINESS · DIGITAL ASSETS</span></footer>
        <p className="safety-note">Read-only TON wallet preview. This app does not hold or transfer funds. TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable. USDT is recognized only by its verified master contract; other tokens are not yet integrated. Never share your recovery phrase or private keys.</p><p className="price-attribution">TON/USD pricing may use CoinGecko, Coinbase or Kraken.</p>
      </section>
    </main>
  );
}
