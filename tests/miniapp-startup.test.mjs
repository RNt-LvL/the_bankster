import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const html = readFileSync(new URL('../miniapp-vite/index.html', import.meta.url), 'utf8');
const [early, recovery] = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
test('native launch is independent of Telegram CDN and wallet bundle', () => {
  assert.ok(html.indexOf(early) < html.indexOf('telegram.org/js/'));
  assert.match(html, /script async src="https:\/\/telegram.org/);
  const events = [];
  runInNewContext(early, { window: { TelegramWebviewProxy: {postEvent: (...args) => events.push(args)} } });
  assert.deepEqual(events, [['web_app_ready', '""']]);
  runInNewContext(early, {window: {external: { notify: text => events.push(JSON.parse(text).eventType) }}});
  assert.equal(events[1], 'web_app_ready');
});
test('show retry on delayed bundle; mounted UI remains untouched', () => {
  const nodes = { 'startup-status': {}, 'startup-reload': {hidden: true} };
  const ctx = {setTimeout: fn => fn(), document: { getElementById: id => nodes[id] }};
  runInNewContext(recovery, ctx);
  assert.equal(nodes['startup-reload'].hidden, false);
  delete nodes['startup-status'];
  runInNewContext(recovery, ctx);
});


test('legacy project mirror navigates to the canonical Telegram host, retaining only the launch fragment', () => {
  const urls = [];
  const hash = '#tgWebAppData=synthetic%26launch';
  runInNewContext(early, { window: { location: { origin: 'https://bankster-cdn.onrender.com', hash, replace: url => urls.push(url) } } });
  assert.deepEqual(urls, ['https://app8830868593.tgcloud.ai/' + hash]);
  runInNewContext(early, { window: { location: { origin: 'https://other.invalid', hash, replace: url => urls.push(url) } } });
  assert.equal(urls.length, 1);
});
