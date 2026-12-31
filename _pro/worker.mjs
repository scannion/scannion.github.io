/* D1 is only reachable through the Worker binding. Files are processed by the browser. */
const SESSION_MS = 8 * 60 * 60 * 1000;
const tokenPattern = /^[a-f0-9]{64}$/;
const receiptPattern = /^[a-f0-9]{32}$/;
const encoder = new TextEncoder();
const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const random = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reply(status, data, origin) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  if (status === 204) {
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    return new Response(null, { status, headers });
  }
  return Response.json(data, { status, headers });
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json' || !request.body) {
    throw new RequestError(415, 'Se esperaba JSON.');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024) {
        await reader.cancel();
        throw new RequestError(413, 'Solicitud demasiado grande.');
      }
      text += decoder.decode(value, { stream: true });
    }
    const data = JSON.parse(text + decoder.decode());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, 'Solicitud JSON no válida.');
  } finally {
    reader.releaseLock();
  }
}

async function limit(env, key) {
  const { success } = await env.PRO_LIMIT.limit({ key });
  if (!success) throw new RequestError(429, 'Demasiados intentos. Espera un minuto.');
}

function planProduct(env, plan) {
  if (plan === 'legacy') return env.GUMROAD_PRODUCT_ID;
  const productId = plan === 'pro30' ? env.GUMROAD_PRODUCT_30_ID : plan === 'pro6' ? env.GUMROAD_PRODUCT_6_ID : null;
  if (!productId) throw new RequestError(400, 'Ese plan todavía no está habilitado.');
  if (plan === 'pro6' &&
      (productId === env.GUMROAD_PRODUCT_ID || productId === env.GUMROAD_PRODUCT_30_ID)) {
    throw new RequestError(503, 'La configuración del producto Pro requiere revisión.');
  }
  return productId;
}

function confirmedSaleDate(purchase, now) {
  const sale = Date.parse(purchase.sale_timestamp);
  if (!Number.isFinite(sale) || sale > now) {
    throw new RequestError(503, 'Gumroad no confirmó la fecha de compra.');
  }
  return sale;
}

function purchasedPlan(env, selected, productId, purchase, now) {
  // For the reused product, Gumroad's verified sale date defines the terms.
  // The plan selector is only a way to choose which product to verify.
  if (productId === env.GUMROAD_PRODUCT_ID && productId === env.GUMROAD_PRODUCT_30_ID) {
    const cutoff = Date.parse(env.GUMROAD_PRO30_START_AT);
    if (!Number.isFinite(cutoff)) {
      throw new RequestError(503, 'La fecha de lanzamiento del plan requiere revisión.');
    }
    return confirmedSaleDate(purchase, now) < cutoff ? 'legacy' : 'pro30';
  }
  if (selected === 'pro6') {
    const cutoff = Date.parse(env.GUMROAD_PRO180_START_AT);
    if (!Number.isFinite(cutoff)) {
      throw new RequestError(503, 'La fecha de lanzamiento del plan requiere revisión.');
    }
    return confirmedSaleDate(purchase, now) < cutoff ? 'pro6' : 'pro180';
  }
  return selected;
}

function purchaseDeadline(plan, sale) {
  if (plan === 'pro30') return sale + 30 * 24 * 60 * 60 * 1000;
  if (plan === 'pro180') return sale + 180 * 24 * 60 * 60 * 1000;

  // Six calendar months in UTC, clamped to the last day of short months.
  const end = new Date(sale);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 6);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end.getTime();
}

async function activate(request, env, now) {
  await limit(env, 'activate:' + (request.headers.get('CF-Connecting-IP') ?? 'unknown'));
  const { license, plan = 'legacy', browserToken } = await readBody(request);
  const productId = planProduct(env, plan);
  if (typeof license !== 'string' || !license.trim() || license.length > 128) {
    throw new RequestError(400, 'Ingresa una clave de Gumroad válida.');
  }
  await limit(env, 'license:' + await digest(license.trim().toUpperCase()));
  let result;
  try {
    const response = await fetch('https://api.gumroad.com/v2/licenses/verify', {
      method: 'POST',
      body: new URLSearchParams({
        product_id: productId,
        license_key: license.trim(),
        increment_uses_count: 'false'
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok && response.status !== 404) throw new Error();
    result = await response.json();
  } catch {
    throw new RequestError(503, 'Gumroad no está disponible ahora. Inténtalo de nuevo.');
  }
  const purchase = result?.purchase;
  const id = purchase?.sale_id;
  if (result?.success !== true || purchase?.product_id !== productId ||
      typeof id !== 'string' || !id || id.length > 128) {
    throw new RequestError(403, 'Gumroad no confirmó una compra activa para Scannion Pro.');
  }
  const effectivePlan = purchasedPlan(env, plan, productId, purchase, now);
  const bindBrowser = effectivePlan !== 'legacy';
  const expiry = [
    purchase.subscription_ended_at, purchase.subscription_cancelled_at, purchase.subscription_failed_at
  ].filter(Boolean).map(Date.parse);
  if (expiry.some(value => !Number.isFinite(value))) {
    throw new RequestError(503, 'No se pudo confirmar el plazo de la compra.');
  }
  const planUntil = bindBrowser ? purchaseDeadline(effectivePlan, confirmedSaleDate(purchase, now)) : Infinity;
  const licenseExpiresAt = Math.min(planUntil, ...expiry);
  const expiresAt = Math.min(now + SESSION_MS, licenseExpiresAt);
  if (purchase.refunded || purchase.chargebacked || (purchase.disputed && !purchase.dispute_won) || expiresAt <= now) {
    await env.DB.prepare('DELETE FROM sessions WHERE purchase_id = ?').bind(id).run();
    if (planUntil <= now) throw new RequestError(403, 'El plazo de esta licencia Pro ya venció.');
    throw new RequestError(403, 'Gumroad no confirmó una compra activa para Scannion Pro.');
  }
  if (bindBrowser && (typeof browserToken !== 'string' || !tokenPattern.test(browserToken))) {
    throw new RequestError(400, 'Selecciona tu plan y permite el almacenamiento local para vincular la licencia con este navegador.');
  }
  const token = random(32);
  const browserDigest = bindBrowser ? await digest(browserToken) : null;
  const statements = [
    env.DB.prepare(`
      INSERT INTO purchases (id, last_verified_at, browser_digest) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET last_verified_at = excluded.last_verified_at,
        browser_digest = excluded.browser_digest
      WHERE purchases.browser_digest IS NULL OR purchases.browser_digest = excluded.browser_digest
    `).bind(id, now, browserDigest)
  ];

  if (bindBrowser) {
    // The batch binds atomically and replaces any earlier session only for the same browser.
    statements.push(env.DB.prepare(`
      DELETE FROM sessions WHERE purchase_id = ? AND EXISTS (
        SELECT 1 FROM purchases WHERE id = ? AND browser_digest = ?
      )
    `).bind(id, id, browserDigest));
  }
  statements.push(env.DB.prepare(`
    INSERT INTO sessions (token_digest, purchase_id, expires_at)
    SELECT ?, id, ? FROM purchases WHERE id = ? AND browser_digest IS ?
    RETURNING expires_at
  `).bind(await digest(token), expiresAt, id, browserDigest));

  const results = await env.DB.batch(statements);
  if (!results.at(-1).results.length) {
    throw new RequestError(409, 'Esta licencia está vinculada a otro navegador. Libérala desde ese navegador antes de volver a activarla. Evita compartir tu clave.');
  }
  return { token, expiresAt, licenseExpiresAt: Number.isFinite(licenseExpiresAt) ? licenseExpiresAt : null, browserBound: bindBrowser, plan: effectivePlan };
}

async function session(request, env, now) {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) throw new RequestError(401, 'Activa tu licencia Pro.');
  const hash = await digest(token);
  const row = await env.DB.prepare('SELECT purchase_id FROM sessions WHERE token_digest = ? AND expires_at > ?')
    .bind(hash, now).first();
  if (!row) throw new RequestError(401, 'Tu sesión Pro ya no está activa.');
  return { hash, purchaseId: row.purchase_id };
}

async function issue(request, env, now) {
  const auth = await session(request, env, now);
  await limit(env, 'issue:' + auth.purchaseId);
  const { sha256 } = await readBody(request);
  if (typeof sha256 !== 'string' || !tokenPattern.test(sha256)) {
    throw new RequestError(400, 'Huella SHA-256 no válida.');
  }
  // A retry for the same PDF and purchase returns the original receipt.
  const [insert, select] = await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO receipts (id, purchase_id, pdf_digest, issued_at)
      SELECT ?, purchase_id, ?, ? FROM sessions WHERE token_digest = ? AND expires_at > ?
      ON CONFLICT(purchase_id, pdf_digest) DO NOTHING
    `).bind(random(16), sha256, now, auth.hash, now),
    env.DB.prepare(`
      SELECT r.id, r.issued_at FROM receipts r JOIN sessions s ON s.purchase_id = r.purchase_id
      WHERE s.token_digest = ? AND s.expires_at > ? AND r.pdf_digest = ?
    `).bind(auth.hash, now, sha256)
  ]);
  const receipt = select.results[0];
  if (!insert.success || !receipt) throw new RequestError(401, 'Tu sesión Pro ya no está activa.');
  return { id: receipt.id, issuedAt: receipt.issued_at };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (origin && origin !== env.ALLOWED_ORIGIN) return reply(403, { error: 'Origen no permitido.' });
    if (request.method === 'OPTIONS') return reply(204, null, origin);
    const path = new URL(request.url).pathname;
    const now = Date.now();
    try {
      if (!env.GUMROAD_PRODUCT_ID || !env.DB || !env.PRO_LIMIT) {
        throw new RequestError(503, 'El servicio Pro aún no está configurado.');
      }
      if (request.method === 'GET' && path === '/health') {
        await env.DB.prepare('SELECT browser_digest FROM purchases LIMIT 1').first();
        return reply(200, { status: 'ok' }, origin);
      }
      if (request.method === 'POST' && path === '/v1/activate') {
        return reply(200, await activate(request, env, now), origin);
      }
      if (request.method === 'POST' && path === '/v1/logout') {
        const { hash } = await session(request, env, now);
        await env.DB.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(hash).run();
        return reply(204, null, origin);
      }
      if (request.method === 'POST' && path === '/v1/browser/release') {
        const { hash, purchaseId } = await session(request, env, now);
        const [released] = await env.DB.batch([
          env.DB.prepare(`
            UPDATE purchases SET browser_digest = NULL WHERE id = ? AND browser_digest IS NOT NULL
              AND EXISTS (SELECT 1 FROM sessions WHERE token_digest = ? AND purchase_id = ? AND expires_at > ?)
            RETURNING id
          `).bind(purchaseId, hash, purchaseId, now),
          env.DB.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(hash)
        ]);
        if (!released.results.length) throw new RequestError(409, 'La sesión no tiene un navegador vinculado.');
        return reply(204, null, origin);
      }
      if (request.method === 'POST' && path === '/v1/receipts') {
        return reply(201, await issue(request, env, now), origin);
      }
      const receiptId = path.match(/^\/v1\/receipts\/([a-f0-9]+)$/)?.[1];
      if (request.method === 'GET' && receiptId && receiptPattern.test(receiptId)) {
        await limit(env, 'verify:' + (request.headers.get('CF-Connecting-IP') ?? 'unknown'));
        const receipt = await env.DB.prepare('SELECT pdf_digest, issued_at FROM receipts WHERE id = ?')
          .bind(receiptId).first();
        if (receipt) return reply(200, { sha256: receipt.pdf_digest, issuedAt: receipt.issued_at }, origin);
      }
      return reply(404, { error: 'No se encontró el recurso.' }, origin);
    } catch (error) {
      const status = error instanceof RequestError ? error.status : 503;
      const message = error instanceof RequestError ? error.message : 'El servicio Pro no está disponible.';
      return reply(status, { error: message }, origin);
    }
  },
  async scheduled(_event, env) {
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()).run();
  }
};
