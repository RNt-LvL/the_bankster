(() => {
  'use strict';
  const parentOrigin = 'https://bankster-cdn.onrender.com';
  if (location.origin !== 'https://app8830868593.tgcloud.ai' || parent === window) return;
  const type = 'bankster-telegram-bridge-v1';
  const names = new Set(('getTelegramProfile getTonAccount checkInvoiceTransfer b2bWorkspace b2bOrganizations b2bCustomers b2bInvoices b2bAudit b2bMembers b2bInvitations b2bAcceptInvitation b2bTransferOwnership b2bMigrationImport tonTestnetDeposits tonTestnetObservations tonTestnetObservationCheck').split(' '));
  addEventListener('message', async event => {
    if (event.origin !== parentOrigin || event.source !== parent || event.ports.length !== 1) return;
    const port = event.ports[0];
    const {type: tag, name, authorization, body} = event.data || {};
    try {
      if (tag !== type || !names.has(name) || typeof authorization !== 'string' || authorization.length > 11000 ||
          !/^TMA [A-Za-z0-9+/]+={0,2}$/.test(authorization) || typeof body !== 'string' || body.length > 32768) {
        port.postMessage({status: 400, body: ''});
        return;
      }
      const res = await fetch('/api/' + name + '?v=' + Date.now(), {
        method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', ...(typeof AbortSignal.timeout === 'function' ? {signal: AbortSignal.timeout(15_000)} : {}),
        headers: {authorization, 'content-type': 'application/json', accept: 'application/json'}, body
      });
      const text = await res.text();
      port.postMessage({status: text.length <= 2000000 ? res.status : 502, body: text.length <= 2000000 ? text : ''});
    } catch { port.postMessage({status: 502, body: ''}); }
    finally { port.close(); }
  });
  parent.postMessage(type, parentOrigin);
})();
