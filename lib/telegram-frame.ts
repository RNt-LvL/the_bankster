// A direct HTTPS fallback on the project's Telegram origin. The frame gets
// no credential until its exact origin and WindowProxy answer the handshake.
const frameUrl = 'https://app8830868593.tgcloud.ai/telegram-bridge.html';
const frameOrigin = new URL(frameUrl).origin;
const messageType = 'bankster-telegram-bridge-v1';
let readyFrame: Promise<HTMLIFrameElement> | undefined;

function waitForFrame(): Promise<HTMLIFrameElement> {
  if (readyFrame) return readyFrame;
  const pending = new Promise<HTMLIFrameElement>((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.title = 'Telegram connection';
    frame.referrerPolicy = 'no-referrer';
    frame.sandbox.add('allow-scripts', 'allow-same-origin');
    frame.src = frameUrl;
    const cleanup = () => { clearTimeout(timer); window.removeEventListener('message', onReady); };
    function onReady(event: MessageEvent) {
      if (event.origin !== frameOrigin || event.source !== frame.contentWindow || event.data !== messageType) return;
      cleanup();
      resolve(frame);
    }
    const timer = setTimeout(() => { cleanup(); frame.remove(); reject(new Error('Telegram bridge unavailable')); }, 4_000);
    window.addEventListener('message', onReady);
    document.body.append(frame);
  });
  readyFrame = pending;
  void pending.catch(() => { if (readyFrame === pending) readyFrame = undefined; });
  return pending;
}

export const fetchThroughTelegramFrame: typeof fetch = (resource, options) => {
  const target = new URL(String(resource));
  const match = /^\/api\/([A-Za-z][A-Za-z0-9_]*)$/.exec(target.pathname);
  const authorization = new Headers(options?.headers).get('authorization');
  const body = options?.body;
  const signal = options?.signal;
  if (target.origin !== frameOrigin || !match || options?.method !== 'POST' || !authorization || typeof body !== 'string') {
    return Promise.reject(new Error('Invalid Telegram bridge request'));
  }
  return new Promise<Response>((resolve, reject) => {
    const channel = new MessageChannel();
    const cancelled = () => finish(new DOMException('Request cancelled', 'AbortError'));
    let settled = false;
    function finish(error: unknown, response?: Response) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', cancelled);
      channel.port1.close();
      channel.port2.close();
      if (error || !response) reject(error ?? new Error('Empty Telegram bridge response'));
      else resolve(response);
    }
    if (signal?.aborted) return cancelled();
    signal?.addEventListener('abort', cancelled, { once: true });
    channel.port1.onmessage = ({ data }: MessageEvent) => {
      const status = data?.status;
      if (Number.isInteger(status) && status >= 200 && status <= 599 && typeof data.body === 'string') {
        try { finish(null, new Response([204, 205, 304].includes(status) ? null : data.body, {status})); }
        catch { finish(new Error('Invalid Telegram bridge response')); }
      } else finish(new Error('Telegram bridge request failed'));
    };
    void waitForFrame().then(frame => {
      if (settled) return;
      const receiver = frame.contentWindow;
      if (!receiver) return finish(new Error('Telegram bridge unavailable'));
      receiver.postMessage({type: messageType, name: match[1], authorization, body}, frameOrigin, [channel.port2]);
    }).catch(finish);
  });
};
