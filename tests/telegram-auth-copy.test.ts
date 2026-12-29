import test from 'node:test';
import assert from 'node:assert/strict';
import { authWarningText } from '../lib/telegram-auth-copy.ts';

test('all sign-in warnings preserve diagnostic codes in the seven languages', () => {
  for (const kind of ['launch','transport','profile','rejected'] as const) {
    const diagnostic = 'TG_REJECTED · HTTP 401 · TG_RELAY · TG-10';
    const messages = ['en','ru','tt','es','hi','zh','ar'].map(language => {
      const lang = language as Parameters<typeof authWarningText>[0];
      assert.equal(authWarningText(lang,null),'');
      const message = authWarningText(lang,{kind,diagnostic});
      assert.ok(message.endsWith(` · ${diagnostic}`));
      return message;
    });
    assert.equal(new Set(messages).size,7);
    assert.doesNotMatch(messages[0],/[А-Яа-я]/);
  }
});
