// Server-only preparation. This module never uses global fetch or sends by default.
// Meta policy: https://business.whatsapp.com/policy/preview?lang=es_LA
// Cloud API: https://developers.facebook.com/documentation/business-messaging/whatsapp/overview
// Use approved transactional templates even within the customer service window.
// Store consent (including verified opt-out) separately. A phone number is not consent.
const kinds = new Set(['deposit', 'confirmation', 'reminder']);
const readyPlans = new WeakMap();
const intent = 'booking';
const refPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const blocked = reason => ({ status: 'blocked', reason });

export function normalizeChileMobile(phone) {
  if (typeof phone !== 'string' || !/^[+\d().\s-]{9,30}$/.test(phone)) {
    throw new TypeError('Teléfono móvil de Chile inválido.');
  }
  const p = phone.replace(/[().\s-]/g, '');
  if (/^9\d{8}$/.test(p)) return '+56' + p;
  if (/^(?:\+|00)?569\d{8}$/.test(p)) return '+569' + p.slice(-8);
  throw new TypeError('Usa un móvil chileno con 9 dígitos o prefijo +56 9.');
}

// Require explicit consent for this channel, same normalized number and purpose.
// createdAt/revokedAt: UNIX ms. Invalid fields fail closed and cannot undo revocations.
function hasConsent(consent, phone, now) {
  return consent?.channel === 'whatsapp' && consent.purpose === intent &&
    consent.phone === phone && consent.granted === true && consent.revokedAt == null &&
    Number.isSafeInteger(consent.createdAt) && consent.createdAt > 0 && consent.createdAt <= now;
}

export function makeManualWhatsAppLink({ phone, message, consent, now = Date.now() } = {}) {
  const normalized = normalizeChileMobile(phone);
  if (!hasConsent(consent, normalized, now)) throw new Error('Falta autorización para contactar por WhatsApp.');
  if (typeof message !== 'string' || !message.trim() || message.length > 800) {
    throw new TypeError('Texto de agenda inválido.');
  }
  // Only opens a prefilled message. The person using WhatsApp still decides whether to send.
  const url = new URL('https://wa.me/' + normalized.slice(1));
  url.searchParams.set('text', message);
  return url.toString();
}

function parsePaymentUrl(value, config) {
  try {
    const origin = new URL(config.paymentOrigin);
    const url = new URL(value);
    if (origin.protocol !== 'https:' || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash ||
        url.origin !== origin.origin || url.username || url.password ||
        url.search || url.hash || typeof config.paymentPathPrefix !== 'string' ||
        !/^\/[a-z0-9/_-]+\/$/.test(config.paymentPathPrefix) ||
        !url.pathname.startsWith(config.paymentPathPrefix)) return null;
    const token = url.pathname.slice(config.paymentPathPrefix.length);
    if (!/^[a-zA-Z0-9_-]{32,160}$/.test(token)) return null;
    return url.href;
  } catch { return null; }
}

// approvedTemplates[kind] = {name,language,status:'APPROVED',category:'UTILITY'}.
// deposit body placeholders: {{1}} booking ref, {{2}} localized visit time, {{3}} payment URL.
// confirmation/reminder body placeholders: {{1}} booking ref, {{2}} localized visit time.
// Use distinct internal jobId for each reminder offset, and regenerate the plan at dispatch
// from current booking state/phone/consent and current approved templates.
export function planWhatsApp({ kind, phone, consent, reference, when, paymentUrl, jobId } = {},
  config = {}, now = Date.now()) {
  if (!kinds.has(kind) || typeof reference !== 'string' || !refPattern.test(reference) ||
      typeof jobId !== 'string' || !refPattern.test(jobId) ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(when) || when <= now || when - now > 5 * 366 * 24 * 60 * 60 * 1000) {
    return blocked('invalid-appointment-notification');
  }
  let to;
  try { to = normalizeChileMobile(phone); } catch { return blocked('invalid-mobile'); }
  if (!hasConsent(consent, to, now)) return blocked('consent-required');
  const spec = config.approvedTemplates?.[kind];
  if (spec?.status !== 'APPROVED' || spec.category !== 'UTILITY' ||
      !/^[a-z0-9_]{1,128}$/.test(spec.name ?? '') ||
      !/^es(?:_[A-Z]{2})?$/.test(spec.language ?? '')) return blocked('approved-utility-template-required');
  const timestamp = new Intl.DateTimeFormat('es-CL', {
    timeZone: 'America/Santiago', dateStyle: 'medium', timeStyle: 'short',
  }).format(when);
  const args = [reference, timestamp];
  if (kind === 'deposit') {
    const url = parsePaymentUrl(paymentUrl, config);
    if (!url) return blocked('invalid-transfer-link');
    args.push(url);
  }
  const plan = Object.freeze({ status: 'ready', kind, jobId });
  readyPlans.set(plan, {
    expiresAt: Math.min(when, now + 60_000),
    payload: {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: to.slice(1),
      type: 'template', template: {
        name: spec.name, language: { code: spec.language },
        components: [{ type: 'body', parameters: args.map(text => ({ type: 'text', text })) }],
      },
    },
  });
  return plan;
}

// saveJob(next, expectedStatus) MUST atomically compare-and-set the same persisted job.id
// and return true solely for the winner. Keep queue/credential access server-side. Never
// automatically reset "sending" or "unknown", including following process death or a 5xx.
// Submit acceptance is NOT delivery; reconcile provider status later, separately.
export async function sendWhatsAppOnce(plan, job, {
  enabled = false, phoneNumberId, accessToken, graphVersion, saveJob, fetchImpl,
  timeoutMs = 10_000, now = Date.now(),
} = {}) {
  const prepared = readyPlans.get(plan);
  if (!prepared || prepared.expiresAt <= now) return blocked('missing-or-expired-plan');
  if (enabled !== true) return { status: 'dry-run', jobId: plan.jobId, kind: plan.kind };
  if (!job || job.id !== plan.jobId || job.status !== 'queued') return blocked('job-not-queued');
  if (typeof saveJob !== 'function' || typeof fetchImpl !== 'function' ||
      typeof phoneNumberId !== 'string' || !/^\d{5,30}$/.test(phoneNumberId) ||
      typeof graphVersion !== 'string' || !/^v\d{1,3}\.\d{1,2}$/.test(graphVersion) ||
      typeof accessToken !== 'string' || !/^[A-Za-z0-9_./+-]{12,4096}$/.test(accessToken) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    return blocked('incomplete-server-configuration');
  }

  let claimed;
  try { claimed = await saveJob({ ...job, status: 'sending' }, 'queued'); }
  catch { return blocked('job-claim-unavailable'); }
  if (claimed !== true) return blocked('job-already-claimed');
  let result;
  try {
    const response = await fetchImpl('https://graph.facebook.com/' + graphVersion + '/' + phoneNumberId + '/messages', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(prepared.payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) {
      const body = await response.json();
      const providerId = body.messages?.[0]?.id;
      result = typeof providerId === 'string' && /^wamid\.[A-Za-z0-9_=/+-]{1,500}$/.test(providerId)
        ? { status: 'accepted', providerId } : { status: 'unknown', reason: 'missing-provider-confirmation' };
    } else {
      // Provider error payloads may include recipient info: never return or persist them.
      const code = response.status;
      result = [400, 401, 403, 404, 422].includes(code)
        ? { status: 'rejected', reason: 'provider-rejected', httpStatus: code }
        : { status: 'unknown', reason: 'ambiguous-provider-result', httpStatus: code };
    }
  } catch { result = { status: 'unknown', reason: 'ambiguous-provider-result' }; }
  try {
    if (await saveJob({ ...job, ...result }, 'sending') !== true) {
      return { status: 'unknown', reason: 'result-not-persisted' };
    }
  } catch { return { status: 'unknown', reason: 'result-not-persisted' }; }
  return result;
}
