"use client";

import { useEffect, useRef, useState } from "react";
import { useTonAddress, useTonConnectUI } from "@tonconnect/ui-react";

import { buildCsv } from "../lib/csv.ts";
import InvoiceRequest from "../components/InvoiceRequest";
import ReceiveRequest from "../components/ReceiveRequest";
import BrandMark from "../components/BrandMark";
import TonTestnetDeposits from "../components/TonTestnetDeposits";
import { transactionExplorerLink, formatAtomicAmount, isCurrentTonHistory, isCurrentTonWalletResponse } from "../lib/ton-wallet-response.ts";
import { tonConnectRecipient, parseTonAmountToNano } from "../lib/ton-transfer.ts";
import { isOverdueInvoice } from "../lib/invoice-status.ts";
import { describeLaunchOrigin, describeTelegramFailure, getTelegramLaunchData, getTelegramServerlessClient, getVerifiedTelegramUserId, loadVerifiedSession, TELEGRAM_AUTH_REVISION, TELEGRAM_REOPEN_URL } from "../lib/telegram-serverless.ts";
import { authWarningText, type AuthWarning } from "../lib/telegram-auth-copy.ts";
import { banksterApiFetch } from "../lib/serverless-api.ts";

type TelegramMiniApp = { ready: () => void; expand: () => void; initData?: string };
function getTelegramWebApp(): TelegramMiniApp | undefined {
  return (window as unknown as { Telegram?: { WebApp?: TelegramMiniApp } }).Telegram?.WebApp;
}

/**
 * Telegram may inject its Serverless bridge shortly after the WebApp shell.
 * Wait briefly for that platform API instead of permanently failing auth on
 * the first React effect tick. Never substitute a browser-provided identity.
 */
async function waitForTelegramServerlessClient(signal: AbortSignal, onColdStart: () => void) {
  const deadline = Date.now() + 6_000;
  while (Date.now() < deadline) {
    if (signal.aborted) return null;
    const client = getTelegramLaunchData() ? getTelegramServerlessClient(onColdStart) : null;
    if (client) return client;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
  }
  return signal.aborted || !getTelegramLaunchData() ? null : getTelegramServerlessClient(onColdStart);
}

type Mode = "personal" | "business";
type TonTransaction = {
  hash: string | null;
  timestamp: number | null;
  incomingNano: string;
  incomingFrom: string | null;
  outgoing: Array<{ nano: string; destination: string | null }>;
};
type TonAccount = { balanceNano: string | null; priceUsd: number | null; usdtBalance: string | null; usdtPriceUsd: number | null; transactions: TonTransaction[]; transactionsAvailable?: boolean; fetchedAt: string | null };
type DemoCustomer = { id: string; name: string; email: string };
type DemoInvoice = { id: string; customerId: string; customer: string; amount: string; currency: "USDT" | "TON"; description: string | null; dueDate: string | null; createdAt: string; status: "Draft" | "Void" };
type InvoiceFilter = "all" | "draft" | "overdue" | "void";
function formatInvoiceAmount(amount: string, locale: string) {
  const [whole, fraction = ""] = amount.split(".");
  const trimmedFraction = fraction.replace(/0+$/, "");
  const integer = BigInt(whole).toLocaleString(locale);
  const decimalSeparator = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === "decimal")?.value ?? ".";
  return trimmedFraction ? `${integer}${decimalSeparator}${trimmedFraction}` : integer;
}

function sumInvoiceAmounts(invoices: DemoInvoice[], currency: string) {
  const totalNano = invoices.filter((invoice) => invoice.status === "Draft" && invoice.currency === currency).reduce((sum, invoice) => {
    const [whole, fraction = ""] = invoice.amount.split(".");
    return sum + BigInt(whole) * 1_000_000_000n + BigInt((fraction + "000000000").slice(0, 9));
  }, 0n);
  const whole = totalNano / 1_000_000_000n;
  const fraction = (totalNano % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

type OrganizationAuditEvent = { id: string; actorUserId: string | null; eventType: string; subjectType: string; subjectId: string | null; createdAt: string };
type OrganizationMember = { userId: string; displayName: string | null; email: string | null; role: "owner" | "admin" | "accountant" | "viewer"; joinedAt: string | null };
type UserOrganization = { organizationId: string; name: string; role: "owner" | "admin" | "accountant" | "viewer"; joinedAt: string | null };
type OrganizationInvitation = { id: string; role: "admin" | "accountant" | "viewer"; createdAt: string | null; expiresAt: string; status: "active" | "accepted" | "revoked" | "expired" };
type Language = "en" | "zh" | "hi" | "es" | "ar" | "ru" | "tt";
const LANGUAGE_LABELS: Record<Language, string> = { tt: "Татарча", ru: "🇷🇺 Русский", en: "🇬🇧 English", zh: "🇨🇳 中文", hi: "🇮🇳 हिन्दी", es: "🇪🇸 Español", ar: "🇸🇦 العربية" };
const TRANSLATIONS: Record<Language, Record<string, string>> = {"en":{"Invitations are not available yet.":"Invitations are not available yet.","Invitation created":"Invitation created","Invitation accepted":"Invitation accepted","Invitation revoked":"Invitation revoked","Organization invitations":"Organization invitations","Revoked":"Revoked","Revoke":"Revoke","Invitation revoked.":"Invitation revoked.","Filter audit events":"Filter audit events","All activity":"All activity","No events match this filter.":"No events match this filter.","Choose another filter.":"Choose another filter.","Could not load invitations.":"Could not load invitations.","Could not revoke invitation.":"Could not revoke invitation.","Invitation is no longer active.":"Invitation is no longer active.","No invitations yet.":"No invitations yet.","Loading invitations…":"Loading invitations…","Invitation code copied.":"Invitation code copied.","Clipboard access is unavailable. Select and copy the code manually.":"Clipboard access is unavailable. Select and copy the code manually.","Export audit CSV ↓":"Export audit CSV ↓","Remove":"Remove","Remove member?":"Remove this member from the organization? Their existing records and audit history will be retained.","Member removed.":"Member removed.","Customer deleted":"Customer deleted","Member removed":"Member removed","Could not remove member.":"Could not remove member.","Removing…":"Removing…","Delete":"Delete","Delete customer?":"Delete this customer? Customers with invoices cannot be deleted.","Deleting…":"Deleting…","Customer deleted.":"Customer deleted.","Customer has invoices and cannot be deleted.":"Customer has invoices and cannot be deleted.","Could not delete customer.":"Could not delete customer.","Audit export may include up to 1,000 recent events.":"Audit export may include up to 1,000 recent events.","View invoice":"View invoice","DOCUMENT PREVIEW":"DOCUMENT PREVIEW","Print / Save PDF":"Print / Save PDF","Invoice draft":"Invoice draft","Draft document · not a payment confirmation":"Draft document · not a payment confirmation","Invoice reference":"Invoice reference","Issue date":"Issue date","Due date":"Due date","Not specified":"Not specified","Bill to":"Bill to","Description":"Description","No description provided":"No description provided","Total due":"Total due","This is an unpaid draft for review only. No payment has been received or verified. Confirm payment separately before recording it as paid.":"This is an unpaid draft for review only. No payment has been received or verified. Confirm payment separately before recording it as paid.","Generated by THE BANKSTER":"Generated by THE BANKSTER","THE BANKSTER · BUSINESS":"THE BANKSTER · BUSINESS","TYPE / DATE":"TYPE / DATE","LINK":"LINK"},"ru":{"EN":"English","RU":"Русский","TT":"Татарча","ZH":"中文","HI":"हिन्दी","ES":"Español","AR":"العربية","Personal account":"Личный счёт","TELEGRAM LOGIN REQUIRED":"НУЖЕН ВХОД TELEGRAM","WORKSPACE UNAVAILABLE":"РАБОЧЕЕ ПРОСТРАНСТВО НЕДОСТУПНО","Retry connection":"ПОВТОРИТЬ ПОДКЛЮЧЕНИЕ","Demo business":"Демо-бизнес","Private workspace":"Личное пространство","Business workspace":"Бизнес-пространство","WORKSPACE":"РАБОЧЕЕ ПРОСТРАНСТВО","PERSONAL FINANCE":"ЛИЧНЫЕ ФИНАНСЫ","BUSINESS FINANCE":"БИЗНЕС-ФИНАНСЫ","Primary Account":"Основной счёт","Company Account":"Счёт компании","DEMO MODE":"ДЕМО-РЕЖИМ","Balances":"Баланс","History":"История","TOTAL WALLET ASSETS":"ВСЕ АКТИВЫ КОШЕЛЬКА","CONNECTED WALLET BALANCE · DEMO":"БАЛАНС ПОДКЛЮЧЁННОГО КОШЕЛЬКА · ДЕМО","Withdraw":"Вывести","Top up":"Пополнить","Transfer":"Перевести","Create invoice":"Создать счёт","BUSINESS WORKSPACE":"БИЗНЕС-ПРОСТРАНСТВО","Company operations":"Операции компании","LOCAL DEMO":"ЛОКАЛЬНОЕ ДЕМО","Backup ↓":"Резервная копия ↓","Restore ↑":"Восстановить ↑","DRAFT INVOICES":"ЧЕРНОВИКИ СЧЕТОВ","CUSTOMERS":"КЛИЕНТЫ","PAYMENT VOLUME":"ОБЪЁМ ПЛАТЕЖЕЙ","Saved in this browser":"Сохранено в этом браузере","Local demo records":"Локальные демо-записи","No payment processor connected":"Платёжная система не подключена","My assets":"Мои активы","Connected wallet":"Подключённый кошелёк","Transactions":"Транзакции","Wallet activity":"Активность кошелька","Recent transactions":"Последние транзакции","TON MAINNET":"СЕТЬ TON","ASSET":"АКТИВ","BALANCE":"БАЛАНС","PRICE":"ЦЕНА","ALLOCATION":"ДОЛЯ","All":"Все","Stablecoins":"Стейблкоины","Crypto":"Криптовалюта","Verified data only":"Только проверенные данные","Refresh ↻":"Обновить ↻","Refreshing…":"Обновление…","Loading wallet data":"Загрузка данных кошелька","No verified assets to display":"Нет подтверждённых активов","Toncoin":"Тонкоин","Market price unavailable":"Цена недоступна","USD value unavailable":"Стоимость в USD недоступна","Unavailable":"Недоступно","Retry later":"Повторите позже","Retry import":"Повторить импорт","TYPE":"ТИП","AMOUNT":"СУММА","DATE":"ДАТА","Outgoing":"Исходящая","Incoming":"Входящая","View ↗":"Открыть ↗","Date unavailable":"Дата недоступна","Loading activity":"Загрузка истории","No verified transactions":"Нет подтверждённых транзакций","Customers":"Клиенты","Invoices":"Счета","Edit":"Изменить","Save changes":"Сохранить изменения","Cancel":"Отмена","Customer name":"Имя клиента","Email address":"Электронная почта","Company or person":"Компания или физлицо","Add customer":"Добавить клиента","Remove":"Удалить","No customers added":"Клиентов пока нет","No customers yet. Add the first customer to your organization.":"В организации пока нет клиентов. Добавьте первого клиента.","Клиенты загружаются из серверной базы организации.":"Добавьте клиента. Данные будут храниться в базе организации.","Export CSV ↓":"Экспорт CSV ↓","DRAFTS ONLY":"ТОЛЬКО ЧЕРНОВИКИ","Customer":"Клиент","Choose customer":"Выберите клиента","Amount":"Сумма","Invoice currency":"Валюта счёта","Description (optional)":"Описание (необязательно)","Amount (USDT)":"Сумма (USDT)","Create draft":"Создать черновик","No draft invoices":"Черновиков счетов пока нет","Сначала добавьте клиента, затем создайте черновик в серверной базе.":"Сначала добавьте клиента, затем создайте черновик.","NOT CONNECTED":"НЕ ПОДКЛЮЧЕНО","is not connected yet":"пока не подключено","Analytics":"Аналитика","Cards":"Карты","Activity":"История","Team":"Команда","Settings":"Настройки","Home":"Главная","Overview":"Обзор","Accounts":"Счета","Wallet-connected TON interface. Funds remain in your wallet; outgoing transfers require your wallet approval.":"Интерфейс TON-кошелька. Средства остаются в вашем кошельке; исходящие переводы требуют вашего подтверждения в кошельке.","Guest account":"Гостевой аккаунт","Telegram account":"Аккаунт Telegram","Sign out":"Выйти","Preview workspace":"Предпросмотр","Address copied":"Адрес скопирован","Copy wallet address":"Скопировать адрес кошелька","Receive":"Получить","Send TON":"Отправить TON","Receive TON":"Получить TON","Close":"Закрыть","Recipient TON address":"TON-адрес получателя","Amount (TON)":"Сумма (TON)","Review in wallet":"Проверить в кошельке","Waiting for wallet…":"Ожидание кошелька…","Connect a wallet before sending TON.":"Подключите кошелёк перед отправкой TON.","Switch your connected wallet to TON mainnet before sending.":"Перед отправкой переключите кошелёк на основную сеть TON.","Enter a valid TON address.":"Введите корректный TON-адрес.","Enter an amount greater than zero with up to 9 decimal places.":"Введите сумму больше нуля, не более 9 знаков после запятой.","Insufficient TON balance. Keep at least 0.1 TON for network fees.":"Недостаточно TON. Оставьте не менее 0,1 TON для комиссии сети.","Unable to verify the current wallet balance. Refresh wallet data and try again.":"Не удалось проверить баланс кошелька. Обновите данные и попробуйте снова.","Review the recipient and amount in your wallet before approving. The transfer cannot be reversed.":"Перед подтверждением проверьте адрес и сумму в кошельке. Перевод нельзя отменить.","Wallet accepted the request. Check transaction history for on-chain confirmation.":"Кошелёк принял запрос. Проверьте историю транзакций после подтверждения в сети.","Transaction was cancelled in the wallet.":"Перевод отменён в кошельке.","The wallet did not complete the transfer request. Check the wallet and try again.":"Кошелёк не выполнил запрос. Проверьте кошелёк и попробуйте снова.","Fiat withdrawals are not integrated":"Вывод на банковский счёт пока не подключён","Show your TON receive address":"Показать адрес для получения TON","Send TON from your connected wallet":"Отправить TON из подключённого кошелька","Share this public TON address to receive TON on TON mainnet. Only send assets supported by this wallet.":"Поделитесь этим публичным TON-адресом для получения TON в основной сети. Отправляйте только активы, поддерживаемые этим кошельком.","Always verify the network and address in the sending wallet. This app never needs your recovery phrase.":"Всегда проверяйте сеть и адрес в отправляющем кошельке. Приложению никогда не нужна ваша seed-фраза.","Keep at least 0.1 TON in your wallet for network fees. The connected wallet will show the final transaction for your approval. Sending is irreversible.":"Оставьте в кошельке не менее 0,1 TON на сетевые комиссии. Подключённый кошелёк покажет транзакцию для подтверждения. Отправку нельзя отменить.","estimated portfolio value":"примерная стоимость портфеля","Demo only — this is the connected wallet, not a company treasury.":"Только демо — это подключённый кошелёк, а не казначейство компании.","Loading verified on-chain balance…":"Загрузка подтверждённого баланса в блокчейне…","Read-only data from TON mainnet.":"Данные только для чтения из основной сети TON.","Connect a wallet to load your on-chain balance.":"Подключите кошелёк, чтобы загрузить баланс в блокчейне.","Not available in demo":"Недоступно в демо","Invoice creation is not connected":"Создание счетов не подключено","TON · TON mainnet":"TON · основная сеть TON","USDT · verified TON jetton":"USDT · подтверждённый jetton TON","USDT · TON mainnet":"USDT · основная сеть TON","No USDT held in this wallet":"В этом кошельке нет USDT","Jetton data provider did not return a verified balance.":"Провайдер данных jetton не вернул подтверждённый баланс.","Could not load TON data.":"Не удалось загрузить данные TON.","No recent transactions returned by TON.":"TON не вернула недавних транзакций.","Connect a wallet to view on-chain activity.":"Подключите кошелёк, чтобы увидеть активность в блокчейне.","THE BANKSTER":"THE BANKSTER","PRIVATE · BUSINESS · DIGITAL ASSETS":"ЛИЧНОЕ · БИЗНЕС · ЦИФРОВЫЕ АКТИВЫ","TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.":"Баланс TON и активность поступают из основной сети TON; оценки в USD берутся у публичных поставщиков рыночных данных и могут задерживаться или быть недоступны.","USDT is recognized only by its verified master contract; other tokens are not yet integrated.":"USDT распознаётся только по проверенному мастер-контракту; другие токены пока не поддерживаются.","Never share your recovery phrase or private keys.":"Никому не сообщайте seed-фразу и приватные ключи.","TON/USD pricing may use CoinGecko, Coinbase or Kraken.":"Для курса TON/USD могут использоваться CoinGecko, Coinbase или Kraken.","Business note preview":"Это предварительная версия рабочего пространства. Данные клиентов и черновики счетов хранятся только в этом браузере. Используйте Backup, чтобы сохранить оба списка в одном JSON-файле, и Restore, чтобы загрузить файл на этом или другом устройстве. Серверной бизнес-базы и обработки платежей нет.","Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.":"Демо-режим. Данные клиентов хранятся в этом браузере, не загружаются на сервер и не передаются команде.","Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.":"Только черновики. Счета не отправляются, платёжные ссылки не создаются, средства не принимаются. Данные остаются в этом браузере.","Payment volume":"Объём платежей","Cannot remove a customer with draft invoices. Remove or reassign their invoices first.":"Нельзя удалить клиента, пока у него есть черновики счетов. Сначала удалите или переназначьте эти счета.","Connect a wallet to load supported assets.":"Подключите кошелёк для загрузки активов","Verified reporting will appear here when the required account and transaction data sources are connected.":"Проверенная аналитика появится здесь после подключения источников данных аккаунта и транзакций.","Card issuing and card transaction services are not integrated in this preview.":"В этом предварительном просмотре выпуск карт и карточные операции не интегрированы.","Business invoicing is not connected. No invoices can be created or paid here.":"Бизнес-выставление счетов не подключено. Здесь нельзя создавать счета или оплачивать их.","Customer records and a secure business database have not been connected.":"Данные клиентов и защищённая бизнес-база данных не подключены.","Business users, invitations and role permissions are not configured yet.":"Пользователи компании, приглашения и права доступа пока не настроены.","Account preferences and security controls will be added when the authenticated account service is available.":"Настройки аккаунта и параметры безопасности появятся после подключения сервиса авторизации.","estimated value":"примерная стоимость","Draft":"Черновик","Void":"Аннулирован","Overdue":"Просрочен","OVERDUE DRAFTS":"ПРОСРОЧЕННЫЕ ЧЕРНОВИКИ","Past due date · not paid":"Срок оплаты прошёл · не оплачено","Filter invoices":"Фильтр счетов","Show":"Показать","All invoices":"Все счета","No invoices match this filter.":"Нет счетов по этому фильтру.","Void invoice":"Аннулировать","Voiding…":"Аннулируем…","ASSETS":"АКТИВЫ","Connect Wallet":"Подключить кошелёк","Language":"Язык","Wallet connected":"Кошелёк подключён","Account type":"Тип аккаунта","A customer with this email already exists.":"Клиент с таким email уже существует.","A customer with this name already exists. Use a unique name so draft invoices stay linked correctly.":"Клиент с таким именем уже существует. Укажите уникальное имя, чтобы черновики счетов были привязаны правильно.","The local demo limit of 10,000 customers has been reached.":"Достигнут лимит демо-режима: 10 000 клиентов.","The local demo limit of 10,000 draft invoices has been reached.":"Достигнут лимит демо-режима: 10 000 черновиков счетов.","Backup contains duplicate customer names, email addresses, or record IDs. Your current records were not changed.":"В резервной копии найдены повторяющиеся имена клиентов, email или ID. Текущие записи не изменены.","Audit log":"Журнал действий","Organization activity":"Активность организации","No audit events yet":"Пока нет записей аудита","Loading audit events…":"Загрузка журнала…","Could not load the organization audit log.":"Не удалось загрузить журнал организации.","Customer created":"Создан клиент","Invoice created":"Создан черновик счёта","Invoice voided":"Черновик счёта аннулирован","Unknown event":"Неизвестное событие","Actor":"Участник","Event":"Событие","Record":"Запись","Time":"Время","Audit log records organization changes. It does not include customer names or email addresses.":"Журнал фиксирует действия организации. Имена и email клиентов в него не включаются.","Team members":"Участники организации","Members and access roles":"Участники и роли доступа","No team members found":"Участники не найдены","Invitations are not available yet.":"Приглашения пока не подключены.","Owner":"Владелец","Administrator":"Администратор","Accountant":"Бухгалтер","Viewer":"Наблюдатель","Joined":"В организации с","Member ID":"ID участника","Could not load organization members.":"Не удалось загрузить участников организации.","Save role":"Сохранить роль","Saving role…":"Сохраняем роль…","Role updated":"Роль обновлена","Could not update member role.":"Не удалось обновить роль участника.","Change role":"Изменить роль","Member role updated":"Роль участника изменена","Invitation created":"Создано приглашение в команду","Invitation accepted":"Приглашение принято","Invitation revoked":"Приглашение отозвано","Organization":"Организация","Organization invitations":"Приглашения организации","Active":"Активно","Accepted":"Принято","Revoked":"Отозвано","Expired":"Истекло","Created":"Создано","Expires":"Истекает","Revoke":"Отозвать","Revoking…":"Отзываем…","Invitation revoked.":"Приглашение отозвано.","Filter audit events":"Фильтр событий","All activity":"Вся активность","No events match this filter.":"Нет событий по этому фильтру.","Choose another filter.":"Выберите другой фильтр.","Export audit CSV ↓":"Экспорт журнала CSV ↓","Remove member?":"Удалить участника из организации? Его записи и история аудита сохранятся.","Member removed.":"Участник удалён.","Transfer ownership":"Передать владение","Transferring…":"Передаём…","Transfer ownership to this member? Your role will become Administrator.":"Передать этому участнику владение? Ваша роль станет администратором.","Ownership transferred. You are now an Administrator.":"Владение передано. Теперь вы администратор.","Could not transfer ownership.":"Не удалось передать владение.","Ownership transferred":"Владение передано","Customer deleted":"Клиент удалён","Member removed":"Участник удалён","Could not remove member.":"Не удалось удалить участника.","Removing…":"Удаление…","Delete":"Удалить","Delete customer?":"Удалить клиента? Клиента со счетами удалить нельзя.","Deleting…":"Удаление…","Customer deleted.":"Клиент удалён.","Customer has invoices and cannot be deleted.":"У клиента есть счета — удаление невозможно.","Could not delete customer.":"Не удалось удалить клиента.","Could not load invitations.":"Не удалось загрузить приглашения.","Could not revoke invitation.":"Не удалось отозвать приглашение.","Invitation is no longer active.":"Приглашение уже не активно.","No invitations yet.":"Пока нет приглашений.","Loading invitations…":"Загрузка приглашений…","Invitation code copied.":"Код приглашения скопирован.","Clipboard access is unavailable. Select and copy the code manually.":"Буфер обмена недоступен. Выделите код и скопируйте его вручную.","View invoice":"Просмотр счёта","DOCUMENT PREVIEW":"ПРЕДПРОСМОТР ДОКУМЕНТА","Print / Save PDF":"Печать / Сохранить PDF","Invoice draft":"Черновик счёта","Draft document · not a payment confirmation":"Черновик документа · не подтверждение оплаты","Invoice reference":"Номер счёта","Issue date":"Дата создания","Due date":"Срок оплаты","Not specified":"Не указан","Bill to":"Кому выставлен","Description":"Описание","No description provided":"Описание не указано","Total due":"Итого к оплате","This is an unpaid draft for review only. No payment has been received or verified. Confirm payment separately before recording it as paid.":"Это неоплаченный черновик для ознакомления. Получение или подтверждение платежа не выполнялось. Проверяйте оплату отдельно, прежде чем отмечать счёт оплаченным.","Generated by THE BANKSTER":"Создано в THE BANKSTER","THE BANKSTER · BUSINESS":"THE BANKSTER · БИЗНЕС","TYPE / DATE":"ТИП / ДАТА","LINK":"ССЫЛКА"},"tt":{"EN":"English","RU":"Русский","TT":"Татарча","ZH":"中文","HI":"हिन्दी","ES":"Español","AR":"العربية","Personal account":"Шәхси хисап","Demo business":"Демо-бизнес","Private workspace":"Шәхси эш урыны","Business workspace":"Бизнес эш урыны","WORKSPACE":"ЭШ МӘЙДАНЫ","PERSONAL FINANCE":"ШӘХСИ ФИНАНСЛАР","BUSINESS FINANCE":"БИЗНЕС ФИНАНСЛАРЫ","Primary Account":"Төп хисап","Company Account":"Компания хисабы","DEMO MODE":"ДЕМО РЕЖИМЫ","Balances":"Баланслар","History":"Тарих","TOTAL WALLET ASSETS":"КАПЧЫКТАГЫ БАРЛЫК АКТИВЛАР","CONNECTED WALLET BALANCE · DEMO":"ТОТАШТЫРЫЛГАН КАПЧЫК БАЛАНСЫ · ДЕМО","Withdraw":"Чыгару","Top up":"Тулыландыру","Transfer":"Күчерү","Create invoice":"Хисап-фактура төзү","BUSINESS WORKSPACE":"БИЗНЕС ЭШ МӘЙДАНЫ","Company operations":"Компания эшләре","LOCAL DEMO":"ҖИРЛЕ ДЕМО","Backup ↓":"Күчермәне саклау ↓","Restore ↑":"Торгызу ↑","DRAFT INVOICES":"ХИСАП-ФАКТУРА ПРОЕКТЛАРЫ","CUSTOMERS":"КЛИЕНТЛАР","PAYMENT VOLUME":"ТҮЛӘҮ КҮЛӘМЕ","Saved in this browser":"Бу браузерда сакланган","Local demo records":"Җирле демо язмалары","No payment processor connected":"Түләү системасы тоташтырылмаган","My assets":"Минем активларым","Connected wallet":"Тоташтырылган капчык","Transactions":"Транзакцияләр","Wallet activity":"Капчык эшчәнлеге","Recent transactions":"Соңгы транзакцияләр","TON MAINNET":"TON ТӨП ЧЕЛТӘРЕ","ASSET":"АКТИВ","BALANCE":"БАЛАНС","PRICE":"БӘЯ","ALLOCATION":"ӨЛЕШ","All":"Барысы","Stablecoins":"Стейблкоиннар","Crypto":"Криптовалюта","Verified data only":"Тикшерелгән мәгълүмат кына","Refresh ↻":"Яңарту ↻","Refreshing…":"Яңартыла…","Loading wallet data":"Капчык мәгълүматы йөкләнә","No verified assets to display":"Күрсәтер өчен расланган активлар юк","Toncoin":"Тонкоин","Market price unavailable":"Базар бәясе юк","USD value unavailable":"USD бәясе юк","Unavailable":"Мөмкин түгел","Retry later":"Соңрак кабатлагыз","TYPE":"ТӨР","AMOUNT":"СУММА","DATE":"ДАТА","Outgoing":"Чыгыш","Incoming":"Керем","View ↗":"Карау ↗","Date unavailable":"Дата юк","Loading activity":"Эшчәнлек йөкләнә","No verified transactions":"Расланган транзакцияләр юк","Customers":"Клиентлар","Invoices":"Хисап-фактуралар","Customer name":"Клиент исеме","Email address":"Электрон почта","Company or person":"Компания яки шәхес","Add customer":"Клиент өстәү","Remove":"Бетерү","No customers added":"Клиентлар өстәлмәгән","Клиенты загружаются из серверной базы организации.":"Клиент өстәгез. Мәгълүмат бу браузерда гына саклана.","Export CSV ↓":"CSV чыгару ↓","DRAFTS ONLY":"ПРОЕКТЛАР ГЫНА","Customer":"Клиент","Choose customer":"Клиентны сайлагыз","Amount (USDT)":"Сумма (USDT)","Create draft":"Проект төзү","No draft invoices":"Хисап-фактура проектлары юк","Сначала добавьте клиента, затем создайте черновик в серверной базе.":"Башта клиент өстәгез, аннары проект төзегез.","NOT CONNECTED":"ТОТАШТЫРЫЛМАГАН","is not connected yet":"әле тоташтырылмаган","Analytics":"Аналитика","Cards":"Карталар","Activity":"Тарих","Team":"Команда","Settings":"Көйләүләр","Home":"Баш бит","Overview":"Гомуми күзәтү","Accounts":"Хисаплар","Wallet-connected TON interface. Funds remain in your wallet; outgoing transfers require your wallet approval.":"TON капчыгын карау гына. Кушымта акча сакламый һәм күчерми.","Guest account":"Кунак хисабы","Preview workspace":"Алдан карау эш урыны","Address copied":"Адрес күчерелде","Copy wallet address":"Капчык адресын күчерү","estimated portfolio value":"портфельнең якынча бәясе","Demo only — this is the connected wallet, not a company treasury.":"Демо гына — бу тоташтырылган капчык, компания казнасы түгел.","Loading verified on-chain balance…":"Блокчейнда расланган баланс йөкләнә…","Read-only data from TON mainnet.":"TON төп челтәреннән уку өчен генә мәгълүмат.","Connect a wallet to load your on-chain balance.":"Блокчейн балансын йөкләү өчен капчыкны тоташтырыгыз.","Not available in demo":"Демода мөмкин түгел","Invoice creation is not connected":"Хисап-фактура төзү тоташтырылмаган","TON · TON mainnet":"TON · TON төп челтәре","USDT · verified TON jetton":"USDT · расланган TON джеттоны","USDT · TON mainnet":"USDT · TON төп челтәре","No USDT held in this wallet":"Бу капчыкта USDT юк","Jetton data provider did not return a verified balance.":"Jetton мәгълүмат чыганагы расланган баланс бирмәде.","Could not load TON data.":"TON мәгълүматын йөкләп булмады.","No recent transactions returned by TON.":"TON соңгы транзакцияләрне кайтармады.","Connect a wallet to view on-chain activity.":"Блокчейн эшчәнлеген карау өчен капчыкны тоташтырыгыз.","THE BANKSTER":"THE BANKSTER","PRIVATE · BUSINESS · DIGITAL ASSETS":"ШӘХСИ · БИЗНЕС · ЦИФРЛЫ АКТИВЛАР","TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.":"TON балансы һәм эшчәнлеге төп челтәрдән килә; USD бәяләре ачык базар мәгълүматларыннан алына, тоткарланырга яки булмаска мөмкин.","USDT is recognized only by its verified master contract; other tokens are not yet integrated.":"USDT тикшерелгән мастер-контракт аша гына таныла; башка токеннар әле тоташтырылмаган.","Never share your recovery phrase or private keys.":"Килеш сүзен һәм шәхси ачкычларны беркемгә дә бирмәгез.","TON/USD pricing may use CoinGecko, Coinbase or Kraken.":"TON/USD бәясе CoinGecko, Coinbase яки Kraken аша алынырга мөмкин.","Business note preview":"Бу эш урыны — продуктны алдан карау. Клиентлар һәм хисап-фактура проектлары бу браузерда гына саклана. Ике исемлекне бер JSON файлында саклау өчен Backup, ә бу яки башка җайланмада йөкләү өчен Restore кулланыгыз. Сервер базасы һәм түләүләрне эшкәртү юк.","Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.":"Демо гына. Клиент мәгълүматлары бу браузерда саклана, серверга җибәрелми һәм команда белән уртаклашылмый.","Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.":"Проектлар гына. Хисап-фактура җибәрелми, түләү сылтамасы ясалмый һәм акча алынмый. Мәгълүмат бу браузерда кала.","Payment volume":"Түләү күләме","Cannot remove a customer with draft invoices. Remove or reassign their invoices first.":"Клиентның хисап-фактура проектлары бар икән, аны бетереп булмый. Башта бу проектларны бетерегез яки башка клиентка билгеләгез.","Connect a wallet to load supported assets.":"Активларны йөкләү өчен капчыкны тоташтырыгыз","Verified reporting will appear here when the required account and transaction data sources are connected.":"Кирәкле хисап һәм транзакция чыганаклары тоташкач, расланган хисаплар монда күренәчәк.","Card issuing and card transaction services are not integrated in this preview.":"Бу карауда карта чыгару һәм карта операцияләре тоташтырылмаган.","Business invoicing is not connected. No invoices can be created or paid here.":"Бизнес хисап-фактуралары тоташтырылмаган. Монда аларны төзеп яки түләп булмый.","Customer records and a secure business database have not been connected.":"Клиент язмалары һәм сакланган бизнес базасы тоташтырылмаган.","Business users, invitations and role permissions are not configured yet.":"Бизнес кулланучылары, чакырулар һәм роль рөхсәтләре әле көйләнмәгән.","Account preferences and security controls will be added when the authenticated account service is available.":"Хисап көйләүләре һәм иминлек идарәсе авторизация хезмәте тоташкач өстәләчәк.","estimated value":"якынча бәя","Draft":"Проект","ASSETS":"АКТИВЛАР","Connect Wallet":"Капчыкка тоташтыру","Language":"Тел","Wallet connected":"Капчык тоташтырылган","Account type":"Хисап төре","A customer with this email already exists.":"Бу email адресы белән клиент инде бар.","A customer with this name already exists. Use a unique name so draft invoices stay linked correctly.":"Бу исемдәге клиент инде бар. Черновик счетлар дөрес бәйләнсен өчен, кабатланмый торган исем кулланыгыз.","The local demo limit of 10,000 customers has been reached.":"Демо режимының 10 000 клиент чигенә җиттек.","The local demo limit of 10,000 draft invoices has been reached.":"Демо режимының 10 000 черновик счет чигенә җиттек.","Backup contains duplicate customer names, email addresses, or record IDs. Your current records were not changed.":"Резерв күчермәдә кабатланган клиент исемнәре, email адреслары яки ID табылды. Хәзерге язмалар үзгәртелмәде.","Invitations are not available yet.":"Чакырулар әлегә мөмкин түгел.","Invitation created":"Командага чакыру ясалды","Invitation accepted":"Чакыру кабул ителде","Invitation revoked":"Чакыру кире алынды","Organization invitations":"Оешма чакырулары","Revoked":"Кире алынган","Revoke":"Кире алу","Invitation revoked.":"Чакыру кире алынды.","Could not load invitations.":"Чакыруларны йөкләп булмады.","Could not revoke invitation.":"Чакыруны кире алып булмады.","Invitation is no longer active.":"Чакыру инде гамәлдә түгел.","No invitations yet.":"Әлегә чакырулар юк.","Loading invitations…":"Чакырулар йөкләнә…","Invitation code copied.":"Чакыру коды күчерелде.","Clipboard access is unavailable. Select and copy the code manually.":"Алмашу буферы мөмкин түгел. Кодны билгеләп, кулдан күчерегез.","TYPE / DATE":"ТӨР / ДАТА","LINK":"СЫЛТАМА"},"es":{"Personal account":"Cuenta personal","Demo business":"Empresa de demostración","Private workspace":"Espacio personal","Business workspace":"Espacio empresarial","WORKSPACE":"ESPACIO DE TRABAJO","PERSONAL FINANCE":"FINANZAS PERSONALES","BUSINESS FINANCE":"FINANZAS EMPRESARIALES","Primary Account":"Cuenta principal","Company Account":"Cuenta de empresa","DEMO MODE":"MODO DEMO","Balances":"Saldos","History":"Historial","TOTAL WALLET ASSETS":"ACTIVOS TOTALES DE LA BILLETERA","Withdraw":"Retirar","Top up":"Añadir fondos","Transfer":"Transferir","Create invoice":"Crear factura","BUSINESS WORKSPACE":"ESPACIO EMPRESARIAL","Company operations":"Operaciones de la empresa","LOCAL DEMO":"DEMO LOCAL","Backup ↓":"Copia de seguridad ↓","Restore ↑":"Restaurar ↑","DRAFT INVOICES":"FACTURAS BORRADOR","CUSTOMERS":"CLIENTES","PAYMENT VOLUME":"VOLUMEN DE PAGOS","Saved in this browser":"Guardado en este navegador","My assets":"Mis activos","Connected wallet":"Billetera conectada","Transactions":"Transacciones","Wallet activity":"Actividad de la billetera","Recent transactions":"Transacciones recientes","Customers":"Clientes","Invoices":"Facturas","Customer name":"Nombre del cliente","Email address":"Correo electrónico","Add customer":"Añadir cliente","Remove":"Eliminar","No customers added":"No hay clientes","Export CSV ↓":"Exportar CSV ↓","Customer":"Cliente","Choose customer":"Elegir cliente","Amount (USDT)":"Importe (USDT)","Create draft":"Crear borrador","No draft invoices":"No hay facturas borrador","Analytics":"Analítica","Cards":"Tarjetas","Activity":"Actividad","Team":"Equipo","Settings":"Ajustes","Home":"Inicio","Overview":"Resumen","Accounts":"Cuentas","Guest account":"Cuenta de invitado","Preview workspace":"Espacio de vista previa","Address copied":"Dirección copiada","Copy wallet address":"Copiar dirección de la billetera","estimated portfolio value":"valor estimado de la cartera","Demo only — this is the connected wallet, not a company treasury.":"Solo demostración: esta es la billetera conectada, no la tesorería de la empresa.","Loading verified on-chain balance…":"Cargando saldo verificado en cadena…","Read-only data from TON mainnet.":"Datos de solo lectura de la red principal de TON.","Connect a wallet to load your on-chain balance.":"Conecta una billetera para cargar tu saldo en cadena.","Not available in demo":"No disponible en la demo","Invoice creation is not connected":"La creación de facturas no está conectada","TON · TON mainnet":"TON · red principal de TON","USDT · verified TON jetton":"USDT · jetton TON verificado","USDT · TON mainnet":"USDT · red principal de TON","No USDT held in this wallet":"Esta billetera no contiene USDT","Jetton data provider did not return a verified balance.":"El proveedor de datos jetton no devolvió un saldo verificado.","Could not load TON data.":"No se pudieron cargar los datos de TON.","No recent transactions returned by TON.":"TON no devolvió transacciones recientes.","Connect a wallet to view on-chain activity.":"Conecta una billetera para ver la actividad en cadena.","THE BANKSTER":"THE BANKSTER","PRIVATE · BUSINESS · DIGITAL ASSETS":"PERSONAL · EMPRESAS · ACTIVOS DIGITALES","Wallet-connected TON interface. Funds remain in your wallet; outgoing transfers require your wallet approval.":"Vista previa de solo lectura de la billetera TON. Esta aplicación no custodia ni transfiere fondos.","TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.":"El saldo y la actividad de TON proceden de la red principal; las estimaciones en USD pueden retrasarse o no estar disponibles.","USDT is recognized only by its verified master contract; other tokens are not yet integrated.":"USDT solo se reconoce mediante su contrato maestro verificado; otros tokens aún no están integrados.","Never share your recovery phrase or private keys.":"Nunca compartas tu frase de recuperación ni tus claves privadas.","TON/USD pricing may use CoinGecko, Coinbase or Kraken.":"El precio TON/USD puede usar CoinGecko, Coinbase o Kraken.","Business note preview":"Este espacio es una vista previa. Los clientes y borradores se guardan solo en este navegador. Usa Backup para guardar ambas listas en un archivo JSON y Restore para cargarlas en este u otro dispositivo. No hay base de datos empresarial ni procesamiento de pagos.","Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.":"Solo demostración. Los datos de clientes se guardan en este navegador, no se suben a un servidor ni se comparten con un equipo.","Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.":"Solo borradores. No se envían facturas, no se generan enlaces de pago ni se cobran fondos. Los datos permanecen en este navegador.","Company or person":"Empresa o persona","Local demo records":"Registros de demostración locales","Payment volume":"Volumen de pagos","Cannot remove a customer with draft invoices. Remove or reassign their invoices first.":"No se puede eliminar un cliente con facturas borrador. Primero elimina o reasigna esas facturas.","Date unavailable":"Fecha no disponible","No payment processor connected":"No hay procesador de pagos conectado","All":"Todos","Stablecoins":"Monedas estables","Crypto":"Cripto","Verified data only":"Solo datos verificados","Toncoin":"Toncoin","Market price unavailable":"Precio de mercado no disponible","USD value unavailable":"Valor en USD no disponible","Unavailable":"No disponible","Retry later":"Inténtalo más tarde","Loading wallet data":"Cargando datos de la cartera","No verified assets to display":"No hay activos verificados","Connect a wallet to load supported assets.":"Conecta una cartera para cargar los activos compatibles.","Outgoing":"Enviado","Incoming":"Recibido","Loading activity":"Cargando actividad","No verified transactions":"No hay transacciones verificadas","TON MAINNET":"RED PRINCIPAL TON","Add a sample customer. Data stays in this browser only.":"Añade un cliente de ejemplo. Los datos permanecen solo en este navegador.","DRAFTS ONLY":"SOLO BORRADORES","Add a customer first, then create a local draft.":"Añade primero un cliente y después crea un borrador local.","NOT CONNECTED":"NO CONECTADO","is not connected yet":"aún no está conectado","Verified reporting will appear here when the required account and transaction data sources are connected.":"Los informes verificados aparecerán aquí cuando se conecten las fuentes de datos de cuenta y transacciones.","Card issuing and card transaction services are not integrated in this preview.":"La emisión de tarjetas y sus operaciones no están integradas en esta vista previa.","Business invoicing is not connected. No invoices can be created or paid here.":"La facturación empresarial no está conectada. Aquí no se pueden crear ni pagar facturas.","Customer records and a secure business database have not been connected.":"Los registros de clientes y la base de datos empresarial segura no están conectados.","Business users, invitations and role permissions are not configured yet.":"Los usuarios, invitaciones y permisos de roles empresariales aún no están configurados.","Account preferences and security controls will be added when the authenticated account service is available.":"Las preferencias de cuenta y los controles de seguridad se añadirán cuando esté disponible el servicio de autenticación.","Refreshing…":"Actualizando…","Refresh ↻":"Actualizar ↻","ASSET":"ACTIVO","BALANCE":"SALDO","PRICE":"PRECIO","ALLOCATION":"DISTRIBUCIÓN","TYPE":"TIPO","AMOUNT":"CANTIDAD","DATE":"FECHA","estimated value":"valor estimado","Draft":"Borrador","View ↗":"Ver ↗","ASSETS":"ACTIVOS","Connect Wallet":"Conectar cartera","Language":"Idioma","Wallet connected":"Cartera conectada","Account type":"Tipo de cuenta","A customer with this email already exists.":"Ya existe un cliente con este correo electrónico.","A customer with this name already exists. Use a unique name so draft invoices stay linked correctly.":"Ya existe un cliente con este nombre. Usa un nombre único para mantener correctamente vinculadas las facturas borrador.","The local demo limit of 10,000 customers has been reached.":"Se alcanzó el límite local de 10.000 clientes de la demo.","The local demo limit of 10,000 draft invoices has been reached.":"Se alcanzó el límite local de 10.000 facturas borrador de la demo.","Backup contains duplicate customer names, email addresses, or record IDs. Your current records were not changed.":"La copia de seguridad contiene nombres, correos o ID duplicados. Los registros actuales no se modificaron.","Invitations are not available yet.":"Las invitaciones aún no están disponibles.","Invitation created":"Invitación creada","Invitation accepted":"Invitación aceptada","Invitation revoked":"Invitación revocada","Organization invitations":"Invitaciones de la organización","Revoked":"Revocada","Revoke":"Revocar","Invitation revoked.":"Invitación revocada.","Could not load invitations.":"No se pudieron cargar las invitaciones.","Could not revoke invitation.":"No se pudo revocar la invitación.","Invitation is no longer active.":"La invitación ya no está activa.","No invitations yet.":"Aún no hay invitaciones.","Loading invitations…":"Cargando invitaciones…","Invitation code copied.":"Código de invitación copiado.","Clipboard access is unavailable. Select and copy the code manually.":"El portapapeles no está disponible. Selecciona y copia el código manualmente.","TYPE / DATE":"TIPO / FECHA","LINK":"ENLACE"},"hi":{"Personal account":"व्यक्तिगत खाता","Demo business":"डेमो व्यवसाय","Private workspace":"निजी कार्यक्षेत्र","Business workspace":"व्यावसायिक कार्यक्षेत्र","WORKSPACE":"कार्यक्षेत्र","PERSONAL FINANCE":"व्यक्तिगत वित्त","BUSINESS FINANCE":"व्यावसायिक वित्त","Primary Account":"मुख्य खाता","Company Account":"कंपनी खाता","DEMO MODE":"डेमो मोड","Balances":"शेष राशि","History":"इतिहास","TOTAL WALLET ASSETS":"कुल वॉलेट संपत्ति","Withdraw":"निकालें","Top up":"जमा करें","Transfer":"स्थानांतरित करें","Create invoice":"इनवॉइस बनाएँ","BUSINESS WORKSPACE":"व्यावसायिक कार्यक्षेत्र","Company operations":"कंपनी संचालन","LOCAL DEMO":"स्थानीय डेमो","Backup ↓":"बैकअप ↓","Restore ↑":"पुनर्स्थापित करें ↑","DRAFT INVOICES":"ड्राफ़्ट इनवॉइस","CUSTOMERS":"ग्राहक","PAYMENT VOLUME":"भुगतान मात्रा","Saved in this browser":"इस ब्राउज़र में सहेजा गया","My assets":"मेरी संपत्तियाँ","Connected wallet":"कनेक्ट किया गया वॉलेट","Transactions":"लेन-देन","Wallet activity":"वॉलेट गतिविधि","Recent transactions":"हाल के लेन-देन","Customers":"ग्राहक","Invoices":"इनवॉइस","Customer name":"ग्राहक का नाम","Email address":"ईमेल पता","Add customer":"ग्राहक जोड़ें","Remove":"हटाएँ","No customers added":"कोई ग्राहक नहीं","Export CSV ↓":"CSV निर्यात करें ↓","Customer":"ग्राहक","Choose customer":"ग्राहक चुनें","Amount (USDT)":"राशि (USDT)","Create draft":"ड्राफ़्ट बनाएँ","No draft invoices":"कोई ड्राफ़्ट इनवॉइस नहीं","Analytics":"विश्लेषण","Cards":"कार्ड","Activity":"गतिविधि","Team":"टीम","Settings":"सेटिंग्स","Home":"होम","Overview":"अवलोकन","Accounts":"खाते","Guest account":"अतिथि खाता","Preview workspace":"पूर्वावलोकन कार्यक्षेत्र","Address copied":"पता कॉपी किया गया","Copy wallet address":"वॉलेट पता कॉपी करें","estimated portfolio value":"पोर्टफोलियो का अनुमानित मूल्य","Demo only — this is the connected wallet, not a company treasury.":"केवल डेमो — यह जुड़ा हुआ वॉलेट है, कंपनी की निधि नहीं।","Loading verified on-chain balance…":"सत्यापित ऑन-चेन शेष लोड हो रहा है…","Read-only data from TON mainnet.":"TON मेननेट से केवल-पठन डेटा।","Connect a wallet to load your on-chain balance.":"ऑन-चेन शेष लोड करने के लिए वॉलेट कनेक्ट करें।","Not available in demo":"डेमो में उपलब्ध नहीं","Invoice creation is not connected":"इनवॉइस निर्माण कनेक्ट नहीं है","TON · TON mainnet":"TON · TON मेननेट","USDT · verified TON jetton":"USDT · सत्यापित TON जेटन","USDT · TON mainnet":"USDT · TON मेननेट","No USDT held in this wallet":"इस वॉलेट में USDT नहीं है","Jetton data provider did not return a verified balance.":"Jetton डेटा प्रदाता ने सत्यापित शेष नहीं दिया।","Could not load TON data.":"TON डेटा लोड नहीं हो सका।","No recent transactions returned by TON.":"TON ने हाल के लेन-देन नहीं लौटाए।","Connect a wallet to view on-chain activity.":"ऑन-चेन गतिविधि देखने के लिए वॉलेट कनेक्ट करें।","THE BANKSTER":"THE BANKSTER","PRIVATE · BUSINESS · DIGITAL ASSETS":"निजी · व्यवसाय · डिजिटल संपत्तियाँ","Wallet-connected TON interface. Funds remain in your wallet; outgoing transfers require your wallet approval.":"केवल-पठन TON वॉलेट पूर्वावलोकन। यह ऐप धन नहीं रखता या स्थानांतरित करता।","TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.":"TON शेष और गतिविधि मेननेट से आते हैं; USD अनुमान विलंबित या अनुपलब्ध हो सकते हैं।","USDT is recognized only by its verified master contract; other tokens are not yet integrated.":"USDT को केवल सत्यापित मास्टर कॉन्ट्रैक्ट से पहचाना जाता है; अन्य टोकन अभी समर्थित नहीं हैं।","Never share your recovery phrase or private keys.":"अपना रिकवरी वाक्यांश या निजी कुंजियाँ कभी साझा न करें।","TON/USD pricing may use CoinGecko, Coinbase or Kraken.":"TON/USD मूल्य के लिए CoinGecko, Coinbase या Kraken का उपयोग हो सकता है।","Business note preview":"यह कार्यक्षेत्र केवल पूर्वावलोकन है। ग्राहक और इनवॉइस ड्राफ़्ट केवल इस ब्राउज़र में संग्रहीत हैं। दोनों सूचियों को JSON फ़ाइल में सहेजने के लिए Backup और किसी डिवाइस पर लोड करने के लिए Restore का उपयोग करें। कोई सर्वर डेटाबेस या भुगतान प्रसंस्करण नहीं है।","Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.":"केवल डेमो। ग्राहक विवरण इसी ब्राउज़र में संग्रहीत हैं, सर्वर पर अपलोड या टीम के साथ साझा नहीं किए जाते।","Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.":"केवल ड्राफ़्ट। कोई इनवॉइस नहीं भेजा जाता, भुगतान लिंक नहीं बनता और धन एकत्र नहीं किया जाता। डेटा इसी ब्राउज़र में रहता है।","Company or person":"कंपनी या व्यक्ति","Local demo records":"स्थानीय डेमो रिकॉर्ड","Payment volume":"भुगतान मात्रा","Cannot remove a customer with draft invoices. Remove or reassign their invoices first.":"ड्राफ़्ट इनवॉइस वाले ग्राहक को हटाया नहीं जा सकता। पहले उन इनवॉइस को हटाएँ या पुनः असाइन करें।","Date unavailable":"तारीख उपलब्ध नहीं","No payment processor connected":"कोई भुगतान प्रोसेसर जुड़ा नहीं है","All":"सभी","Stablecoins":"स्टेबलकॉइन","Crypto":"क्रिप्टो","Verified data only":"केवल सत्यापित डेटा","Toncoin":"टोनकॉइन","Market price unavailable":"बाज़ार मूल्य उपलब्ध नहीं","USD value unavailable":"USD मूल्य उपलब्ध नहीं","Unavailable":"उपलब्ध नहीं","Retry later":"बाद में फिर कोशिश करें","Loading wallet data":"वॉलेट डेटा लोड हो रहा है","No verified assets to display":"कोई सत्यापित एसेट नहीं","Connect a wallet to load supported assets.":"समर्थित एसेट लोड करने के लिए वॉलेट कनेक्ट करें।","Outgoing":"भेजा गया","Incoming":"प्राप्त हुआ","Loading activity":"गतिविधि लोड हो रही है","No verified transactions":"कोई सत्यापित लेनदेन नहीं","TON MAINNET":"TON मेननेट","Add a sample customer. Data stays in this browser only.":"नमूना ग्राहक जोड़ें। डेटा केवल इसी ब्राउज़र में रहेगा।","DRAFTS ONLY":"केवल ड्राफ़्ट","Add a customer first, then create a local draft.":"पहले ग्राहक जोड़ें, फिर स्थानीय ड्राफ़्ट बनाएँ।","NOT CONNECTED":"कनेक्ट नहीं है","is not connected yet":"अभी कनेक्ट नहीं है","Verified reporting will appear here when the required account and transaction data sources are connected.":"ज़रूरी खाता और लेनदेन डेटा स्रोत जुड़ने पर सत्यापित रिपोर्ट यहाँ दिखेगी।","Card issuing and card transaction services are not integrated in this preview.":"इस प्रीव्यू में कार्ड जारी करने और कार्ड लेनदेन सेवाएँ शामिल नहीं हैं।","Business invoicing is not connected. No invoices can be created or paid here.":"व्यावसायिक इनवॉइस सेवा जुड़ी नहीं है। यहाँ इनवॉइस बनाए या चुकाए नहीं जा सकते।","Customer records and a secure business database have not been connected.":"ग्राहक रिकॉर्ड और सुरक्षित व्यावसायिक डेटाबेस जुड़ा नहीं है।","Business users, invitations and role permissions are not configured yet.":"व्यावसायिक उपयोगकर्ता, आमंत्रण और भूमिका अनुमतियाँ अभी सेट नहीं हैं।","Account preferences and security controls will be added when the authenticated account service is available.":"प्रमाणित खाता सेवा उपलब्ध होने पर खाता प्राथमिकताएँ और सुरक्षा नियंत्रण जोड़े जाएँगे।","Refreshing…":"रीफ़्रेश हो रहा है…","Refresh ↻":"रीफ़्रेश करें ↻","ASSET":"एसेट","BALANCE":"बैलेंस","PRICE":"कीमत","ALLOCATION":"हिस्सेदारी","TYPE":"प्रकार","AMOUNT":"राशि","DATE":"तारीख","estimated value":"अनुमानित मूल्य","Draft":"ड्राफ़्ट","View ↗":"देखें ↗","ASSETS":"एसेट","Connect Wallet":"वॉलेट कनेक्ट करें","Language":"भाषा","Wallet connected":"वॉलेट कनेक्ट है","Account type":"खाते का प्रकार","A customer with this email already exists.":"इस ईमेल वाला ग्राहक पहले से मौजूद है।","A customer with this name already exists. Use a unique name so draft invoices stay linked correctly.":"इस नाम का ग्राहक पहले से मौजूद है। ड्राफ़्ट इनवॉइस सही ग्राहक से जुड़े रहें, इसके लिए अलग नाम दें।","The local demo limit of 10,000 customers has been reached.":"स्थानीय डेमो में 10,000 ग्राहकों की सीमा पूरी हो गई है।","The local demo limit of 10,000 draft invoices has been reached.":"स्थानीय डेमो में 10,000 ड्राफ़्ट इनवॉइस की सीमा पूरी हो गई है।","Backup contains duplicate customer names, email addresses, or record IDs. Your current records were not changed.":"बैकअप में ग्राहक के दोहराए गए नाम, ईमेल या रिकॉर्ड ID हैं। मौजूदा रिकॉर्ड नहीं बदले गए।","Invitations are not available yet.":"निमंत्रण अभी उपलब्ध नहीं हैं।","Invitation created":"निमंत्रण बनाया गया","Invitation accepted":"निमंत्रण स्वीकार किया गया","Invitation revoked":"निमंत्रण रद्द किया गया","Organization invitations":"संगठन के निमंत्रण","Revoked":"रद्द किया गया","Revoke":"रद्द करें","Invitation revoked.":"निमंत्रण रद्द कर दिया गया।","Could not load invitations.":"निमंत्रण लोड नहीं हो सके।","Could not revoke invitation.":"निमंत्रण रद्द नहीं किया जा सका।","Invitation is no longer active.":"निमंत्रण अब सक्रिय नहीं है।","No invitations yet.":"अभी तक कोई निमंत्रण नहीं है।","Loading invitations…":"निमंत्रण लोड हो रहे हैं…","Invitation code copied.":"निमंत्रण कोड कॉपी हो गया।","Clipboard access is unavailable. Select and copy the code manually.":"क्लिपबोर्ड उपलब्ध नहीं है। कोड चुनकर मैन्युअल रूप से कॉपी करें।","Export audit CSV ↓":"Export audit CSV ↓","Audit export may include up to 1,000 recent events.":"Экспорт включает до 1 000 последних событий.","TYPE / DATE":"प्रकार / तारीख","LINK":"लिंक"},"zh":{"Personal account":"个人账户","Demo business":"演示企业","Private workspace":"个人工作区","Business workspace":"企业工作区","WORKSPACE":"工作区","PERSONAL FINANCE":"个人财务","BUSINESS FINANCE":"企业财务","Primary Account":"主账户","Company Account":"公司账户","DEMO MODE":"演示模式","Balances":"余额","History":"历史记录","TOTAL WALLET ASSETS":"钱包总资产","Withdraw":"提现","Top up":"充值","Transfer":"转账","Create invoice":"创建发票","BUSINESS WORKSPACE":"企业工作区","Company operations":"公司运营","LOCAL DEMO":"本地演示","Backup ↓":"备份 ↓","Restore ↑":"恢复 ↑","DRAFT INVOICES":"发票草稿","CUSTOMERS":"客户","PAYMENT VOLUME":"支付总额","Saved in this browser":"保存在此浏览器","My assets":"我的资产","Connected wallet":"已连接的钱包","Transactions":"交易","Wallet activity":"钱包活动","Recent transactions":"最近交易","Customers":"客户","Invoices":"发票","Customer name":"客户名称","Email address":"电子邮件","Add customer":"添加客户","Remove":"删除","No customers added":"暂无客户","Export CSV ↓":"导出 CSV ↓","Customer":"客户","Choose customer":"选择客户","Amount (USDT)":"金额 (USDT)","Create draft":"创建草稿","No draft invoices":"暂无发票草稿","Analytics":"分析","Cards":"卡片","Activity":"活动","Team":"团队","Settings":"设置","Home":"首页","Overview":"概览","Accounts":"账户","Guest account":"访客账户","Preview workspace":"预览工作区","Address copied":"地址已复制","Copy wallet address":"复制钱包地址","estimated portfolio value":"投资组合估值","Demo only — this is the connected wallet, not a company treasury.":"仅供演示——这是已连接的钱包，不是公司资金库。","Loading verified on-chain balance…":"正在加载已验证的链上余额…","Read-only data from TON mainnet.":"来自 TON 主网的只读数据。","Connect a wallet to load your on-chain balance.":"连接钱包以加载链上余额。","Not available in demo":"演示版中不可用","Invoice creation is not connected":"发票创建功能尚未连接","TON · TON mainnet":"TON · TON 主网","USDT · verified TON jetton":"USDT · 已验证的 TON Jetton","USDT · TON mainnet":"USDT · TON 主网","No USDT held in this wallet":"此钱包中没有 USDT","Jetton data provider did not return a verified balance.":"Jetton 数据提供方未返回已验证余额。","Could not load TON data.":"无法加载 TON 数据。","No recent transactions returned by TON.":"TON 未返回近期交易。","Connect a wallet to view on-chain activity.":"连接钱包以查看链上活动。","THE BANKSTER":"THE BANKSTER","PRIVATE · BUSINESS · DIGITAL ASSETS":"个人 · 企业 · 数字资产","Wallet-connected TON interface. Funds remain in your wallet; outgoing transfers require your wallet approval.":"TON 钱包只读预览。本应用不持有或转移资金。","TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.":"TON 余额和活动来自 TON 主网；美元估值可能延迟或不可用。","USDT is recognized only by its verified master contract; other tokens are not yet integrated.":"USDT 仅通过已验证的主合约识别；其他代币尚未集成。","Never share your recovery phrase or private keys.":"切勿分享助记词或私钥。","TON/USD pricing may use CoinGecko, Coinbase or Kraken.":"TON/USD 价格可能来自 CoinGecko、Coinbase 或 Kraken。","Business note preview":"此工作区仅为产品预览。客户记录和发票草稿仅保存在此浏览器中。使用 Backup 将两份列表保存为一个 JSON 文件，再用 Restore 在此设备或其他设备上导入。未连接企业后端或支付处理。","Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.":"仅供演示。客户信息保存在此浏览器中，不会上传到服务器或与团队共享。","Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.":"仅为草稿。不会发送发票、生成付款链接或收取资金。数据保留在此浏览器中。","Company or person":"公司或个人","Local demo records":"本地演示记录","Payment volume":"支付总额","Cannot remove a customer with draft invoices. Remove or reassign their invoices first.":"客户仍有关联的发票草稿，无法删除。请先删除或重新分配这些发票。","Date unavailable":"日期不可用","No payment processor connected":"未连接支付处理服务","All":"全部","Stablecoins":"稳定币","Crypto":"加密货币","Verified data only":"仅显示已验证数据","Toncoin":"Toncoin","Market price unavailable":"市场价格不可用","USD value unavailable":"美元估值不可用","Unavailable":"不可用","Retry later":"请稍后重试","Loading wallet data":"正在加载钱包数据","No verified assets to display":"没有已验证的资产","Connect a wallet to load supported assets.":"连接钱包以加载支持的资产。","Outgoing":"转出","Incoming":"转入","Loading activity":"正在加载活动","No verified transactions":"没有已验证的交易","TON MAINNET":"TON 主网","Add a sample customer. Data stays in this browser only.":"添加示例客户。数据仅保存在此浏览器中。","DRAFTS ONLY":"仅草稿","Add a customer first, then create a local draft.":"请先添加客户，再创建本地草稿。","NOT CONNECTED":"未连接","is not connected yet":"尚未连接","Verified reporting will appear here when the required account and transaction data sources are connected.":"连接所需账户和交易数据源后，已验证的报表将在此显示。","Card issuing and card transaction services are not integrated in this preview.":"此预览版尚未集成发卡和银行卡交易服务。","Business invoicing is not connected. No invoices can be created or paid here.":"尚未连接企业开票服务。此处无法创建或支付发票。","Customer records and a secure business database have not been connected.":"尚未连接客户记录和安全的企业数据库。","Business users, invitations and role permissions are not configured yet.":"尚未配置企业用户、邀请和角色权限。","Account preferences and security controls will be added when the authenticated account service is available.":"身份验证账户服务可用后，将添加账户偏好设置和安全控制。","Refreshing…":"正在刷新…","Refresh ↻":"刷新 ↻","ASSET":"资产","BALANCE":"余额","PRICE":"价格","ALLOCATION":"占比","TYPE":"类型","AMOUNT":"金额","DATE":"日期","estimated value":"预估价值","Draft":"草稿","View ↗":"查看 ↗","ASSETS":"资产","Connect Wallet":"连接钱包","Language":"语言","Wallet connected":"钱包已连接","Account type":"账户类型","A customer with this email already exists.":"已存在使用此电子邮件地址的客户。","A customer with this name already exists. Use a unique name so draft invoices stay linked correctly.":"已存在同名客户。请使用唯一名称，以确保草稿发票正确关联。","The local demo limit of 10,000 customers has been reached.":"已达到本地演示版 10,000 位客户的上限。","The local demo limit of 10,000 draft invoices has been reached.":"已达到本地演示版 10,000 张草稿发票的上限。","Backup contains duplicate customer names, email addresses, or record IDs. Your current records were not changed.":"备份中存在重复的客户名称、电子邮件地址或记录 ID。当前记录未更改。","Invitations are not available yet.":"邀请功能暂不可用。","Invitation created":"邀请已创建","Invitation accepted":"邀请已接受","Invitation revoked":"邀请已撤销","Organization invitations":"组织邀请","Revoked":"已撤销","Revoke":"撤销","Invitation revoked.":"邀请已撤销。","Could not load invitations.":"无法加载邀请。","Could not revoke invitation.":"无法撤销邀请。","Invitation is no longer active.":"该邀请已不再有效。","No invitations yet.":"暂无邀请。","Loading invitations…":"正在加载邀请…","Invitation code copied.":"邀请代码已复制。","Clipboard access is unavailable. Select and copy the code manually.":"剪贴板不可用。请选中代码并手动复制。","TYPE / DATE":"类型 / 日期","LINK":"链接"},"ar":{"Personal account":"الحساب الشخصي","Demo business":"شركة تجريبية","Private workspace":"مساحة خاصة","Business workspace":"مساحة العمل التجارية","WORKSPACE":"مساحة العمل","PERSONAL FINANCE":"التمويل الشخصي","BUSINESS FINANCE":"تمويل الأعمال","Primary Account":"الحساب الرئيسي","Company Account":"حساب الشركة","DEMO MODE":"الوضع التجريبي","Balances":"الأرصدة","History":"السجل","TOTAL WALLET ASSETS":"إجمالي أصول المحفظة","Withdraw":"سحب","Top up":"إيداع","Transfer":"تحويل","Create invoice":"إنشاء فاتورة","BUSINESS WORKSPACE":"مساحة العمل التجارية","Company operations":"عمليات الشركة","LOCAL DEMO":"عرض محلي","Backup ↓":"نسخ احتياطي ↓","Restore ↑":"استعادة ↑","DRAFT INVOICES":"مسودات الفواتير","CUSTOMERS":"العملاء","PAYMENT VOLUME":"حجم المدفوعات","Saved in this browser":"محفوظ في هذا المتصفح","My assets":"أصولي","Connected wallet":"المحفظة المتصلة","Transactions":"المعاملات","Wallet activity":"نشاط المحفظة","Recent transactions":"المعاملات الأخيرة","Customers":"العملاء","Invoices":"الفواتير","Customer name":"اسم العميل","Email address":"البريد الإلكتروني","Add customer":"إضافة عميل","Remove":"إزالة","No customers added":"لا يوجد عملاء","Export CSV ↓":"تصدير CSV ↓","Customer":"العميل","Choose customer":"اختر العميل","Amount (USDT)":"المبلغ (USDT)","Create draft":"إنشاء مسودة","No draft invoices":"لا توجد مسودات فواتير","Analytics":"التحليلات","Cards":"البطاقات","Activity":"النشاط","Team":"الفريق","Settings":"الإعدادات","Home":"الرئيسية","Overview":"نظرة عامة","Accounts":"الحسابات","Guest account":"حساب ضيف","Preview workspace":"مساحة المعاينة","Address copied":"تم نسخ العنوان","Copy wallet address":"نسخ عنوان المحفظة","estimated portfolio value":"القيمة التقديرية للمحفظة","Demo only — this is the connected wallet, not a company treasury.":"للعرض فقط — هذه المحفظة المتصلة وليست خزينة الشركة.","Loading verified on-chain balance…":"جارٍ تحميل الرصيد الموثق على السلسلة…","Read-only data from TON mainnet.":"بيانات للقراءة فقط من شبكة TON الرئيسية.","Connect a wallet to load your on-chain balance.":"قم بتوصيل محفظة لتحميل رصيدك على السلسلة.","Not available in demo":"غير متاح في النسخة التجريبية","Invoice creation is not connected":"إنشاء الفواتير غير متصل","TON · TON mainnet":"TON · شبكة TON الرئيسية","USDT · verified TON jetton":"USDT · رمز TON موثق","USDT · TON mainnet":"USDT · شبكة TON الرئيسية","No USDT held in this wallet":"لا توجد USDT في هذه المحفظة","Jetton data provider did not return a verified balance.":"لم يُرجع مزود بيانات Jetton رصيدًا موثقًا.","Could not load TON data.":"تعذر تحميل بيانات TON.","No recent transactions returned by TON.":"لم تُرجع TON معاملات حديثة.","Connect a wallet to view on-chain activity.":"قم بتوصيل محفظة لعرض النشاط على السلسلة.","THE BANKSTER":"THE BANKSTER","PRIVATE · BUSINESS · DIGITAL ASSETS":"شخصي · أعمال · أصول رقمية","Wallet-connected TON interface. Funds remain in your wallet; outgoing transfers require your wallet approval.":"معاينة محفظة TON للقراءة فقط. لا يحتفظ هذا التطبيق بالأموال ولا يحولها.","TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.":"يأتي رصيد TON ونشاطه من الشبكة الرئيسية؛ وقد تتأخر تقديرات الدولار أو لا تتوفر.","USDT is recognized only by its verified master contract; other tokens are not yet integrated.":"يتم التعرف على USDT عبر العقد الرئيسي الموثق فقط؛ الرموز الأخرى غير مدمجة بعد.","Never share your recovery phrase or private keys.":"لا تشارك عبارة الاسترداد أو المفاتيح الخاصة أبدًا.","TON/USD pricing may use CoinGecko, Coinbase or Kraken.":"قد يستخدم تسعير TON/USD خدمات CoinGecko أو Coinbase أو Kraken.","Business note preview":"مساحة العمل هذه معاينة للمنتج. تُحفظ بيانات العملاء ومسودات الفواتير في هذا المتصفح فقط. استخدم Backup لحفظ القائمتين في ملف JSON واحد وRestore لتحميله على هذا الجهاز أو جهاز آخر. لا توجد قاعدة بيانات أعمال أو معالجة مدفوعات.","Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.":"للعرض فقط. تُخزن بيانات العملاء في هذا المتصفح ولا تُرفع إلى خادم أو تُشارك مع فريق.","Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.":"مسودات فقط. لا تُرسل أي فاتورة ولا يتم إنشاء رابط دفع أو تحصيل أموال. تبقى البيانات في هذا المتصفح.","Company or person":"شركة أو شخص","Local demo records":"سجلات تجريبية محلية","Payment volume":"حجم المدفوعات","Cannot remove a customer with draft invoices. Remove or reassign their invoices first.":"لا يمكن حذف عميل لديه مسودات فواتير. احذف هذه الفواتير أو أعد تعيينها أولاً.","Date unavailable":"التاريخ غير متاح","No payment processor connected":"لا توجد خدمة معالجة مدفوعات متصلة","All":"الكل","Stablecoins":"عملات مستقرة","Crypto":"عملات رقمية","Verified data only":"البيانات الموثقة فقط","Toncoin":"تونكوين","Market price unavailable":"سعر السوق غير متاح","USD value unavailable":"القيمة بالدولار غير متاحة","Unavailable":"غير متاح","Retry later":"حاول مرة أخرى لاحقًا","Loading wallet data":"جارٍ تحميل بيانات المحفظة","No verified assets to display":"لا توجد أصول موثقة","Connect a wallet to load supported assets.":"اربط محفظة لتحميل الأصول المدعومة.","Outgoing":"صادر","Incoming":"وارد","Loading activity":"جارٍ تحميل النشاط","No verified transactions":"لا توجد معاملات موثقة","TON MAINNET":"شبكة TON الرئيسية","Add a sample customer. Data stays in this browser only.":"أضف عميلًا تجريبيًا. تبقى البيانات في هذا المتصفح فقط.","DRAFTS ONLY":"مسودات فقط","Add a customer first, then create a local draft.":"أضف عميلًا أولًا، ثم أنشئ مسودة محلية.","NOT CONNECTED":"غير متصل","is not connected yet":"غير متصل بعد","Verified reporting will appear here when the required account and transaction data sources are connected.":"ستظهر التقارير الموثقة هنا عند ربط مصادر بيانات الحساب والمعاملات المطلوبة.","Card issuing and card transaction services are not integrated in this preview.":"إصدار البطاقات وخدمات معاملات البطاقات غير مدمجة في هذه المعاينة.","Business invoicing is not connected. No invoices can be created or paid here.":"الفوترة التجارية غير متصلة. لا يمكن إنشاء الفواتير أو دفعها هنا.","Customer records and a secure business database have not been connected.":"لم يتم ربط سجلات العملاء أو قاعدة بيانات أعمال آمنة.","Business users, invitations and role permissions are not configured yet.":"لم يتم إعداد مستخدمي الأعمال والدعوات وأذونات الأدوار بعد.","Account preferences and security controls will be added when the authenticated account service is available.":"ستُضاف تفضيلات الحساب وضوابط الأمان عند توفر خدمة الحساب الموثّق.","Refreshing…":"جارٍ التحديث…","Refresh ↻":"تحديث ↻","ASSET":"الأصل","BALANCE":"الرصيد","PRICE":"السعر","ALLOCATION":"التوزيع","TYPE":"النوع","AMOUNT":"المبلغ","DATE":"التاريخ","estimated value":"القيمة التقديرية","Draft":"مسودة","View ↗":"عرض ↗","ASSETS":"الأصول","Connect Wallet":"ربط المحفظة","Language":"اللغة","Wallet connected":"المحفظة متصلة","Account type":"نوع الحساب","A customer with this email already exists.":"يوجد عميل بهذا البريد الإلكتروني بالفعل.","A customer with this name already exists. Use a unique name so draft invoices stay linked correctly.":"يوجد عميل بهذا الاسم بالفعل. استخدم اسمًا فريدًا لضمان ارتباط مسودات الفواتير بالعميل الصحيح.","The local demo limit of 10,000 customers has been reached.":"تم بلوغ الحد المحلي البالغ 10,000 عميل في النسخة التجريبية.","The local demo limit of 10,000 draft invoices has been reached.":"تم بلوغ الحد المحلي البالغ 10,000 مسودة فاتورة في النسخة التجريبية.","Backup contains duplicate customer names, email addresses, or record IDs. Your current records were not changed.":"تحتوي النسخة الاحتياطية على أسماء عملاء أو عناوين بريد أو معرّفات سجلات مكررة. لم تتغير سجلاتك الحالية.","Invitations are not available yet.":"الدعوات غير متاحة بعد。","Invitation created":"تم إنشاء الدعوة","Invitation accepted":"تم قبول الدعوة","Invitation revoked":"تم إلغاء الدعوة","Organization invitations":"دعوات المؤسسة","Revoked":"ملغاة","Revoke":"إلغاء","Invitation revoked.":"تم إلغاء الدعوة.","Could not load invitations.":"تعذر تحميل الدعوات.","Could not revoke invitation.":"تعذر إلغاء الدعوة.","Invitation is no longer active.":"لم تعد الدعوة نشطة.","No invitations yet.":"لا توجد دعوات بعد.","Loading invitations…":"جارٍ تحميل الدعوات…","Invitation code copied.":"تم نسخ رمز الدعوة.","Clipboard access is unavailable. Select and copy the code manually.":"الحافظة غير متاحة. حدّد الرمز وانسخه يدويًا.","TYPE / DATE":"النوع / التاريخ","LINK":"الرابط"}};


const REPLICA_MESSAGES: Record<string, [string, string]> = {
  busy: ["Сравниваем записи…", "Comparing records…"],
  match: ["Проверенные записи организации совпадают. Хранилище не изменено.", "Checked organization records match. Storage unchanged."],
  replica_mismatch: ["Данные различаются. Хранилище не изменено.", "Records differ. Storage unchanged."],
  replica_not_ready: ["Для этой организации нет завершённой копии в Telegram. Рабочие данные остаются в Neon.", "This organization has no completed Telegram copy. Neon remains the active database."],
  owner_required: ["Сверка доступна только текущему владельцу организации.", "Only the current organization owner can compare records."],
  replica_session_rejected: ["Сессия истекла или не принята. Откройте приложение заново из Telegram.", "The session expired or was rejected. Open the app again in Telegram."],
  replica_source_too_large: ["Организация слишком большая для этой проверки. Хранилище не изменено.", "This organization is too large for this check. Storage is unchanged."],
  replica_source_unavailable: ["Не удалось прочитать данные Neon. Хранилище не изменено. · DB_SOURCE", "Could not read Neon data. Storage is unchanged. · DB_SOURCE"],
  replica_export_not_deployed: ["Сервер Neon ещё не поддерживает сверку. · DB_EXPORT", "The Neon service does not yet support comparison. · DB_EXPORT"],
  replica_verification_unavailable: ["Сервис не смог выполнить сверку. Хранилище не изменено. · DB_VERIFY", "The service could not compare records. Storage is unchanged. · DB_VERIFY"],
  sqlite_already_active: ["Telegram уже используется как основное хранилище; эта сверка недоступна.", "Telegram is already the active database; this comparison is unavailable."],
  retry_later: ["Сверку можно запускать раз в 30 секунд. Повторите позже.", "The check can run once every 30 seconds. Try again later."],
  error: ["Не удалось получить результат сверки. Хранилище не изменено. · DB_CHECK", "Could not get the comparison result. Storage is unchanged. · DB_CHECK"]
};

export default function Home() {
  const connectedAddress = useTonAddress();
  const [tonConnectUI] = useTonConnectUI();
  const mainnet = tonConnectUI.account?.chain === "-239";
  const address = mainnet ? connectedAddress : "";
  const rawAddress = mainnet ? tonConnectUI.account?.address ?? "" : "";
  const [mode, setMode] = useState<Mode>("personal");
  const [language, setLanguage] = useState<Language>("en");
  const [languageLoaded, setLanguageLoaded] = useState(false);
  const [telegramUserId, setTelegramUserId] = useState<number | null>(null);
  const [startingGateway, setStartingGateway] = useState(false);
  const [authWarning, setAuthWarning] = useState<AuthWarning | null>(null);
  const telegramAuthWarning = authWarningText(language, authWarning);
  const [telegramAuthRetryKey, setTelegramAuthRetryKey] = useState(0);
  const t = (value: string) => TRANSLATIONS[language][value] ?? value;
  const locale = ({ en: "en-US", zh: "zh-CN", hi: "hi-IN", es: "es-ES", ar: "ar", ru: "ru-RU", tt: "tt-RU" } as Record<Language, string>)[language];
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
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const [active, setActive] = useState("Accounts");
  const [copied, setCopied] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendRecipient, setSendRecipient] = useState("");
  const [sendAmount, setSendAmount] = useState("");
  const [sendBusy, setSendBusy] = useState(false);
  const sendInFlight = useRef(false);
  const [sendMessage, setSendMessage] = useState("");
  const [assetFilter, setAssetFilter] = useState<"All" | "Stablecoins" | "Crypto">("All");
  const showTonAsset = assetFilter !== "Stablecoins";
  const showUsdtAsset = assetFilter !== "Crypto";
  const [walletSnapshot, setTonAccount] = useState<{ address: string; data: TonAccount } | null>(null);
  const tonAccount = walletSnapshot?.address === address ? walletSnapshot.data : null;
  const [tonError, setTonError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [tonLoading, setTonLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [demoCustomers, setDemoCustomers] = useState<DemoCustomer[]>([]);
  const [demoInvoices, setDemoInvoices] = useState<DemoInvoice[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [needsOrganization, setNeedsOrganization] = useState(false);
  const [workspaceCreating, setWorkspaceCreating] = useState(false);
  const workspaceCreateInFlight = useRef(false);
  const [workspaceCreateError, setWorkspaceCreateError] = useState("");
  const [b2bSaving, setB2bSaving] = useState(false);
  const [invoiceVoidingId, setInvoiceVoidingId] = useState<string | null>(null);
  const [comparison, setComparison] = useState<{ org: string; state: string } | null>(null);
  async function checkReplica(org: string) {
    setComparison({ org, state: "busy" });
    try {
      const res = await banksterApiFetch("/api/b2b/migrate", { method: "POST", body: JSON.stringify({ organizationId: org, verifyOnly: true }) });
      const data = await res.json();
      const matches = res.ok && data.matches === true && data.organizationId === org;
      const code = data?.error;
      const state = matches ? "match" :
        data?.diagnostic?.status === 401 ? "replica_session_rejected" :
        !res.ok && typeof code === "string" && code !== "match" && code !== "busy" && Object.hasOwn(REPLICA_MESSAGES, code) ? code : "error";
      setComparison({ org, state });
    } catch { setComparison({ org, state: "error" }); }
  }
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [organizations, setOrganizations] = useState<UserOrganization[]>([]);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState<string | null>(null);
  const [workspaceWarning, setStorageWarning] = useState("");
  const storageWarning = telegramUserId ? workspaceWarning : telegramAuthWarning;
  const [backupMessage, setBackupMessage] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [invoiceCustomer, setInvoiceCustomer] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState("");
  const [invoiceCurrency, setInvoiceCurrency] = useState<"USDT" | "TON">("USDT");
  const [invoiceDescription, setInvoiceDescription] = useState("");
  const [invoiceDueDate, setInvoiceDueDate] = useState("");
  const [invoiceFilter, setInvoiceFilter] = useState<InvoiceFilter>("all");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const selectedInvoice = selectedInvoiceId ? demoInvoices.find((invoice) => invoice.id === selectedInvoiceId) ?? null : null;
  const selectedInvoiceCustomer = selectedInvoice ? demoCustomers.find((customer) => customer.id === selectedInvoice.customerId) ?? null : null;
  const [auditEvents, setAuditEvents] = useState<OrganizationAuditEvent[]>([]);
  const [auditFilter, setAuditFilter] = useState<"all" | "customers" | "invoices" | "team">("all");
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [organizationMembers, setOrganizationMembers] = useState<OrganizationMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState("");
  const [memberRoleDrafts, setMemberRoleDrafts] = useState<Record<string, "admin" | "accountant" | "viewer">>({});
  const [memberSavingId, setMemberSavingId] = useState<string | null>(null);
  const [memberRemovingId, setMemberRemovingId] = useState<string | null>(null);
  const [memberTransferId, setMemberTransferId] = useState<string | null>(null);
  const [customerDeletingId, setCustomerDeletingId] = useState<string | null>(null);
  const [memberMessage, setMemberMessage] = useState("");
  const uncertainTransfer = useRef<string | null>(null);
  const [invitationRole, setInvitationRole] = useState<"admin" | "accountant" | "viewer">("viewer");
  const [issuedInvitation, setIssuedInvitation] = useState<{id: string; token: string} | null>(null);
  const invitationToken = issuedInvitation?.token;
  const [invitationBusy, setInvitationBusy] = useState(false);
  const [invitationRefresh, setInvitationRefresh] = useState(0);
  const [invitationListFailed, setInvitationListFailed] = useState(false);
  const [invitationMessage, setInvitationMessage] = useState("");
  const [teamInvitations, setTeamInvitations] = useState<OrganizationInvitation[]>([]);
  const [invitationsLoading, setInvitationsLoading] = useState(false);
  const [revokingInvitationId, setRevokingInvitationId] = useState<string | null>(null);
  const [acceptToken, setAcceptToken] = useState("");
  const [acceptBusy, setAcceptBusy] = useState(false);
  const [workspaceReloadKey, setWorkspaceReloadKey] = useState(0);
  const workspaceEpochRef = useRef(0);
  const workspaceTelegramUserRef = useRef<number | null>(null);
  const revokedWorkspaceUserRef = useRef<number | null>(null);

  const currentOrganization = organizations.find((organization) => organization.organizationId === organizationId);
  const currentOrganizationRole = currentOrganization?.role;
  const roleLabel = (role: UserOrganization["role"]) => t(({ owner: "Owner", admin: "Administrator", accountant: "Accountant", viewer: "Viewer" } as const)[role]);
  const canManageCustomers = currentOrganizationRole === "owner" || currentOrganizationRole === "admin";
  const canManageInvoices = canManageCustomers || currentOrganizationRole === "accountant";
  const limitedLists = demoCustomers.length >= 500 || demoInvoices.length >= 500 || demoInvoices.some(invoice => !demoCustomers.some(customer => customer.id === invoice.customerId));
  const listNotice = limitedLists && <p className="business-note" role="status">{language === "ru" ? "Возможно, загружены не все данные. Сервер возвращает до 500 последних клиентов и 500 последних счетов. Итоги и экспорт относятся только к загруженным записям." : "Some data may be missing. The server returns up to 500 recent customers and 500 recent invoices. Totals and exports cover loaded records only."}</p>;
  const draftInvoices = demoInvoices.filter((invoice) => invoice.status === "Draft");
  const voidInvoices = demoInvoices.filter((invoice) => invoice.status === "Void");
  const overdueInvoices = draftInvoices.filter((invoice) => isOverdueInvoice(invoice.dueDate, invoice.status, new Date()));
  const filteredInvoices = demoInvoices.filter((invoice) => invoiceFilter === "all" ||
    (invoiceFilter === "draft" && invoice.status === "Draft") ||
    (invoiceFilter === "void" && invoice.status === "Void") ||
    (invoiceFilter === "overdue" && isOverdueInvoice(invoice.dueDate, invoice.status, new Date())));
  const filteredAuditEvents = auditEvents.filter((event) => auditFilter === "all" ||
    (auditFilter === "customers" && event.eventType.startsWith("customer.")) ||
    (auditFilter === "invoices" && event.eventType.startsWith("invoice.")) ||
    (auditFilter === "team" && (event.eventType.startsWith("member.") || event.eventType === "organization.ownership_transferred")));
  const draftUsdtValue = sumInvoiceAmounts(demoInvoices, "USDT");
  const draftTonValue = sumInvoiceAmounts(demoInvoices, "TON");


  useEffect(() => {
    const controller = new AbortController();
    const previousTelegramUserId = workspaceTelegramUserRef.current;
    const accountChanged = previousTelegramUserId !== telegramUserId;
    workspaceTelegramUserRef.current = telegramUserId;
    const requestedOrganizationId = accountChanged ? null : selectedOrganizationId;
    if (accountChanged) {
      revokedWorkspaceUserRef.current = null;
      setSelectedOrganizationId(null);
    }
    const workspaceEpoch = ++workspaceEpochRef.current;
    async function loadBusinessWorkspace() {
      setStorageReady(false);
      setNeedsOrganization(false);
      setWorkspaceCreateError("");
      setStorageWarning("");
      setBackupMessage("");
      setB2bSaving(false);
      setEditingCustomerId(null);
      setCustomerDeletingId(null);
      setSelectedInvoiceId(null);
      setMemberTransferId(null);
      setMemberRemovingId(null);
      setInvitationRole("viewer");
      setCustomerName("");
      setCustomerEmail("");
      setInvoiceCustomer("");
      setInvoiceAmount("");
      setInvoiceCurrency("USDT");
      setInvoiceDescription("");
      setInvoiceDueDate("");
      setOrganizationId(null);
      setDemoCustomers([]);
      setDemoInvoices([]);
      setAuditEvents([]);
      setAuditFilter("all");
      setAuditError("");
      setAuditLoading(false);
      setOrganizationMembers([]);
      setMemberRoleDrafts({});
      setMembersError("");
      setMembersLoading(false);
      setMemberMessage(uncertainTransfer.current ?? "");
      uncertainTransfer.current = null;
      setMemberSavingId(null);
      setInvoiceVoidingId(null);
      setInvitationBusy(false);
      setAcceptBusy(false);
      setIssuedInvitation(null);
      setTeamInvitations([]);
      setInvitationsLoading(false);
      setInvitationListFailed(false);
      setRevokingInvitationId(null);
      setAcceptToken("");
      setInvitationMessage("");
      if (!telegramUserId) {
        revokedWorkspaceUserRef.current = null;
        setOrganizationId(null);
        setOrganizations([]);
        setDemoCustomers([]);
        setDemoInvoices([]);
        return;
      }
      if (mode !== "business") return;
      if (revokedWorkspaceUserRef.current === telegramUserId) {
        setStorageWarning("Доступ к предыдущей организации отозван. Примите новое приглашение, чтобы продолжить.");
        return;
      }
      try {
        const organizationsResponse = await banksterApiFetch("/api/b2b/organizations", {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        });
        const organizationsPayload = await organizationsResponse.json();
        if (controller.signal.aborted || workspaceEpochRef.current !== workspaceEpoch) return;
        if (!organizationsResponse.ok || !Array.isArray(organizationsPayload.data)) {
          const reason = typeof organizationsPayload.error === "string" ? organizationsPayload.error : "invalid_response";
          throw new Error(`Не удалось загрузить список организаций: ${reason} · HTTP ${organizationsResponse.status}.`);
        }
        const availableOrganizations = organizationsPayload.data as UserOrganization[];
        setOrganizations(availableOrganizations);
        if (requestedOrganizationId && !availableOrganizations.some((item) => item.organizationId === requestedOrganizationId)) {
          if (availableOrganizations.length > 0) {
            setSelectedOrganizationId(availableOrganizations[0].organizationId);
          } else {
            revokedWorkspaceUserRef.current = telegramUserId;
            setStorageWarning("Доступ к предыдущей организации отозван. Примите новое приглашение, чтобы продолжить.");
          }
          return;
        }
        if (availableOrganizations.length === 0) {
          setNeedsOrganization(true);
          return;
        }
        const workspaceId = requestedOrganizationId ?? availableOrganizations[0].organizationId;
        const workspaceResponse = await banksterApiFetch(`/api/b2b/workspace?organizationId=${encodeURIComponent(workspaceId)}`, {
          method: "GET", credentials: "same-origin", cache: "no-store", signal: controller.signal
        });
        const workspaceData = await workspaceResponse.json();
        if (controller.signal.aborted || workspaceEpochRef.current !== workspaceEpoch) return;
        if (!workspaceResponse.ok || workspaceData.organizationId !== workspaceId) {
          throw new Error(workspaceData.error === "unauthenticated"
            ? "Сессия Telegram не подтверждена. Перезагрузите приложение внутри Telegram."
            : workspaceData.error === "organization_not_found"
              ? "У вас больше нет доступа к выбранной организации."
              : workspaceData.error === "serverless_backend_unavailable"
                ? `Ошибка Telegram Serverless API: ${typeof workspaceData.diagnostic?.type === "string" ? workspaceData.diagnostic.type : "UNKNOWN"}${typeof workspaceData.diagnostic?.status === "number" ? ` · HTTP ${workspaceData.diagnostic.status}` : ""}${typeof workspaceData.diagnostic?.code === "string" ? ` · ${workspaceData.diagnostic.code}` : ""}.`
                : workspaceData.error === "endpoint_not_migrated"
                  ? "B2B endpoint is not deployed in Telegram Serverless."
                  : "Не удалось открыть рабочее пространство. Проверьте подключение базы данных.");
        }
        // The workspace is a newer authorization snapshot than the organization list.
        if (!["owner", "admin", "accountant", "viewer"].includes(workspaceData.role)) {
          throw new Error(language === "ru" ? "Не удалось подтвердить роль в организации." : "Could not verify your organization role.");
        }
        setOrganizations((current) => current.map((item) => item.organizationId === workspaceId
          ? { ...item, role: workspaceData.role } : item));
        setOrganizationId(workspaceData.organizationId);

        const encodedOrganizationId = encodeURIComponent(workspaceData.organizationId);
        const [customersResponse, invoicesResponse] = await Promise.all([
          banksterApiFetch(`/api/b2b/customers?organizationId=${encodedOrganizationId}`, {
            credentials: "same-origin", cache: "no-store", signal: controller.signal
          }),
          banksterApiFetch(`/api/b2b/invoices?organizationId=${encodedOrganizationId}`, {
            credentials: "same-origin", cache: "no-store", signal: controller.signal
          })
        ]);
        const [customersData, invoicesData] = await Promise.all([customersResponse.json(), invoicesResponse.json()]);
        if (controller.signal.aborted || workspaceEpochRef.current !== workspaceEpoch) return;
        if (!customersResponse.ok || !invoicesResponse.ok ||
            !Array.isArray(customersData.data) || !Array.isArray(invoicesData.data)) {
          const customerReason = typeof customersData.error === "string" ? customersData.error : "ok";
          const invoiceReason = typeof invoicesData.error === "string" ? invoicesData.error : "ok";
          throw new Error(`Не удалось загрузить данные организации: customers ${customersResponse.status} (${customerReason}); invoices ${invoicesResponse.status} (${invoiceReason}).`);
        }
        const customers = customersData.data as Array<{id:string;name:string;email:string;createdAt:string}>;
        const customerNames = new Map(customers.map((item) => [item.id, item.name]));
        const invoices = (invoicesData.data as Array<{id:string;customerId:string;amount:string;currency:"USDT"|"TON";status:"draft"|"void";description:string|null;dueDate:string|null;createdAt:string}>)
          .map((item) => ({
            id: item.id, customerId: item.customerId, customer: customerNames.get(item.customerId) ?? (language === "ru" ? "Клиент не загружен" : "Customer not loaded"), amount: item.amount,
            currency: item.currency, description: item.description, dueDate: item.dueDate ?? null, createdAt: item.createdAt, status: item.status === "void" ? "Void" as const : "Draft" as const
          }));
        setDemoCustomers(customers.map(({id,name,email}) => ({id,name,email})));
        setDemoInvoices(invoices);
        setStorageReady(true);
        setStorageWarning("");
      } catch (error) {
        if (!controller.signal.aborted) {
          setOrganizationId(null);
          setDemoCustomers([]);
          setDemoInvoices([]);
          setStorageWarning(error instanceof Error ? error.message : "Ошибка подключения к серверной базе.");
        }
      }
    }
    void loadBusinessWorkspace();
    return () => {
      controller.abort();
      if (workspaceEpochRef.current === workspaceEpoch) workspaceEpochRef.current += 1;
    };
  }, [mode, telegramUserId, authWarning, workspaceReloadKey, selectedOrganizationId]);

  useEffect(() => {
    if (mode !== "business" || active !== "Audit log" || !storageReady || !organizationId) return;
    const currentOrganizationId = organizationId;
    const controller = new AbortController();
    async function loadAuditEvents() {
      setAuditLoading(true);
      setAuditError("");
      try {
        const response = await banksterApiFetch(`/api/b2b/audit?organizationId=${encodeURIComponent(currentOrganizationId)}`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal
        });
        const payload = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(payload.data)) throw new Error("AUDIT_LOAD_FAILED");
        setAuditEvents(payload.data as OrganizationAuditEvent[]);
      } catch {
        if (!controller.signal.aborted) setAuditError("Could not load the organization audit log.");
      } finally {
        if (!controller.signal.aborted) setAuditLoading(false);
      }
    }
    void loadAuditEvents();
    return () => controller.abort();
  }, [mode, active, storageReady, organizationId]);

  useEffect(() => {
    if (mode !== "business" || active !== "Team" || !storageReady || !organizationId) return;
    const currentOrganizationId = organizationId;
    const controller = new AbortController();
    async function loadOrganizationMembers() {
      setMembersLoading(true);
      setMembersError("");
      try {
        const response = await banksterApiFetch(`/api/b2b/members?organizationId=${encodeURIComponent(currentOrganizationId)}`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal
        });
        const payload = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(payload.data)) throw new Error("MEMBERS_LOAD_FAILED");
        const members = payload.data as OrganizationMember[];
        setOrganizationMembers(members);
        setMemberRoleDrafts(Object.fromEntries(members.filter((member) => member.role !== "owner").map((member) => [member.userId, member.role as "admin" | "accountant" | "viewer"])));
      } catch {
        if (!controller.signal.aborted) setMembersError("Could not load organization members.");
      } finally {
        if (!controller.signal.aborted) setMembersLoading(false);
      }
    }
    void loadOrganizationMembers();
    return () => controller.abort();
  }, [mode, active, storageReady, organizationId]);

  useEffect(() => {
    const role = organizations.find((item) => item.organizationId === organizationId)?.role;
    if (mode !== "business" || active !== "Team" || !storageReady || !organizationId ||
        (role !== "owner" && role !== "admin")) {
      setTeamInvitations([]);
      return;
    }
    const controller = new AbortController();
    const requestEpoch = workspaceEpochRef.current;
    async function loadInvitations() {
      setInvitationsLoading(true);
      try {
        const response = await banksterApiFetch(`/api/b2b/invitations?organizationId=${encodeURIComponent(organizationId!)}`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal
        });
        const payload = await response.json();
        if (controller.signal.aborted || workspaceEpochRef.current !== requestEpoch) return;
        if (!response.ok || !Array.isArray(payload.data)) throw new Error("INVITATIONS_LOAD_FAILED");
        const rows = payload.data as OrganizationInvitation[];
        setInvitationListFailed(false);
        setTeamInvitations(rows);
        setIssuedInvitation(current => current && rows.some(i => i.id === current.id && i.status === "active") ? current : null);
      } catch {
        if (!controller.signal.aborted && workspaceEpochRef.current === requestEpoch) {
          setInvitationListFailed(true);
          setTeamInvitations([]);
        }
      } finally {
        if (!controller.signal.aborted && workspaceEpochRef.current === requestEpoch) setInvitationsLoading(false);
      }
    }
    void loadInvitations();
    return () => controller.abort();
  }, [mode, active, storageReady, organizationId, organizations, invitationRefresh]);

  async function saveMemberRole(userId: string) {
    if (!organizationId || !memberRoleDrafts[userId]) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setMemberSavingId(userId);
    setMemberMessage("");
    try {
      const response = await banksterApiFetch(`/api/b2b/members?organizationId=${encodeURIComponent(organizationId)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, role: memberRoleDrafts[userId] })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || !payload.data) throw new Error("ROLE_UPDATE_FAILED");
      setOrganizationMembers((current) => current.map((member) => member.userId === userId ? payload.data as OrganizationMember : member));
      setMemberMessage(t("Role updated"));
    } catch {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setMemberMessage(t("Could not update member role."));
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setMemberSavingId(null);
    }
  }

  async function transferTeamOwnership(userId: string) {
    if (!organizationId || memberTransferId || !window.confirm(t("Transfer ownership to this member? Your role will become Administrator."))) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setMemberTransferId(userId);
    setMemberMessage("");
    try {
      const response = await banksterApiFetch("/api/b2b/ownership/transfer?organizationId=" + encodeURIComponent(organizationId), {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: userId })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || payload.data?.transferred !== true || payload.data.newOwnerUserId !== userId) throw new Error("OWNERSHIP_TRANSFER_FAILED");
      setInvitationRole("viewer");
      setIssuedInvitation(null);
      setOrganizationMembers((current) => current.map((member) =>
        member.userId === userId ? { ...member, role: "owner" } :
        member.role === "owner" ? { ...member, role: "admin" } : member
      ));
      setOrganizations((current) => current.map((organization) =>
        organization.organizationId === requestOrganizationId ? { ...organization, role: "admin" } : organization
      ));
      setMemberMessage(t("Ownership transferred. You are now an Administrator."));
    } catch {
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      // A lost response may follow a committed transfer. Never retry a write.
      setOrganizationMembers([]);
      uncertainTransfer.current = language === "ru" ? "Результат передачи не подтверждён. Проверьте роли перед повтором." : "Transfer not confirmed. Check roles before trying again.";
      setWorkspaceReloadKey((key) => key + 1);
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setMemberTransferId(null);
    }
  }

  async function removeTeamMember(userId: string) {
    if (!organizationId || memberRemovingId || !window.confirm(t("Remove member?"))) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setMemberRemovingId(userId);
    setMemberMessage("");
    try {
      const response = await banksterApiFetch("/api/b2b/members?organizationId=" + encodeURIComponent(organizationId), {
        method: "DELETE", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || payload.data?.removed !== true) throw new Error("MEMBER_REMOVE_FAILED");
      setOrganizationMembers((current) => current.filter((member) => member.userId !== userId));
      setMemberRoleDrafts((current) => { const next = { ...current }; delete next[userId]; return next; });
      setMemberMessage(t("Member removed."));
    } catch {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setMemberMessage(t("Could not remove member."));
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setMemberRemovingId(null);
    }
  }

  async function deleteDemoCustomer(customerId: string) {
    if (!organizationId || customerDeletingId || !window.confirm(t("Delete customer?"))) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setCustomerDeletingId(customerId);
    setBackupMessage("");
    try {
      const response = await banksterApiFetch("/api/b2b/customers?organizationId=" + encodeURIComponent(organizationId), {
        method: "DELETE", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (response.status === 409 && payload.error === "customer_has_invoices") throw new Error("CUSTOMER_HAS_INVOICES");
      if (!response.ok || payload.data?.deleted !== true) throw new Error("CUSTOMER_DELETE_FAILED");
      setDemoCustomers((current) => current.filter((customer) => customer.id !== customerId));
      if (editingCustomerId === customerId) {
        setEditingCustomerId(null);
        setCustomerName("");
        setCustomerEmail("");
      }
      if (invoiceCustomer === customerId) setInvoiceCustomer("");
      setBackupMessage(t("Customer deleted."));
    } catch (error) {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) {
        setBackupMessage(t(error instanceof Error && error.message === "CUSTOMER_HAS_INVOICES" ? "Customer has invoices and cannot be deleted." : "Could not delete customer."));
      }
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setCustomerDeletingId(null);
    }
  }

  async function copyInvitationCode() {
    if (!invitationToken) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("CLIPBOARD_UNAVAILABLE");
      await navigator.clipboard.writeText(invitationToken);
      setInvitationMessage(t("Invitation code copied."));
    } catch {
      setInvitationMessage(t("Clipboard access is unavailable. Select and copy the code manually."));
    }
  }

  async function createTeamInvitation() {
    if (!organizationId || invitationBusy || invitationsLoading || invitationListFailed) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setInvitationBusy(true);
    setInvitationMessage("");
    setIssuedInvitation(null);
    try {
      const response = await banksterApiFetch("/api/b2b/invitations", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, role: invitationRole })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      const issued = payload.data;
      if (!response.ok || typeof issued?.id !== "string" || !issued.id || typeof issued.token !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(issued.token) || issued.role !== invitationRole || !Number.isFinite(Date.parse(issued.expiresAt))) {
        throw new Error("INVITATION_CREATE_FAILED");
      }
      setIssuedInvitation({ id: issued.id, token: issued.token });
      setTeamInvitations(items => [{ id: issued.id, role: invitationRole, createdAt: null,
        expiresAt: issued.expiresAt, status: "active" }, ...items.filter(i => i.id !== issued.id)]);
      setInvitationMessage(t("Invitation created. Copy the code and send it to the teammate. It expires in 7 days."));
    } catch {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) {
        setInvitationListFailed(true);
        setInvitationRefresh(key => key + 1);
        setInvitationMessage(language === "ru" ? "Создание не подтверждено. Проверьте список приглашений перед повтором." : "Creation not confirmed. Check the invitation list before trying again.");
      }
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setInvitationBusy(false);
    }
  }

  async function revokeTeamInvitation(invitationId: string) {
    if (!organizationId || revokingInvitationId) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setRevokingInvitationId(invitationId);
    setInvitationMessage("");
    try {
      const response = await banksterApiFetch("/api/b2b/invitations", {
        method: "DELETE", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, invitationId })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || payload.data?.revoked !== true) {
        throw new Error(payload.error === "invitation_not_active" ? "INVITATION_NOT_ACTIVE" : "INVITATION_REVOKE_FAILED");
      }
      setTeamInvitations((items) => items.map((item) => item.id === invitationId ? { ...item, status: "revoked" } : item));
      setIssuedInvitation(current => current?.id === invitationId ? null : current);
      setInvitationMessage(t("Invitation revoked."));
    } catch (error) {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) {
        setInvitationMessage(t(error instanceof Error && error.message === "INVITATION_NOT_ACTIVE" ? "Invitation is no longer active." : "Could not revoke invitation."));
      }
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setRevokingInvitationId(null);
    }
  }

  async function acceptTeamInvitation() {
    const token = acceptToken.trim();
    if (!token) return;
    const requestEpoch = workspaceEpochRef.current;
    setAcceptBusy(true);
    setInvitationMessage("");
    try {
      const response = await banksterApiFetch("/api/b2b/invitations/accept", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      });
      const payload = await response.json();
      if (workspaceEpochRef.current !== requestEpoch) return;
      if (!response.ok || !payload.data?.organizationId) throw new Error("INVITATION_ACCEPT_FAILED");
      setAcceptToken("");
      setInvitationMessage(t("Invitation accepted. Loading the joined organization…"));
      revokedWorkspaceUserRef.current = null;
      setSelectedOrganizationId(payload.data.organizationId);
      setWorkspaceReloadKey((key) => key + 1);
    } catch {
      if (workspaceEpochRef.current === requestEpoch) setInvitationMessage(t("Invitation is invalid, expired, or already used."));
    } finally {
      if (workspaceEpochRef.current === requestEpoch) setAcceptBusy(false);
    }
  }

  function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
    const blob = new Blob([buildCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCustomers() {
    downloadCsv("the-bankster-customers.csv", [
      ["Customer name", "Email"],
      ...demoCustomers.map((customer) => [customer.name, customer.email])
    ]);
  }

  function exportInvoices() {
    downloadCsv("the-bankster-draft-invoices.csv", [
      ["Customer", "Amount", "Currency", "Description", "Due date", "Status", "Created at", "Customer ID"],
      ...demoInvoices.map((invoice) => [invoice.customer, invoice.amount, invoice.currency, invoice.description ?? "", invoice.dueDate ?? "", invoice.status, invoice.createdAt, invoice.customerId])
    ]);
  }

  async function exportAuditLog() {
    if (!organizationId) return;
    setAuditError("");
    try {
      const response = await banksterApiFetch("/api/b2b/audit?organizationId=" + encodeURIComponent(organizationId) + "&format=csv");
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || "audit_export_failed");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const filename = disposition.match(/filename="([^"]+)"/i)?.[1] ?? "bankster-audit.csv";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setAuditError(error instanceof Error ? error.message : "audit_export_failed");
    }
  }

  function exportWorkspaceLists() {
    if (!organizationId || !storageReady || b2bSaving || invoiceVoidingId || customerDeletingId) return;
    const backup = {
      format: "the-bankster-b2b-backup",
      version: 1,
      organizationId,
      scope: "loaded_customers_and_invoices",
      exportedAt: new Date().toISOString(),
      customers: demoCustomers,
      invoices: demoInvoices,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `bankster-customers-invoices-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBackupMessage(language === "ru" ? "Запрошено скачивание JSON. Проверьте папку загрузок. Храните файл с данными клиентов в безопасном месте." : "JSON download requested. Check your downloads and keep customer data private.");
  }

  async function addDemoCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = customerName.trim(), email = customerEmail.trim();
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    if (!organizationId || !storageReady || b2bSaving || !name || !email ||
        name.length > 200 || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
    setB2bSaving(true);
    setBackupMessage("");
    try {
      const response = await banksterApiFetch(`/api/b2b/customers?organizationId=${encodeURIComponent(organizationId)}`, {
        method: editingCustomerId ? "PATCH" : "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingCustomerId ? { customerId: editingCustomerId, name, email } : { name, email })
      });
      const result = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || !result.data) {
        throw new Error(result.error === "customer_email_conflict"
          ? "Клиент с таким email уже существует."
          : "Не удалось сохранить клиента в базе. Проверьте авторизацию и подключение.");
      }
      if (editingCustomerId) {
        setDemoCustomers((items) => items.map((item) => item.id === editingCustomerId ? { id: result.data.id, name: result.data.name, email: result.data.email } : item));
        setDemoInvoices((items) => items.map((item) => item.customerId === editingCustomerId ? { ...item, customer: result.data.name } : item));
      } else {
        setDemoCustomers((items) => [...items, { id: result.data.id, name: result.data.name, email: result.data.email }]);
      }
      setCustomerName("");
      setCustomerEmail("");
      setEditingCustomerId(null);
    } catch (error) {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setBackupMessage(error instanceof Error ? error.message : "Ошибка сохранения клиента.");
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setB2bSaving(false);
    }
  }

  async function addDemoInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const customer = demoCustomers.find((item) => item.id === invoiceCustomer);
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    const amount = Number(invoiceAmount);
    if (!organizationId || !storageReady || b2bSaving || !customer ||
        !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000_000) return;
    setB2bSaving(true);
    setBackupMessage("");
    try {
      const response = await banksterApiFetch(`/api/b2b/invoices?organizationId=${encodeURIComponent(organizationId)}`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId: customer.id, amount: invoiceAmount, currency: invoiceCurrency, description: invoiceDescription.trim() || null, dueDate: invoiceDueDate || null })
      });
      const result = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || !result.data) throw new Error("Не удалось сохранить черновик счёта в базе.");
      setDemoInvoices((items) => [...items, {
        id: result.data.id, customerId: customer.id, customer: customer.name, amount: String(result.data.amount),
        currency: result.data.currency, description: result.data.description ?? null, dueDate: result.data.dueDate ?? null, createdAt: result.data.createdAt,
        status: result.data.status === "void" ? "Void" : "Draft"
      }]);
      setInvoiceAmount("");
      setInvoiceDescription("");
      setInvoiceDueDate("");
    } catch (error) {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setBackupMessage(error instanceof Error ? error.message : "Ошибка сохранения счёта.");
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setB2bSaving(false);
    }
  }

  async function voidDraftInvoice(invoiceId: string) {
    if (!organizationId || !storageReady || b2bSaving || invoiceVoidingId) return;
    const requestEpoch = workspaceEpochRef.current;
    const requestOrganizationId = organizationId;
    setInvoiceVoidingId(invoiceId);
    setBackupMessage("");
    try {
      const response = await banksterApiFetch(`/api/b2b/invoices?organizationId=${encodeURIComponent(organizationId)}`, {
        method: "PATCH", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId })
      });
      const result = await response.json();
      if (workspaceEpochRef.current !== requestEpoch || organizationId !== requestOrganizationId) return;
      if (!response.ok || result.data?.status !== "void") {
        throw new Error(result.error === "invoice_not_found_or_not_draft"
          ? "Этот счёт уже закрыт или не найден."
          : "Не удалось аннулировать черновик счёта.");
      }
      setDemoInvoices((items) => items.map((item) => item.id === invoiceId ? { ...item, status: "Void" } : item));
      setBackupMessage("Черновик счёта аннулирован. Платёж не выполнялся.");
    } catch (error) {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setBackupMessage(error instanceof Error ? error.message : "Ошибка аннулирования счёта.");
    } finally {
      if (workspaceEpochRef.current === requestEpoch && organizationId === requestOrganizationId) setInvoiceVoidingId(null);
    }
  }

  useEffect(() => {
    try { getTelegramWebApp()?.ready?.(); getTelegramWebApp()?.expand?.(); } catch { /* do not block authentication */ }

    const controller = new AbortController();
    const loadSession = async () => {
      const serverlessClient = await waitForTelegramServerlessClient(controller.signal, () => {
        if (!controller.signal.aborted) setStartingGateway(true);
      });
      if (controller.signal.aborted) return;
      if (!serverlessClient) {
        const missing = !getTelegramLaunchData();
        setAuthWarning({ kind: missing ? "launch" : "transport", diagnostic: `${missing ? "TG_NO_LAUNCH" : "TG_NO_TRANSPORT"} · ${describeLaunchOrigin(window.location.origin)} · ${TELEGRAM_AUTH_REVISION}` });
        return;
      }
      const profile: unknown = await loadVerifiedSession(serverlessClient, getTelegramLaunchData(), controller.signal);
      if (controller.signal.aborted) return;
      const verifiedUserId = getVerifiedTelegramUserId(profile);
      if (verifiedUserId === null) {
        setAuthWarning({ kind: "profile", diagnostic: `TG_PROFILE · ${describeLaunchOrigin(window.location.origin)} · ${TELEGRAM_AUTH_REVISION}` });
        return;
      }
      setAuthWarning(null);
      setTelegramUserId(verifiedUserId);
    };

    loadSession().catch((error: unknown) => {
      if (!controller.signal.aborted) {
        const code = describeTelegramFailure(error);
        setAuthWarning({ kind: "rejected", diagnostic: `${code} · ${describeLaunchOrigin(window.location.origin)} · ${TELEGRAM_AUTH_REVISION}` });
      }
    }).finally(() => { if (!controller.signal.aborted) setStartingGateway(false); });
    return () => controller.abort();
  }, [telegramAuthRetryKey]);

  useEffect(() => {
    setHistoryLoading(false);
    if (!address) {
      setReceiveOpen(false);
      setSendOpen(false);
      setTonAccount(null);
      setTonError("");
      setTonLoading(false);
      return;
    }
    if (!telegramUserId) {
      setTonAccount(null);
      setTonError("");
      setTonLoading(!telegramAuthWarning);
      return;
    }
    const controller = new AbortController();
    // Clear the previous wallet immediately so balances never flash across accounts.
    setTonAccount(null);
    setTonLoading(true);
    setTonError("");
    const serverlessClient = getTelegramServerlessClient();
    const loadTonAccount = async () => {
      if (serverlessClient) {
        const data = await serverlessClient.call<TonAccount>("getTonAccount", { address }, { signal: controller.signal, timeoutMs: 15_000 });
        if (!isCurrentTonWalletResponse(data, rawAddress)) {
          throw Object.assign(new Error("Invalid response"), { type: "WALLET_FORMAT" });
        }
        return data;
      }
      throw new Error("Telegram Serverless TON endpoint is unavailable.");
    };
    let historyTimer: ReturnType<typeof setTimeout> | undefined;
    loadTonAccount()
      .then((data) => {
        if (controller.signal.aborted) return;
        setTonAccount({ address, data });
        if (data.transactionsAvailable !== false || !serverlessClient ||
            (data.balanceNano === null && data.usdtBalance === null)) return;
        // Both provider slots may have been used by balances. Try history once
        // after their cooldown, without resetting or re-fetching either balance.
        setHistoryLoading(true);
        historyTimer = setTimeout(async () => {
          if (controller.signal.aborted) return;
          try {
            const history = await serverlessClient.call<Pick<TonAccount, 'transactions' | 'transactionsAvailable'>>(
              "getTonAccount", { address, historyOnly: true }, { signal: controller.signal, timeoutMs: 15_000 });
            if (!controller.signal.aborted && history.transactionsAvailable === true && isCurrentTonHistory(history, rawAddress)) {
              setTonAccount(current => current?.address === address ? { address, data: {
                ...current.data, transactions: history.transactions, transactionsAvailable: true
              }} : current);
            }
          } catch { /* Leave history unavailable, never replace verified balances. */ }
          finally { if (!controller.signal.aborted) setHistoryLoading(false); }
        }, 5_500);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setTonAccount(null);
          const detail = error as { name?: string; type?: string; parameters?: { code?: string } } | null;
          const kind = detail?.parameters?.code ?? detail?.type;
          const code = kind === 'TG_TIMEOUT' || detail?.name === 'TimeoutError' ? 'W_TIMEOUT' : kind === 'TG_NETWORK' ? 'W_NETWORK' :
            kind === 'WALLET_FORMAT' ? 'W_FORMAT' : kind === 'TG_REJECTED' ? 'W_AUTH' :
            kind === 'TOO_MANY_REQUESTS' ? 'W_LIMIT' : kind === 'TON_PROVIDER_UNAVAILABLE' ? 'W_PROVIDER' : 'W_SERVICE';
          setTonError(t("Could not load TON data.") + " " + t("Retry later") + " · " + code);
        }
      })
      .finally(() => { if (!controller.signal.aborted) setTonLoading(false); });
    return () => { controller.abort(); clearTimeout(historyTimer); };
  }, [address, rawAddress, refreshKey, telegramUserId, authWarning]);

  const tonAmount = tonAccount?.balanceNano != null ? Number(tonAccount.balanceNano) / 1_000_000_000 : null;
  const tonBalance = tonAccount?.balanceNano != null ? formatAtomicAmount(tonAccount.balanceNano, 9, locale) : null;
  const usdtBalance = tonAccount?.usdtBalance === null || tonAccount?.usdtBalance === undefined
    ? null : formatAtomicAmount(tonAccount.usdtBalance, 6, locale);
  const tonValueUsd = tonAmount !== null && tonAccount?.priceUsd !== null && tonAccount?.priceUsd !== undefined
    ? tonAmount * tonAccount.priceUsd
    : null;
  const usdtAmount = tonAccount?.usdtBalance !== null && tonAccount?.usdtBalance !== undefined
    ? Number(BigInt(tonAccount.usdtBalance)) / 1_000_000 : null;
  const usdtValueUsd = usdtAmount !== null && tonAccount?.usdtPriceUsd !== null && tonAccount?.usdtPriceUsd !== undefined
    ? usdtAmount * tonAccount.usdtPriceUsd : null;
  const verifiedAssetCount = tonAccount ? Number(showTonAsset && tonBalance !== null) + Number(showUsdtAsset && usdtAmount !== null) : null;
  const totalValueUsd = tonValueUsd !== null && usdtValueUsd !== null
    ? (tonValueUsd ?? 0) + (usdtValueUsd ?? 0) : null;
  const formatUsd = (value: number) => value.toLocaleString(locale, {
    style: "currency", currency: "USD", maximumFractionDigits: 2
  });
  const formatAllocation = (value: number | null) => totalValueUsd !== null && totalValueUsd > 0 && value !== null
    ? `${(value / totalValueUsd * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%`
    : "—";

  function formatTransactionDate(timestamp: number | null) {
    return timestamp
      ? new Date(timestamp * 1000).toLocaleString(locale)
      : t("Date unavailable");
  }

  const activityEmpty = <div className="empty-transactions" role="status">
    <span className="empty-mark" aria-hidden="true">⌁</span>
    <b>{tonLoading || historyLoading ? t("Loading activity") : address && tonAccount?.transactionsAvailable !== true
      ? t("Unavailable") : t("No verified transactions")}</b>
    <small>{!address ? t("Connect a wallet to view on-chain activity.")
      : tonLoading || historyLoading ? null
      : !telegramUserId && telegramAuthWarning ? telegramAuthWarning
      : tonError || t(tonAccount?.transactionsAvailable === true
        ? "No recent transactions returned by TON." : "Retry later")}</small>
  </div>;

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

  async function sendTon(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sendInFlight.current) return;
    if (!address) { setSendMessage(t("Connect a wallet before sending TON.")); return; }
    if (tonConnectUI.account?.chain !== "-239") {
      setSendMessage(t("Switch your connected wallet to TON mainnet before sending."));
      return;
    }
    const recipient = tonConnectRecipient(sendRecipient);
    const amountNano = parseTonAmountToNano(sendAmount);
    if (recipient === null) { setSendMessage(t("Enter a valid TON address.")); return; }
    if (amountNano === null) { setSendMessage(t("Enter an amount greater than zero with up to 9 decimal places.")); return; }
    const balanceFetchedAt = tonAccount?.fetchedAt ? Date.parse(tonAccount.fetchedAt) : Number.NaN;
    const balanceAge = Date.now() - balanceFetchedAt;
    if (!tonAccount?.balanceNano || !/^[0-9]+$/.test(tonAccount.balanceNano) || !Number.isFinite(balanceFetchedAt) || balanceAge < 0 || balanceAge > 120_000) {
      setSendMessage(t("Unable to verify the current wallet balance. Refresh wallet data and try again."));
      setRefreshKey((key) => key + 1);
      return;
    }
    const balanceNano = BigInt(tonAccount.balanceNano);
    const feeReserveNano = 100_000_000n;
    if (balanceNano <= feeReserveNano || amountNano > balanceNano - feeReserveNano) {
      setSendMessage(t("Insufficient TON balance. Keep at least 0.1 TON for network fees."));
      return;
    }
    sendInFlight.current = true;
    setSendBusy(true);
    setSendMessage(t("Waiting for wallet…"));
    try {
      await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        network: "-239",
        from: rawAddress,
        messages: [{ address: recipient, amount: amountNano.toString() }]
      });
      setSendMessage(t("Wallet accepted the request. Check transaction history for on-chain confirmation."));
      setSendAmount("");
      setSendRecipient("");
      setRefreshKey((key) => key + 1);
    } catch {
      setSendMessage(language === "ru"
        ? "Кошелёк не подтвердил результат. Проверьте историю в кошельке перед повторной отправкой."
        : "The wallet did not confirm the result. Check your wallet history before trying again.");
    } finally {
      sendInFlight.current = false;
      setSendBusy(false);
    }
  }



  async function createWorkspace() {
    if (!needsOrganization || !telegramUserId || workspaceCreateInFlight.current) return;
    const epoch = workspaceEpochRef.current;
    workspaceCreateInFlight.current = true;
    setWorkspaceCreating(true);
    setWorkspaceCreateError("");
    try {
      const res = await banksterApiFetch("/api/b2b/workspace", { method: "POST" });
      const data = await res.json();
      if (workspaceEpochRef.current !== epoch) return;
      if (!res.ok || typeof data.organizationId !== "string") throw new Error("Workspace not confirmed");
      setSelectedOrganizationId(data.organizationId);
      setWorkspaceReloadKey(key => key + 1);
    } catch {
      if (workspaceEpochRef.current === epoch) setWorkspaceCreateError(language === "ru"
        ? "Не удалось подтвердить создание. Сначала обновите список организаций."
        : "Could not confirm creation. Refresh the organization list first.");
    } finally {
      workspaceCreateInFlight.current = false;
      setWorkspaceCreating(false);
    }
  }

  function retryBusinessConnection() {
    if (telegramUserId === null) {
      setAuthWarning(null);
      setTelegramAuthRetryKey((value) => value + 1);
    } else {
      setWorkspaceReloadKey((value) => value + 1);
    }
  }

  const acceptInvitationForm = <>
          <div className="demo-form">
            <label>{t("Accept an invitation")}<input value={acceptToken} onChange={(event) => setAcceptToken(event.target.value)} placeholder={t("Paste invitation code")} maxLength={64} /></label>
            <button type="button" disabled={!acceptToken.trim() || acceptBusy} onClick={() => void acceptTeamInvitation()}>{t(acceptBusy ? "Joining…" : "Accept invitation")}</button>
          </div>
          {invitationMessage && <p className="demo-disclaimer" role="status">{invitationMessage}</p>}
  </>;

  const nav = mode === "personal"
    ? ["Home", "Accounts", "Activity"]
    : ["Overview", "Analytics", "Invoices", "Deposits", "Customers", "Team", "Audit log"];

  return (
    <main className="app-shell" dir={language === "ar" ? "rtl" : "ltr"}>
      <aside className="sidebar">
        <a className="logo" href="#" onClick={event => { event.preventDefault(); setMode("personal"); setActive("Accounts"); }} aria-label="The Bankster home">
          <span className="logo-symbol" aria-hidden="true"><BrandMark /></span><span className="logo-type"><small>THE</small><b>BANKSTER</b></span>
        </a>
        <div className="workspace">
          <div className="avatar">{mode === "personal" ? "ME" : "CO"}</div>
          <div><b>{mode === "personal" ? t("Personal account") : organizations.find((organization) => organization.organizationId === organizationId)?.name || t("Business workspace")}</b><small>{t(mode === "personal" ? "Private workspace" : "Business workspace")}</small></div>
        </div>
        <div className="mode-switch" aria-label={t("Account type")}>
          <button className={mode === "personal" ? "selected" : ""} onClick={() => { setMode("personal"); setActive("Accounts"); }}>B2C</button>
          <button className={mode === "business" ? "selected" : ""} onClick={() => { setMode("business"); setActive("Overview"); }}>B2B</button>
        </div>
        <p className="nav-label">{t("WORKSPACE")}</p>
        <nav className="nav-list">
          {nav.map((item) => (
            <button key={item} className={active === item ? "nav-item active" : "nav-item"} onClick={() => setActive(item)}>
              <span className="nav-icon">{({Home:"⌂",Overview:"⌂",Analytics:"▥",Accounts:"◎",Activity:"↔",Invoices:"▧",Deposits:"↧",Customers:"♙",Team:"♧","Audit log":"≡",} as Record<string,string>)[item]}</span>{t(item)}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <label className="language-picker" aria-label={t("Language")}>{language === "tt" ? <span className="tatarstan-flag-wrap" role="img" aria-label="Флаг Татарстана с государственным гербом"><svg className="tatarstan-flag" viewBox="0 0 60 30" aria-hidden="true"><rect width="60" height="14" fill="#009A49" /><rect y="14" width="60" height="2" fill="#fff" /><rect y="16" width="60" height="14" fill="#E4181C" /></svg><img className="tatarstan-emblem" src="https://upload.wikimedia.org/wikipedia/commons/9/90/Coat_of_arms_of_Tatarstan.svg" alt="" /></span> : <span>🌐</span>}<select value={language} onChange={(event) => setLanguage(event.target.value as Language)}>{(Object.keys(LANGUAGE_LABELS) as Language[]).map((code) => <option key={code} value={code}>{LANGUAGE_LABELS[code]}</option>)}</select></label>
          <div className="profile"><div className="profile-avatar">{address ? address.slice(2,4).toUpperCase() : telegramUserId ? "T" : "G"}</div><div><b>{address ? t("Connected wallet") : telegramUserId ? t("Telegram account") : t("Guest account")}</b><small>{address ? address.slice(0,6)+"…"+address.slice(-5) : telegramUserId ? `Telegram · ${telegramUserId}` : t("Preview workspace")}</small></div></div>
          {address && <button className="copy-address" onClick={copyAddress}>{copied ? t("Address copied") : t("Copy wallet address")}</button>}
          
        </div>
      </aside>

      <section className="main-panel">
        <header className="mobile-header">
          <a className="logo dark-logo" href="#"><span className="logo-symbol" aria-hidden="true"><BrandMark /></span><span className="logo-type"><small>THE</small><b>BANKSTER</b></span></a>
          <div className="mobile-header-tools">
            <label className="language-picker mobile-language-picker" aria-label={t("Language")}>{language === "tt" ? <span className="tatarstan-flag-wrap" role="img" aria-label="Флаг Татарстана с государственным гербом"><svg className="tatarstan-flag" viewBox="0 0 60 30" aria-hidden="true"><rect width="60" height="14" fill="#009A49" /><rect y="14" width="60" height="2" fill="#fff" /><rect y="16" width="60" height="14" fill="#E4181C" /></svg><img className="tatarstan-emblem" src="https://upload.wikimedia.org/wikipedia/commons/9/90/Coat_of_arms_of_Tatarstan.svg" alt="" /></span> : <span aria-hidden="true">🌐</span>}<select value={language} onChange={(event) => setLanguage(event.target.value as Language)} aria-label={t("Language")}>{(Object.keys(LANGUAGE_LABELS) as Language[]).map((code) => <option key={code} value={code}>{LANGUAGE_LABELS[code]}</option>)}</select></label>
            {mode === "business" && <span className="preview-tag">{storageWarning ? t(telegramUserId ? "WORKSPACE UNAVAILABLE" : "TELEGRAM LOGIN REQUIRED") : storageReady ? t("SERVER DATABASE") : t("Loading…")}</span>}
          </div>
        </header>
        <div className="mobile-workspace-controls">
          <label aria-label={t("Account type")}><span>{t("Account type")}</span><select value={mode} onChange={(event) => { const nextMode = event.target.value as "personal" | "business"; setMode(nextMode); setActive(nextMode === "business" ? "Overview" : "Accounts"); }}><option value="personal">B2C · {t("Personal account")}</option><option value="business">B2B · {t("Business workspace")}</option></select></label>
          <label aria-label={t("WORKSPACE")}><span>{t("WORKSPACE")}</span><select value={active} onChange={(event) => setActive(event.target.value)}>{nav.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></label>
        </div>
        <div className="page-heading">
          <div><p className="overline">{t(mode === "personal" ? "PERSONAL FINANCE" : "BUSINESS FINANCE")}</p><h1>{t(active)} <span>/</span> <small>{mode === "personal" ? t("Primary Account") : currentOrganization?.name ?? t("Company Account")}</small></h1></div>
          <div className="heading-right">{(mode === "business" || address) && <span className="demo-pill"><i /> {mode === "business" ? (storageWarning ? t(telegramUserId ? "WORKSPACE UNAVAILABLE" : "TELEGRAM LOGIN REQUIRED") : storageReady ? t("SERVER DATABASE") : t("Loading…")) : "TON · MAINNET"}</span>}{mode === "personal" && <div className="connect"><button type="button" className="connect-wallet-button" onClick={() => { void tonConnectUI.openModal(); }}>{address ? t("Wallet connected") : t("Connect Wallet")}</button></div>}</div>
        </div>

        {mode === "personal" && <div className="tabs"><button className={active !== "Activity" ? "tab-active" : ""} onClick={() => setActive("Accounts")}>{t("Balances")}</button><button className={active === "Activity" ? "tab-active" : ""} onClick={() => setActive("Activity")}>{t("History")}</button></div>}
        

        {mode === "personal" && connectedAddress && !mainnet && <p role="alert">{t("Switch your connected wallet to TON mainnet before sending.")}</p>}
        {mode === "personal" && <section className="total-card">
          <div><p className="overline">{t("TOTAL WALLET ASSETS")}</p><div className="total-value">{tonBalance ?? "—"} <small>TON</small></div>{totalValueUsd !== null && <p className="usd-estimate">≈ {formatUsd(totalValueUsd)} {t("estimated portfolio value")}</p>}<p className="muted">{tonLoading ? t("Loading verified on-chain balance…") : tonAccount && tonBalance === null ? t("Could not load TON data.") + " " + t("Retry later") : tonError || (address && !telegramUserId && telegramAuthWarning ? telegramAuthWarning : address ? t("Read-only data from TON mainnet.") : t("Connect a wallet to load your on-chain balance."))}</p></div>
          <div className="quick-actions">
            <button type="button" disabled={!address} onClick={() => { setSendOpen((value) => !value); setReceiveOpen(false); setSendMessage(""); }} title={t("Send TON from your connected wallet")}>↗ <span>{t("Withdraw")}</span></button>
            <button type="button" disabled={!address} onClick={() => { setReceiveOpen((value) => !value); setSendOpen(false); }} title={t("Show your TON receive address")}>＋ <span>{t("Receive")}</span></button>
          </div>
        </section>}
        {sendOpen && mode === "personal" && <section className="data-card wallet-action-panel">
          <div className="card-heading"><div><span className="card-icon">↗</span><h2>{t("Send TON")}</h2></div><button type="button" className="export-button" onClick={() => setSendOpen(false)}>{t("Close")}</button></div>
          {!address ? <p>{t("Connect a wallet before sending TON.")}</p> : <form className="b2b-form" onSubmit={sendTon}>
            <input aria-label={t("Recipient TON address")} placeholder={t("Recipient TON address")} value={sendRecipient} onChange={(event) => setSendRecipient(event.target.value)} autoComplete="off" maxLength={128} required />
            <input aria-label={t("Amount (TON)")} placeholder={t("Amount (TON)")} inputMode="decimal" value={sendAmount} onChange={(event) => setSendAmount(event.target.value)} maxLength={32} required />
            <button type="submit" disabled={sendBusy || tonLoading || !tonAccount}>{sendBusy ? t("Waiting for wallet…") : t("Review in wallet")}</button>
          </form>}
          {sendMessage && <p className="workspace-notice" role="status">{sendMessage}</p>}
          <p className="demo-disclaimer">{t("Keep at least 0.1 TON in your wallet for network fees. The connected wallet will show the final transaction for your approval. Sending is irreversible.")}</p>
        </section>}
        {receiveOpen && address && mode === "personal" && <section className="data-card wallet-action-panel">
          <div className="card-heading"><div><span className="card-icon">＋</span><h2>{t("Receive")}</h2></div><button type="button" className="export-button" onClick={() => setReceiveOpen(false)}>{t("Close")}</button></div>
          <p>{t("Share this public TON address to receive TON on TON mainnet. Only send assets supported by this wallet.")}</p>
          <code className="wallet-address-value" dir="ltr">{address}</code>
          <button type="button" className="export-button" onClick={copyAddress}>{copied ? t("Address copied") : t("Copy wallet address")}</button>
          <ReceiveRequest key={address} address={address} chain={tonConnectUI.account?.chain} language={language} amountLabel={t("Amount")} />
          <p className="demo-disclaimer">{t("Always verify the network and address in the sending wallet. This app never needs your recovery phrase.")}</p>
        </section>}
        {mode === "business" && !storageReady && <section className="data-card workspace-placeholder">
          {storageWarning ? <>
            <p className="demo-disclaimer" role="alert">{storageWarning}</p>
            {telegramUserId && active === "Team" && acceptInvitationForm}
            <button type="button" className="export-button" onClick={retryBusinessConnection}>{t("Retry connection")}</button>{!telegramUserId && storageWarning && <a className="export-button" href={TELEGRAM_REOPEN_URL} rel="noreferrer" referrerPolicy="no-referrer">{language === "ru" ? "Открыть заново в Telegram" : "Reopen in Telegram"}</a>}
          </> : needsOrganization ? <>
            <p role="status">{language === "ru" ? "У вас пока нет организаций." : "You do not belong to an organization yet."}</p>
            <button type="button" className="export-button" disabled={workspaceCreating || !!workspaceCreateError} onClick={() => void createWorkspace()}>
              {workspaceCreating ? t("Loading…") : language === "ru" ? "Создать организацию" : "Create organization"}
            </button>
            {workspaceCreateError && <p className="demo-disclaimer" role="alert">{workspaceCreateError}</p>}
            <button type="button" className="export-button" disabled={workspaceCreating} onClick={retryBusinessConnection}>
              {language === "ru" ? "Обновить список организаций" : "Refresh organizations"}
            </button>
            {active === "Team" && acceptInvitationForm}
          </> : <p role="status">{startingGateway && !telegramUserId
            ? language === "ru" ? "Запускаем резервное соединение с Telegram. Это может занять около минуты. Не закрывайте приложение."
              : "Starting the backup connection to Telegram. This can take about a minute. Keep the app open."
            : t("Loading…")}</p>}
        </section>}
        {mode === "business" && storageReady && active === "Overview" && <section className="business-overview">
          <div className="business-overview-heading"><div><p className="overline">{t("BUSINESS WORKSPACE")}</p><h2>{t("Company operations")}</h2>{organizations.length > 1 && <label className="organization-switcher">{t("Organization")}<select value={selectedOrganizationId ?? organizationId ?? ""} disabled={!storageReady} onChange={(event) => setSelectedOrganizationId(event.target.value)}>{organizations.map((organization) => <option key={organization.organizationId} value={organization.organizationId}>{organization.name} · {roleLabel(organization.role)}</option>)}</select></label>}</div><div className="demo-heading-actions"><span className="setup-status">{storageWarning ? t(telegramUserId ? "WORKSPACE UNAVAILABLE" : "TELEGRAM LOGIN REQUIRED") : storageReady ? t("SERVER DATABASE") : t("Loading…")}</span><button type="button" className="export-button" onClick={exportWorkspaceLists} disabled={!storageReady || b2bSaving || !!invoiceVoidingId || !!customerDeletingId}>{language === "ru" ? "Клиенты и счета ↓" : "Customers & invoices ↓"}</button></div></div>
          {listNotice}
          <p className="business-note">{language === "ru" ? "В JSON попадут только загруженные клиенты и счета. Это не резервная копия базы." : "JSON includes only loaded customers and invoices. It is not a database backup."}</p>
          {currentOrganizationRole && <p className="business-note">{language === "ru" ? "Ваша роль" : "Your role"}: <strong>{roleLabel(currentOrganizationRole)}</strong></p>}
          {organizationId && currentOrganizationRole === "owner" && <div>
            <button type="button" className="export-button" disabled={comparison?.state === "busy"} onClick={() => void checkReplica(organizationId)}>
              {language === "ru" ? "Сверить данные с Telegram" : "Compare with Telegram"}
            </button>
            {comparison && comparison.org === organizationId && comparison.state === "match" && <p className="business-note">{language === "ru" ? "Сверка не охватывает другие организации, общие контрольные точки и служебные данные." : "Other organizations, global checkpoints and system data are outside this check."}</p>}
            {comparison && comparison.org === organizationId && <p role="status">{REPLICA_MESSAGES[comparison.state][language === "ru" ? 0 : 1]}</p>}
          </div>}
          <div className="business-metrics">
            <div><small>{t("DRAFT INVOICES")}</small><b>{demoInvoices.filter((invoice) => invoice.status === "Draft").length}</b><span>{t("Saved in organization database")}</span></div>
            <div><small>{t("CUSTOMERS")}</small><b>{demoCustomers.length}</b><span>{t("Server records")}</span></div>
            <div><small>{t("PAYMENT VOLUME")}</small><b>—</b><span>{t("No payment processor connected")}</span></div>
          </div>
          <p className="business-note">{t("Business data is stored in your organization’s server database. Customer records and draft invoices are loaded from PostgreSQL; payments are not collected.")}</p><div className="business-shortcuts" aria-label={t("Business sections")}><button type="button" onClick={() => setActive("Customers")}><span>♙</span><b>{t("Customers")}</b><small>{t("Manage customers")}</small></button><button type="button" onClick={() => setActive("Invoices")}><span>▧</span><b>{t("Invoices")}</b><small>{t("Create and review drafts")}</small></button><button type="button" onClick={() => setActive("Team")}><span>♧</span><b>{t("Team")}</b><small>{t("Members and invitations")}</small></button><button type="button" onClick={() => setActive("Audit log")}><span>≡</span><b>{t("Audit log")}</b><small>{t("Review organization activity")}</small></button></div>{(storageWarning || backupMessage) && <p className="demo-disclaimer" role={storageWarning ? "alert" : "status"}>{storageWarning || backupMessage}</p>}
        </section>}
        {mode === "business" && storageReady && active === "Analytics" && <section className="business-overview">
          <div className="business-overview-heading"><div><p className="overline">{t("BUSINESS WORKSPACE")}</p><h2>{t("Operational analytics")}</h2><p className="business-note">{t("These figures are calculated from this organization’s PostgreSQL records. Drafts are not payments or revenue.")}</p></div><span className="setup-status">{storageWarning ? t(telegramUserId ? "WORKSPACE UNAVAILABLE" : "TELEGRAM LOGIN REQUIRED") : storageReady ? t("SERVER DATABASE") : t("Loading…")}</span></div>
          {storageWarning ? <p className="demo-disclaimer" role="alert">{storageWarning}</p> : !storageReady ? <div className="empty-transactions"><b>{t("Loading business records…")}</b></div> : <>
            {listNotice}
            <div className="business-metrics">
              <div><small>{t("CUSTOMERS")}</small><b>{demoCustomers.length}</b><span>{t("Server records")}</span></div>
              <div><small>{t("DRAFT INVOICES")}</small><b>{draftInvoices.length}</b><span>{t("Not paid")}</span></div>
              <div><small>{t("DRAFT VALUE · USDT")}</small><b>{formatInvoiceAmount(draftUsdtValue, locale)}</b><span>{t("Drafts are not payments")}</span></div>
              <div><small>{t("DRAFT VALUE · TON")}</small><b>{formatInvoiceAmount(draftTonValue, locale)}</b><span>{t("Drafts are not payments")}</span></div>
              <div><small>{t("VOIDED INVOICES")}</small><b>{voidInvoices.length}</b><span>{t("No funds moved")}</span></div>
              <div><small>{t("OVERDUE DRAFTS")}</small><b>{overdueInvoices.length}</b><span>{t("Past due date · not paid")}</span></div>
            </div>
            <div className="business-note">{t("Payment volume")} — {t("No payment processor connected")}. {t("Only draft and void invoice records are available; paid revenue is not calculated.")}</div>
            <div className="business-shortcuts"><button type="button" onClick={() => setActive("Customers")}><span>♙</span><b>{t("Customers")}</b><small>{t("Manage customers")}</small></button><button type="button" onClick={() => setActive("Invoices")}><span>▧</span><b>{t("Invoices")}</b><small>{t("Create and review drafts")}</small></button></div>
          </>}
        </section>}
        {mode === "personal" && (active === "Accounts" || active === "Home") && <div className="content-grid">
          <section className="data-card asset-card">
            <div className="card-heading"><div><span className="card-icon">▣</span><h2>{mode === "personal" ? t("My assets") : t("Connected wallet")}</h2></div><div className="asset-card-actions"><span className="count">{!verifiedAssetCount ? "—" : `${verifiedAssetCount} ${t(verifiedAssetCount === 1 ? "ASSET" : "ASSETS")}`}</span>{address && <button className="refresh-button" onClick={() => setRefreshKey((key) => key + 1)} disabled={tonLoading}>{tonLoading ? t("Refreshing…") : t("Refresh ↻")}</button>}</div></div>
            <div className="asset-filters">{(["All", "Stablecoins", "Crypto"] as const).map(filter => <button key={filter} type="button" className={assetFilter === filter ? "filter-active" : ""} aria-pressed={assetFilter === filter} onClick={() => setAssetFilter(filter)}>{t(filter)}</button>)}<span className="filter-note">{t("Verified data only")}</span></div>
            <div className="table-head"><span>{t("ASSET")}</span><span>{t("BALANCE")}</span><span>{t("PRICE")}</span><span>{t("ALLOCATION")}</span></div>
            {tonAccount ? <div className="asset-rows">{showTonAsset && <div className="asset-live-row"><span><b>{t("Toncoin")}</b><small>{t("TON · TON mainnet")}{tonBalance === null && " · W_PROVIDER"}</small></span><b>{tonBalance !== null ? `${tonBalance} TON` : t("Unavailable")}</b><small>{tonAccount.priceUsd !== null ? `${formatUsd(tonAccount.priceUsd)} / TON` : t("Market price unavailable")}</small><small className="asset-allocation">{formatAllocation(tonValueUsd)}</small></div>}{showUsdtAsset && usdtAmount !== null && <div className="asset-live-row"><span><b>Tether USD</b><small>{t("USDT · verified TON jetton")}</small></span><b>{usdtBalance} USDT</b><small>{tonAccount.usdtPriceUsd !== null ? `${formatUsd(tonAccount.usdtPriceUsd)} / USDT` : t("Market price unavailable")}</small><small className="asset-allocation">{formatAllocation(usdtValueUsd)}</small></div>}{showUsdtAsset && tonAccount.usdtBalance === null && <div className="asset-live-row"><span><b>Tether USD</b><small>{t("USDT · TON mainnet")} · W_PROVIDER</small></span><b>{t("Unavailable")}</b><small>{t("Jetton data provider did not return a verified balance.")}</small><small>{t("Retry later")}</small></div>}</div> : <div className="empty-assets"><span className="empty-mark">◇</span><b>{tonLoading ? t("Loading wallet data") : address ? t("Unavailable") : t("No verified assets to display")}</b><small>{tonError || (address && !telegramUserId && telegramAuthWarning ? telegramAuthWarning : t("Connect a wallet to load supported assets."))}</small></div>}
          </section>

          <section className="data-card transactions-card">
            <div className="card-heading"><div><span className="card-icon">↔</span><h2>{mode === "personal" ? t("Transactions") : t("Wallet activity")}</h2></div><span className="arrow">›</span></div>
            <div className="transaction-head"><span>{t("TYPE / DATE")}</span><span>{t("AMOUNT")}</span><span>{t("LINK")}</span></div>
            {tonAccount?.transactions.length ? <div className="live-transactions">{tonAccount.transactions.map((tx, index) => <div className="live-transaction" key={tx.hash ?? index}><span><b>{tx.outgoing.length ? t("Outgoing") : t("Incoming")}</b><small>{formatTransactionDate(tx.timestamp)}</small></span><span>{tx.outgoing.length ? `−${formatAtomicAmount(tx.outgoing.reduce((sum, item) => sum + BigInt(item.nano), 0n), 9, locale)} TON` : `+${formatAtomicAmount(tx.incomingNano, 9, locale)} TON`}</span><a href={transactionExplorerLink(tx.hash)} target="_blank" rel="noreferrer">{transactionExplorerLink(tx.hash) ? t("View ↗") : "—"}</a></div>)}</div> : activityEmpty}
          </section>
        </div>}
        {active === "Activity" && <section className="data-card activity-page">
          <div className="card-heading"><div><span className="card-icon">↔</span><h2>{t("Recent transactions")}</h2></div><div className="asset-card-actions"><span className="count">{t("TON MAINNET")}</span>{address && telegramUserId && <button className="refresh-button" type="button" onClick={() => setRefreshKey((key) => key + 1)} disabled={tonLoading}>{tonLoading ? t("Refreshing…") : t("Refresh ↻")}</button>}</div></div>
          <div className="transaction-head"><span>{t("TYPE / DATE")}</span><span>{t("AMOUNT")}</span><span>{t("LINK")}</span></div>
          {tonAccount?.transactions.length ? <div className="live-transactions">{tonAccount.transactions.map((tx, index) => <div className="live-transaction" key={tx.hash ?? index}><span><b>{tx.outgoing.length ? t("Outgoing") : t("Incoming")}</b><small>{formatTransactionDate(tx.timestamp)}</small></span><span>{tx.outgoing.length ? `−${formatAtomicAmount(tx.outgoing.reduce((sum, item) => sum + BigInt(item.nano), 0n), 9, locale)} TON` : `+${formatAtomicAmount(tx.incomingNano, 9, locale)} TON`}</span><a href={transactionExplorerLink(tx.hash)} target="_blank" rel="noreferrer">{transactionExplorerLink(tx.hash) ? t("View ↗") : "—"}</a></div>)}</div> : activityEmpty}
        </section>}
        {mode === "business" && storageReady && active === "Customers" && <section className="data-card workspace-placeholder">
          {listNotice}
          <div className="card-heading"><div><span className="card-icon">♙</span><h2>{t("Customers")}</h2></div><div className="demo-heading-actions"><span className="count">{t("SERVER DATABASE")}</span><button type="button" className="export-button" onClick={exportCustomers} disabled={!demoCustomers.length}>{t("Export CSV ↓")}</button></div></div>
          {canManageCustomers && <form className="demo-form" onSubmit={addDemoCustomer}>
            <label>{t("Customer name")}<input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder={t("Company or person")} maxLength={80} required /></label>
            <label>{t("Email address")}<input type="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} placeholder="name@example.com" maxLength={120} required /></label>
            <button type="submit" disabled={!storageReady || b2bSaving}>＋ {t(b2bSaving ? "Saving…" : editingCustomerId ? "Save changes" : "Add customer")}</button>
            {editingCustomerId && <button type="button" className="export-button" onClick={() => { setEditingCustomerId(null); setCustomerName(""); setCustomerEmail(""); }}>{t("Cancel")}</button>}
          </form>}
          {(storageWarning || backupMessage) && <p className="demo-disclaimer" role={storageWarning ? "alert" : "status"}>{storageWarning || backupMessage}</p>}
          <div className="demo-records">{demoCustomers.length ? [...demoCustomers].sort((a, b) => a.name.localeCompare(b.name, locale)).map((customer) => <div className="demo-record" key={customer.id}><span><b>{customer.name}</b><small>{customer.email}</small></span>{canManageCustomers && <span className="member-role-controls"><button type="button" className="export-button" disabled={b2bSaving || customerDeletingId === customer.id} onClick={() => { setEditingCustomerId(customer.id); setCustomerName(customer.name); setCustomerEmail(customer.email); }}>{t("Edit")}</button><button type="button" className="export-button" disabled={customerDeletingId !== null || b2bSaving} onClick={() => void deleteDemoCustomer(customer.id)}>{t(customerDeletingId === customer.id ? "Deleting…" : "Delete")}</button></span>}</div>) : <div className="empty-transactions"><b>{t("No customers added")}</b><small>{t("No customers yet. Add the first customer to your organization.")}</small></div>}</div>
          <p className="demo-disclaimer">{t("Business data is stored in your organization’s server database.")}</p>
        </section>}
        {mode === "business" && storageReady && active === "Team" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">♧</span><h2>{t("Members and access roles")}</h2></div><span className="count">{organizationMembers.length}</span></div>
          {organizations.some((organization) => organization.organizationId === organizationId && (organization.role === "owner" || organization.role === "admin")) && <>
            <div className="demo-form">
              <label>{t("Invite with role")}
                <select value={invitationRole} onChange={(event) => setInvitationRole(event.target.value as "admin" | "accountant" | "viewer")}>
                  {organizations.find((organization) => organization.organizationId === organizationId)?.role === "owner" && <option value="admin">{t("Administrator")}</option>}
                  <option value="accountant">{t("Accountant")}</option><option value="viewer">{t("Viewer")}</option>
                </select>
              </label>
              <button type="button" disabled={!storageReady || invitationBusy || invitationsLoading || invitationListFailed} onClick={() => void createTeamInvitation()}>{t(invitationBusy ? "Creating invitation…" : "Create invitation")}</button>
            </div>
            {invitationToken && <div className="demo-record"><span><b>{t("One-time invitation code")}</b><small>{invitationToken}</small></span><button type="button" className="export-button" onClick={() => void copyInvitationCode()}>{t("Copy code")}</button></div>}
            <p className="demo-disclaimer">{t("Share this one-time code with the teammate. They must open the Mini App in their own Telegram account and accept it below. The code expires in 7 days.")}</p>
            <div className="demo-records">
              <b>{t("Organization invitations")}</b>
              {invitationsLoading ? <div className="empty-transactions"><b>{t("Loading invitations…")}</b></div> :
                invitationListFailed ? <div role="alert"><p>{t("Could not load invitations.")}</p>
                  <button type="button" className="export-button" onClick={() => setInvitationRefresh(key => key + 1)}>{language === "ru" ? "Обновить список" : "Refresh list"}</button></div> :
                teamInvitations.length ? teamInvitations.map((invitation) => <div className="demo-record" key={invitation.id}>
                  <span><b>{t(invitation.role === "admin" ? "Administrator" : invitation.role === "accountant" ? "Accountant" : "Viewer")} · {t(invitation.status === "active" ? "Active" : invitation.status === "accepted" ? "Accepted" : invitation.status === "revoked" ? "Revoked" : "Expired")}</b>
                    <small>{invitation.createdAt && <>{t("Created")}: {new Date(invitation.createdAt).toLocaleDateString(locale)} · </>}{t("Expires")}: {new Date(invitation.expiresAt).toLocaleDateString(locale)}</small>
                  </span>
                  {invitation.status === "active" && <button type="button" className="export-button" disabled={revokingInvitationId !== null} onClick={() => void revokeTeamInvitation(invitation.id)}>{t(revokingInvitationId === invitation.id ? "Revoking…" : "Revoke")}</button>}
                </div>) : <div className="empty-transactions"><small>{t("No invitations yet.")}</small></div>}
            </div>

          </>}
          {acceptInvitationForm}
          {membersError && <p className="demo-disclaimer" role="alert">{membersError}</p>}
          {memberMessage && <p className="demo-disclaimer" role="status">{memberMessage}</p>}
          {membersLoading ? <div className="empty-transactions"><b>{t("Loading…")}</b></div> : organizationMembers.length ? <div className="demo-records">
            {organizationMembers.map((member) => {
              const editable = canManageCustomers && member.role !== "owner" &&
                !(currentOrganizationRole === "admin" && member.role === "admin");
              return <div className="demo-record" key={member.userId}>
                <span><b>{member.displayName || member.email || t("Telegram account")}</b><small>{t("Member ID")}: {member.userId}</small>{member.joinedAt && <small>{t("Joined")}: {new Date(member.joinedAt).toLocaleDateString(locale)}</small>}</span>
                {currentOrganizationRole === "owner" && member.role !== "owner" && <button type="button" className="export-button" disabled={memberTransferId !== null || memberRemovingId !== null || memberSavingId !== null} onClick={() => void transferTeamOwnership(member.userId)}>{t(memberTransferId === member.userId ? "Transferring…" : "Transfer ownership")}</button>}
                {editable ? <span className="member-role-controls">
                  <select aria-label={t("Change role")} value={memberRoleDrafts[member.userId] ?? member.role} onChange={(event) => setMemberRoleDrafts((current) => ({ ...current, [member.userId]: event.target.value as "admin" | "accountant" | "viewer" }))}>
                    {currentOrganizationRole === "owner" && <option value="admin">{t("Administrator")}</option>}
                    <option value="accountant">{t("Accountant")}</option><option value="viewer">{t("Viewer")}</option>
                  </select>
                  <button type="button" className="export-button" disabled={memberSavingId === member.userId || memberRoleDrafts[member.userId] === member.role} onClick={() => void saveMemberRole(member.userId)}>{t(memberSavingId === member.userId ? "Saving role…" : "Save role")}</button><button type="button" className="export-button" disabled={memberRemovingId !== null || memberSavingId === member.userId} onClick={() => void removeTeamMember(member.userId)}>{t(memberRemovingId === member.userId ? "Removing…" : "Remove")}</button>
                </span> : <strong>{t(member.role === "owner" ? "Owner" : member.role === "admin" ? "Administrator" : member.role === "accountant" ? "Accountant" : "Viewer")}</strong>}
              </div>;
            })}
          </div> : <div className="empty-transactions"><b>{t("No team members found")}</b></div>}
        </section>}
        {mode === "business" && storageReady && active === "Audit log" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">≡</span><h2>{t("Organization activity")}</h2></div><div className="demo-heading-actions"><span className="count">{filteredAuditEvents.length} / {auditEvents.length}</span><select aria-label={t("Filter audit events")} value={auditFilter} onChange={(event) => setAuditFilter(event.target.value as typeof auditFilter)}><option value="all">{t("All activity")}</option><option value="customers">{t("Customers")}</option><option value="invoices">{t("Invoices")}</option><option value="team">{t("Team")}</option></select><button type="button" className="export-button" onClick={exportAuditLog} disabled={!storageReady || !organizationId}>{t("Export audit CSV ↓")}</button></div></div>
          <p className="demo-disclaimer">{t("Audit log records organization changes. It does not include customer names or email addresses.")}</p>
          {auditError && <p className="demo-disclaimer" role="alert">{auditError}</p>}
          {auditLoading ? <div className="empty-transactions"><b>{t("Loading audit events…")}</b></div>  : filteredAuditEvents.length ? <div className="demo-records">
            {filteredAuditEvents.map((event) => <div className="demo-record" key={event.id}>
              <span><b>{event.eventType === "customer.created" ? t("Customer created") : event.eventType === "customer.deleted" ? t("Customer deleted") : event.eventType === "invoice.created" ? t("Invoice created") : event.eventType === "invoice.voided" ? t("Invoice voided") : event.eventType === "member.role_updated" ? t("Member role updated") : event.eventType === "member.invitation_created" ? t("Invitation created") : event.eventType === "member.invitation_accepted" ? t("Invitation accepted") : event.eventType === "member.invitation_revoked" ? t("Invitation revoked") : event.eventType === "member.removed" ? t("Member removed") : event.eventType === "organization.ownership_transferred" ? t("Ownership transferred") : event.eventType}</b>
                <small>{t("Actor")}: {event.actorUserId ? "Telegram member" : "System"} · {t("Record")}: {event.subjectType}{event.subjectId ? ` · ${event.subjectId.slice(0, 10)}` : ""}</small>
              </span>
              <strong>{new Date(event.createdAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</strong>
            </div>)}
          </div> : <div className="empty-transactions"><b>{auditEvents.length ? t("No events match this filter.") : t("No audit events yet")}</b><small>{auditEvents.length ? t("Choose another filter.") : t("Customer created") + " / " + t("Invoice created")}</small></div>}
        </section>}
        {mode === "business" && storageReady && active === "Deposits" && <TonTestnetDeposits key={JSON.stringify([telegramUserId, organizationId, selectedOrganizationId, currentOrganization?.role])} organizationId={organizationId} connectedAddress={address} language={language} enabled={storageReady} />}
        {mode === "business" && storageReady && active === "Invoices" && <section className="data-card workspace-placeholder">
          {listNotice}
          <div className="card-heading"><div><span className="card-icon">▧</span><h2>{t("Invoices")}</h2></div><div className="demo-heading-actions"><span className="count">{t("DRAFTS ONLY")}</span><button type="button" className="export-button" onClick={exportInvoices} disabled={!demoInvoices.length}>{t("Export CSV ↓")}</button></div></div>
          <div className="demo-heading-actions invoice-filters" aria-label={t("Filter invoices")}><label>{t("Show")}<select value={invoiceFilter} onChange={(event) => setInvoiceFilter(event.target.value as InvoiceFilter)}><option value="all">{t("All invoices")}</option><option value="draft">{t("Draft")}</option><option value="overdue">{t("Overdue")}</option><option value="void">{t("Void")}</option></select></label><span className="count">{filteredInvoices.length} / {demoInvoices.length}</span></div>
{canManageInvoices &&           <form className="demo-form" onSubmit={addDemoInvoice}>
            <label>{t("Customer")}<select value={invoiceCustomer} onChange={(event) => setInvoiceCustomer(event.target.value)} required><option value="">{t("Choose customer")}</option>{demoCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
            <label>{t("Invoice currency")}<select value={invoiceCurrency} onChange={(event) => setInvoiceCurrency(event.target.value as "USDT" | "TON")}><option value="USDT">USDT</option><option value="TON">TON</option></select></label>
            <label>{t("Amount")} ({invoiceCurrency})<input type="text" inputMode="decimal" maxLength={23} dir="ltr" pattern={invoiceCurrency === "USDT" ? "(0|[1-9][0-9]{0,12})([.,][0-9]{1,6})?" : "(0|[1-9][0-9]{0,12})([.,][0-9]{1,9})?"} value={invoiceAmount} onChange={(event) => setInvoiceAmount(event.target.value.replace(",", "."))} placeholder={invoiceCurrency === "USDT" ? "100.00" : "1.5"} required /></label>
            <label>{t("Description (optional)")}<input type="text" maxLength={2000} value={invoiceDescription} onChange={(event) => setInvoiceDescription(event.target.value)} placeholder={t("Description (optional)")} /></label>
            <label>{t("Due date (optional)")}<input type="date" value={invoiceDueDate} onChange={(event) => setInvoiceDueDate(event.target.value)} /></label>
            <button type="submit" disabled={!storageReady || !demoCustomers.length || b2bSaving}>＋ {t(b2bSaving ? "Saving…" : "Create draft")}</button>
          </form>}
          {(storageWarning || backupMessage) && <p className="demo-disclaimer" role={storageWarning ? "alert" : "status"}>{storageWarning || backupMessage}</p>}
          <div className="demo-records">{filteredInvoices.length ? [...filteredInvoices].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map((invoice) => { const overdue = isOverdueInvoice(invoice.dueDate, invoice.status, new Date()); return <div className="demo-record" key={invoice.id}><span><b>{invoice.customer}</b><small>{new Date(invoice.createdAt).toLocaleDateString(locale)} · {t(invoice.status)}</small>{invoice.description && <small>{invoice.description}</small>}{invoice.dueDate && <small>{t("Due")}: {new Date(invoice.dueDate + "T00:00:00").toLocaleDateString(locale)}</small>}{overdue && <small className="invoice-overdue" role="status">{t("Overdue")}</small>}</span><strong>{formatInvoiceAmount(invoice.amount, locale)} {invoice.currency}</strong><button type="button" className="export-button" onClick={() => setSelectedInvoiceId(invoice.id)}>{t("View invoice")}</button>{canManageInvoices && invoice.status === "Draft" && <button type="button" className="export-button" onClick={() => voidDraftInvoice(invoice.id)} disabled={!storageReady || b2bSaving || invoiceVoidingId !== null}>{invoiceVoidingId === invoice.id ? t("Voiding…") : t("Void invoice")}</button>}</div>; }) : <div className="empty-transactions"><b>{demoInvoices.length ? t("No invoices match this filter.") : t("No draft invoices")}</b><small>{demoInvoices.length ? t("Choose another filter.") : t("Add a customer first, then create a local draft.")}</small></div>}</div>
          <p className="demo-disclaimer">{t("Invoices are saved as drafts in your organization’s database. No payment is collected.")}</p>
          {selectedInvoice && <div className="invoice-detail-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedInvoiceId(null); }}>
            <section className="invoice-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="invoice-detail-title">
              <div className="invoice-detail-actions"><span className="count">{t("DOCUMENT PREVIEW")}</span><div><button type="button" className="export-button" onClick={() => window.print()}>{t("Print / Save PDF")}</button><button type="button" className="export-button" onClick={() => setSelectedInvoiceId(null)}>{t("Close")}</button></div></div>
              <article className="invoice-print-sheet">
                <header className="invoice-document-header"><div><span className="overline">{t("THE BANKSTER · BUSINESS")}</span><h2 id="invoice-detail-title">{t("Invoice draft")}</h2><p>{t("Draft document · not a payment confirmation")}</p></div><span className={selectedInvoice.status === "Void" ? "invoice-document-status is-void" : "invoice-document-status"}>{t(selectedInvoice.status)}</span></header>
                <div className="invoice-document-meta"><div><small>{t("Invoice reference")}</small><b>{selectedInvoice.id}</b></div><div><small>{t("Issue date")}</small><b>{new Date(selectedInvoice.createdAt).toLocaleDateString(locale)}</b></div><div><small>{t("Due date")}</small><b>{selectedInvoice.dueDate ? new Date(selectedInvoice.dueDate + "T00:00:00").toLocaleDateString(locale) : t("Not specified")}</b></div></div>
                <div className="invoice-document-customer"><small>{t("Bill to")}</small><b>{selectedInvoice.customer}</b>{selectedInvoiceCustomer?.email && <span>{selectedInvoiceCustomer.email}</span>}</div>
                <div className="invoice-document-description"><small>{t("Description")}</small><p>{selectedInvoice.description || t("No description provided")}</p></div>
                <div className="invoice-document-total"><small>{t("Total due")}</small><strong>{formatInvoiceAmount(selectedInvoice.amount, locale)} {selectedInvoice.currency}</strong></div>
                <p className="invoice-document-notice">{t("This is an unpaid draft for review only. No payment has been received or verified. Confirm payment separately before recording it as paid.")}</p>
                <footer>{t("Generated by THE BANKSTER")} · {new Date().toLocaleDateString(locale)}</footer>
              </article>
              <InvoiceRequest key={JSON.stringify([organizationId, selectedInvoice.id, selectedInvoice.amount, selectedInvoice.currency, address])}
                workspace={organizationId ?? ""} invoice={selectedInvoice} address={address} chain={tonConnectUI.account?.chain} role={currentOrganizationRole} language={language} />
            </section>
          </div>}
        </section>}
        <footer className="page-footer"><span>{t("THE BANKSTER")}</span><span>{t("PRIVATE · BUSINESS · DIGITAL ASSETS")}</span></footer>
        <p className="safety-note">{t("Read-only data from TON mainnet.")} {t("TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable.")} {t("USDT is recognized only by its verified master contract; other tokens are not yet integrated.")} {t("Never share your recovery phrase or private keys.")}</p><p className="price-attribution">{t("TON/USD pricing may use CoinGecko, Coinbase or Kraken.")}</p>
      </section>
    </main>
  );
}
