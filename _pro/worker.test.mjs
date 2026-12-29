import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from './worker.mjs';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('./migrations/0001_pro.sql', import.meta.url), 'utf8'));
const statement = (sql, args = []) => ({
  bind: (...values) => statement(sql, values),
  first: async () => db.prepare(sql).get(...args),
  run: async () => { db.prepare(sql).run(...args); return { success: true }; },
  all: async () => ({ success: true, results: db.prepare(sql).all(...args) }),
  isRead: /^\s*SELECT/i.test(sql),
});
let allowed = true;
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
  PRO_LIMIT: { limit: async () => ({ success: allowed }) }
};
const request = (path, { method = 'GET', data, token, origin = env.ALLOWED_ORIGIN } = {}) => {
  const headers = { Origin: origin };
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return worker.fetch(new Request(`https://worker.example${path}`, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data)
  }), env);
};
const activate = license => request('/v1/activate', { method: 'POST', data: { license } });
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
