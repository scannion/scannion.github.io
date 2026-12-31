import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from './worker.mjs';

const db = new DatabaseSync(':memory:');
for (const file of ['0001_pro.sql', '0002_browser_activation.sql']) {
  db.exec(readFileSync(new URL(`./migrations/${file}`, import.meta.url), 'utf8'));
}
const statement = (sql, args = []) => ({
  bind: (...values) => statement(sql, values),
  first: async () => db.prepare(sql).get(...args),
  run: async () => { db.prepare(sql).run(...args); return { success: true }; },
  all: async () => ({ success: true, results: db.prepare(sql).all(...args) }),
  isRead: /^\s*SELECT|\bRETURNING\b/i.test(sql),
});
let allowed = true;
const rateKeys = [];
const env = {
  GUMROAD_PRODUCT_ID: 'verified-product',
  ALLOWED_ORIGIN: 'https://scannion.github.io',
  DB: {
    prepare: statement,
    batch: async statements => {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const stmt of statements) results.push(await (stmt.isRead ? stmt.all() : stmt.run()));
        db.exec('COMMIT');
        return results;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  },
  PRO_LIMIT: { limit: async ({ key }) => { rateKeys.push(key); return { success: allowed }; } }
};
const request = (path, { method = 'GET', data, token, origin = env.ALLOWED_ORIGIN, ip = '192.0.2.1' } = {}) => {
  const headers = { Origin: origin, 'CF-Connecting-IP': ip };
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return worker.fetch(new Request(`https://worker.example${path}`, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data)
  }), env);
};
const activate = (license, plan, browserToken, ip) => request('/v1/activate', { method: 'POST', data: { license, plan, browserToken }, ip });
const issue = (token, sha256 = 'a'.repeat(64)) =>
  request('/v1/receipts', { method: 'POST', data: { sha256 }, token });

test('Pro: la compra valida, el servidor protege la constancia y D1 evita duplicados', async t => {
  let gumroadCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    gumroadCalls++;
    assert.equal(url, 'https://api.gumroad.com/v2/licenses/verify');
    assert.equal(options.body.get('product_id'), env.GUMROAD_PRODUCT_ID);
    assert.equal(options.body.get('increment_uses_count'), 'false');
    const key = options.body.get('license_key');
    if (key === 'upstream-down') return new Response(null, { status: 503 });
    if (!['synthetic-valid', 'wrong-product', 'refunded', 'expired'].includes(key)) {
      return Response.json({ success: false }, { status: 404 });
    }
    return Response.json({
      success: true, purchase: {
        sale_id: 'fixture-purchase', email: 'fixture@example.invalid',
        product_id: key === 'wrong-product' ? 'another-product' : env.GUMROAD_PRODUCT_ID,
        refunded: key === 'refunded',
        subscription_ended_at: key === 'expired' ? '2000-01-01T00:00:00Z' : null
      }
    });
  });
  assert.equal((await request('/health')).status, 200);
  assert.equal((await request('/v1/activate', { method: 'OPTIONS' })).headers.get('Access-Control-Allow-Origin'), env.ALLOWED_ORIGIN);
  assert.equal((await request('/v1/activate', { method: 'POST', origin: 'https://elsewhere.example', data: { license: 'synthetic-valid' } })).status, 403);
  assert.equal(gumroadCalls, 0);
  assert.equal((await issue('f'.repeat(64))).status, 401);
  assert.equal((await activate('SCAN-PRO-2026')).status, 403);
  assert.equal((await activate('wrong-product')).status, 403);
  assert.equal((await activate('expired')).status, 403);
  assert.equal((await activate('upstream-down')).status, 503);
  assert.equal((await activate('z'.repeat(1200))).status, 413);
  allowed = false;
  assert.equal((await activate('synthetic-valid')).status, 429);
  allowed = true;
  const verified = await activate('synthetic-valid');
  assert.equal(verified.status, 200);
  const { token, expiresAt } = await verified.json();
  const row = db.prepare('SELECT * FROM sessions').get();
  assert.notEqual(row.token_digest, token);
  assert.equal(row.expires_at, expiresAt);
  assert.equal((await issue(token, 'invalid-digest')).status, 400);
  const first = await issue(token);
  assert.equal(first.status, 201);
  const receipt = await first.json();
  assert.deepEqual(await (await issue(token)).json(), receipt);
  const publicReceipt = await request(`/v1/receipts/${receipt.id}`);
  assert.deepEqual(await publicReceipt.json(), { sha256: 'a'.repeat(64), issuedAt: receipt.issuedAt });
  assert.equal(db.prepare('SELECT count(*) AS n FROM receipts').get().n, 1);
  assert.equal((await request('/v1/logout', { token, method: 'POST' })).status, 204);
  assert.equal((await issue(token)).status, 401);
  const another = await (await activate('synthetic-valid')).json();
  assert.equal((await activate('refunded')).status, 403);
  assert.equal((await issue(another.token)).status, 401);
  const stale = await (await activate('synthetic-valid')).json();
  db.exec('UPDATE sessions SET expires_at = 0');
  assert.equal((await issue(stale.token)).status, 401);
  await worker.scheduled({}, env);
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0);
});

test('Plazos y navegador: vinculación exclusiva, traslado voluntario y límite de intentos por IP', async t => {
  const now = Date.parse('2026-09-15T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const sales = {
    thirty: ['sale-30', 'product-30', '2026-08-20T13:25:00Z'],
    six: ['sale-6', 'product-6', '2026-08-31T06:15:00Z'],
    oneEighty: ['sale-180', 'product-6', '2026-09-01T05:00:00Z'],
    old: ['sale-expired', 'product-30', '2026-07-10T13:25:00Z'],
    invalidDate: ['sale-invalid-date', 'product-6', 'not-a-date'],
    short: ['sale-short', 'product-30', '2026-08-16T13:00:00Z']
  };
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const sale = sales[body.get('license_key')];
    if (!sale || body.get('product_id') !== sale[1]) return Response.json({ success: false }, { status: 404 });
    const [sale_id, product_id, sale_timestamp] = sale;
    return Response.json({ success: true, purchase: { sale_id, product_id, sale_timestamp } });
  });

  const browserA = '1'.repeat(64), browserB = '2'.repeat(64);
  assert.equal((await activate('thirty', 'pro30', browserA)).status, 400);
  env.GUMROAD_PRODUCT_30_ID = 'product-30';
  env.GUMROAD_PRODUCT_6_ID = 'product-6';
  env.GUMROAD_PRO180_START_AT = '2026-09-01T00:00:00-05:00';
  try {
    assert.equal((await activate('thirty', 'legacy')).status, 403);
    assert.equal((await activate('thirty', 'pro6', browserA)).status, 403);
    assert.equal((await activate('thirty', 'pro30')).status, 400);
    assert.equal((await activate('old', 'pro30', browserA)).status, 403);
    assert.equal((await activate('invalidDate', 'pro6', browserA)).status, 503);

    const first = await activate('thirty', 'pro30', browserA, '192.0.2.1');
    assert.equal(first.status, 200);
    const a = await first.json();
    assert.equal(a.browserBound, true);
    assert.equal(a.licenseExpiresAt, Date.parse('2026-09-19T13:25:00Z'));
    assert.equal(a.expiresAt, now + 8 * 60 * 60 * 1000);
    assert.notEqual(db.prepare('SELECT browser_digest FROM purchases WHERE id = ?').get('sale-30').browser_digest, browserA);

    rateKeys.length = 0;
    const shared = await activate('thirty', 'pro30', browserB, '203.0.113.2');
    assert.equal(shared.status, 409);
    assert.match((await shared.json()).error, /otro navegador/);
    assert.equal((await activate('thirty', 'pro30', browserB, '192.0.2.1')).status, 409);
    assert.equal(rateKeys[0], 'activate:203.0.113.2');
    assert.equal(rateKeys[2], 'activate:192.0.2.1');
    assert.equal(rateKeys[1], rateKeys[3]);
    assert.match(rateKeys[1], /^license:[0-9a-f]{64}$/);
    assert.equal((await issue(a.token)).status, 201);

    const newNetwork = await activate('thirty', 'pro30', browserA, '203.0.113.2');
    assert.equal(newNetwork.status, 200);
    const current = await newNetwork.json();
    assert.equal((await issue(a.token)).status, 401);
    assert.equal((await request('/v1/browser/release', { method: 'POST', token: a.token })).status, 401);
    assert.equal((await request('/v1/browser/release', { method: 'POST', token: current.token })).status, 204);
    assert.equal((await issue(current.token)).status, 401);
    assert.equal((await activate('thirty', 'pro30', browserB)).status, 200);

    const halfYear = await (await activate('six', 'pro6', browserA)).json();
    assert.equal(halfYear.licenseExpiresAt, Date.parse('2027-02-28T06:15:00Z'));
    assert.equal(halfYear.plan, 'pro6');
    const exact = await (await activate('oneEighty', 'pro6', browserA)).json();
    assert.equal(exact.plan, 'pro180');
    assert.equal(exact.licenseExpiresAt, Date.parse('2027-02-28T05:00:00Z'));
    const nearEnd = await (await activate('short', 'pro30', browserA)).json();
    assert.equal(nearEnd.expiresAt, Date.parse('2026-09-15T13:00:00Z'));
  } finally {
    delete env.GUMROAD_PRODUCT_30_ID;
    delete env.GUMROAD_PRODUCT_6_ID;
    delete env.GUMROAD_PRO180_START_AT;
  }
});

test('Producto reutilizado: las condiciones se determinan por la fecha de compra verificada', async t => {
  let now = Date.parse('2026-12-30T10:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const sales = {
    'before-launch': '2026-12-30T04:59:59Z',
    'at-launch': '2026-12-30T05:00:00Z',
    'no-date': null
  };
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const key = body.get('license_key');
    assert.equal(body.get('product_id'), env.GUMROAD_PRODUCT_ID);
    return Response.json({
      success: true,
      purchase: { sale_id: 'reused-' + key, product_id: env.GUMROAD_PRODUCT_ID, sale_timestamp: sales[key] }
    });
  });
  env.GUMROAD_PRODUCT_30_ID = env.GUMROAD_PRODUCT_ID;
  env.GUMROAD_PRO30_START_AT = '2026-12-30T00:00:00-05:00';
  try {
    const legacy = await (await activate('before-launch', 'legacy')).json();
    assert.equal(legacy.licenseExpiresAt, null);
    assert.equal(legacy.browserBound, false);
    const oldFromNewOption = await (await activate('before-launch', 'pro30')).json();
    assert.equal(oldFromNewOption.licenseExpiresAt, null);
    const device = '3'.repeat(64);
    assert.equal((await activate('at-launch', 'legacy')).status, 400);
    const pro = await (await activate('at-launch', 'pro30', device)).json();
    assert.equal(pro.licenseExpiresAt, Date.parse('2027-01-29T05:00:00Z'));
    assert.equal(pro.browserBound, true);
    const sameTerms = await (await activate('at-launch', 'legacy', device)).json();
    assert.equal(sameTerms.licenseExpiresAt, pro.licenseExpiresAt);
    assert.equal((await activate('at-launch', 'legacy', '4'.repeat(64))).status, 409);
    assert.equal((await issue(pro.token)).status, 401);
    assert.equal((await activate('no-date', 'legacy')).status, 503);
    now = Date.parse('2027-01-29T05:00:00Z');
    assert.equal((await activate('at-launch', 'legacy', device)).status, 403);
    assert.equal((await activate('at-launch', 'pro30', device)).status, 403);
    delete env.GUMROAD_PRO30_START_AT;
    assert.equal((await activate('before-launch', 'legacy')).status, 503);
  } finally {
    delete env.GUMROAD_PRODUCT_30_ID;
    delete env.GUMROAD_PRO30_START_AT;
  }
});
