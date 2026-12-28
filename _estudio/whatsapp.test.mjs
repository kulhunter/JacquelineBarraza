import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeChileMobile, makeManualWhatsAppLink, planWhatsApp, sendWhatsAppOnce } from './whatsapp.mjs';

const t = Date.UTC(2026, 11, 28, 15);
const phone = '+56900000000'; // test fixture only; never dialed or contacted
const consent = { phone, channel: 'whatsapp', purpose: 'booking', granted: true, createdAt: t - 1 };
const site = 'https://ejemplo.invalid';
const defaults = { kind: 'deposit', phone, when: t + 86400000, reference: 'RES-064', jobId: 'RES-064-deposit', consent,
  paymentUrl: site + '/abono/' + 't'.repeat(43) };
const config = { paymentOrigin: site, paymentPathPrefix: '/abono/',
  approvedTemplates: { deposit: { name: 'agenda_abono', language: 'es', status: 'APPROVED', category: 'UTILITY' } } };
const makePlan = (overrides = {}, overridesConfig = {}) =>
  planWhatsApp({ ...defaults, ...overrides }, { ...config, ...overridesConfig }, t);
function fixture(fetcher) {
  let stored = { id: defaults.jobId, status: 'queued' };
  let calls = 0;
  return {
    get calls() { return calls; },
    get stored() { return { ...stored }; },
    opts: {
      enabled: true, now: t, phoneNumberId: '1234567', accessToken: 'mock_token_only', graphVersion: 'v27.0',
      saveJob: async (next, expected) => {
        if (stored.status !== expected || stored.id !== next.id) return false;
        stored = next; return true;
      },
      fetchImpl: async (...args) => { calls++; return fetcher(...args); },
    },
  };
}

test('mobile formats, invalid prefixes and explicit manual link', () => {
  for (const form of [phone, '9 0000 0000', '56900000000', '0056 (9) 0000-0000']) {
    assert.equal(normalizeChileMobile(form), phone);
  }
  for (const form of ['+56200000000', '00000000', '+56900000000x5', '+56+900000000', null]) {
    assert.throws(() => normalizeChileMobile(form));
  }
  const url = new URL(makeManualWhatsAppLink({ phone, consent, now: t, message: 'Hola, tu hora & abono' }));
  assert.equal(url.origin, 'https://wa.me');
  assert.equal(url.pathname, '/56900000000');
  assert.equal(url.searchParams.get('text'), 'Hola, tu hora & abono');
  assert.throws(() => makeManualWhatsAppLink({ phone, consent: { ...consent, revokedAt: t }, now: t, message: 'Hola' }));
});

test('planner gates consent, app origin, templates, timing and exact purpose', () => {
  for (const overrides of [
    { consent: null }, { consent: { ...consent, revokedAt: t } },
    { consent: { ...consent, purpose: 'marketing' } }, { consent: { ...consent, createdAt: t+1 } },
    { when: t }, { paymentUrl: 'https://fake.invalid/abono/' + 't'.repeat(43) },
    { paymentUrl: defaults.paymentUrl + '?contact=x' },
    { paymentUrl: site + '/abono/corto' }, { kind: 'instagram' },
  ]) assert.equal(makePlan(overrides).status, 'blocked');
  assert.equal(makePlan({}, { approvedTemplates: { deposit: { ...config.approvedTemplates.deposit, status: 'PENDING' } } }).status, 'blocked');
});

test('disabled by default, on string false, for expired or copied plans: no outbound request', async () => {
  const mock = fixture(() => assert.fail('Dry-run must never fetch'));
  const plan = makePlan();
  assert.deepEqual(Object.keys(plan), ['status', 'kind', 'jobId']); // payload/recipient are not logged through plan
  assert.equal((await sendWhatsAppOnce(plan, mock.stored, { ...mock.opts, enabled: undefined })).status, 'dry-run');
  assert.equal((await sendWhatsAppOnce(plan, mock.stored, { ...mock.opts, enabled: 'false' })).status, 'dry-run');
  assert.equal((await sendWhatsAppOnce({ ...plan }, mock.stored, mock.opts)).status, 'blocked');
  assert.equal((await sendWhatsAppOnce(plan, mock.stored, { ...mock.opts, now: t+60000 })).status, 'blocked');
  assert.equal(mock.calls, 0);
});

test('duplicate concurrent workers claim once; accepted is not delivered', async () => {
  const mock = fixture((url, opt) => {
    assert.equal(url, 'https://graph.facebook.com/v27.0/1234567/messages');
    assert.equal(opt.redirect, 'error');
    const parsed = JSON.parse(opt.body);
    assert.equal(parsed.to, phone.slice(1));
    assert.equal(parsed.template.name, 'agenda_abono');
    assert.equal(parsed.template.components[0].parameters[2].text, defaults.paymentUrl);
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.test-123' }] }) };
  });
  const snapshot = mock.stored;
  const result = await Promise.all([
    sendWhatsAppOnce(makePlan(), snapshot, mock.opts),
    sendWhatsAppOnce(makePlan(), snapshot, mock.opts),
  ]);
  assert.deepEqual(result.map(x => x.status).sort(), ['accepted', 'blocked']);
  assert.equal(mock.calls, 1);
  assert.equal(mock.stored.status, 'accepted');
});

test('timeouts, server errors, throttles and malformed success never auto-retry', async () => {
  for (const f of [
    () => { throw new Error('may have been delivered'); },
    () => ({ ok: false, status: 500 }),
    () => ({ ok: false, status: 429 }),
    () => ({ ok: true, json: async () => ({ messages: [] }) }),
  ]) {
    const mock = fixture(f);
    const old = mock.stored;
    assert.equal((await sendWhatsAppOnce(makePlan(), old, mock.opts)).status, 'unknown');
    assert.equal((await sendWhatsAppOnce(makePlan(), old, mock.opts)).status, 'blocked');
    assert.equal(mock.calls, 1);
  }
});

test('a failed dispatch claim never fetches', async () => {
  const mock = fixture(() => assert.fail('claim must precede fetch'));
  assert.equal((await sendWhatsAppOnce(makePlan(), mock.stored,
    { ...mock.opts, saveJob: async () => { throw new Error('store down'); } })).status, 'blocked');
});
