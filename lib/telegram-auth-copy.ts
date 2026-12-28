export type AuthWarning = { kind: 'launch' | 'transport' | 'profile' | 'rejected'; diagnostic: string };
const copy = {
  en: ['Telegram did not provide sign-in data. Close this window and reopen the app from the bot.', 'Could not reach Telegram Serverless.', 'Telegram Serverless could not verify your profile.', 'Could not verify your Telegram sign-in.'],
  ru: ['Telegram не передал данные входа. Закройте окно и откройте приложение заново из бота.', 'Связь с Telegram Serverless недоступна.', 'Telegram Serverless не подтвердил профиль.', 'Не удалось подтвердить вход через Telegram.'],
  zh: ['Telegram 未提供登录信息。请关闭此窗口并从机器人重新打开应用。', '无法连接到 Telegram Serverless。', 'Telegram Serverless 无法验证您的个人资料。', '无法验证您的 Telegram 登录。'],
  hi: ['Telegram ने लॉगिन की जानकारी नहीं दी। यह विंडो बंद करें और बॉट से ऐप फिर खोलें।', 'Telegram Serverless से कनेक्ट नहीं हो सका।', 'Telegram Serverless आपकी प्रोफ़ाइल सत्यापित नहीं कर सका।', 'Telegram लॉगिन सत्यापित नहीं हो सका।'],
  es: ['Telegram no proporcionó los datos de acceso. Cierra esta ventana y vuelve a abrir la aplicación desde el bot.', 'No se pudo conectar con Telegram Serverless.', 'Telegram Serverless no pudo verificar tu perfil.', 'No se pudo verificar tu inicio de sesión en Telegram.'],
  ar: ['لم يرسل Telegram بيانات تسجيل الدخول. أغلق هذه النافذة وافتح التطبيق مجددًا من البوت.', 'تعذر الاتصال بخدمة Telegram Serverless.', 'تعذر على Telegram Serverless التحقق من ملفك الشخصي.', 'تعذر التحقق من تسجيل دخولك عبر Telegram.'],
  tt: ['Telegram керү мәгълүматларын җибәрмәде. Тәрәзәне ябыгыз һәм кушымтаны боттан яңадан ачыгыз.', 'Telegram Serverless белән элемтә урнаштырып булмады.', 'Telegram Serverless профилегезне раслый алмады.', 'Telegram аша керүне раслап булмады.']
} as const;
const index = { launch: 0, transport: 1, profile: 2, rejected: 3 } as const;
export function authWarningText(language: keyof typeof copy, warning: AuthWarning | null) {
  return warning ? `${copy[language][index[warning.kind]]} · ${warning.diagnostic}` : '';
}
