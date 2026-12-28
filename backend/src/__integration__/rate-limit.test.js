process.env.API_RATE_LIMIT = '12';
process.env.LOGIN_RATE_LIMIT = '3';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi, ADMIN } = require('./harness');

let api;
let admin;
let colleague;
test.before(async () => {
  api = await startApi();
  admin = await api.login();
  const { User } = require('../models');
  const { password_hash } = await User.findOne({ where: { email: ADMIN.email } });
  await User.create({
    role_id: 1, username: 'colleague', email: 'colleague@smart.local', password_hash, first_name: 'C', last_name: 'C'
  });
  colleague = await api.login({ ...ADMIN, email: 'colleague@smart.local' });
});
test.after(async () => { await api?.stop(); });

const me = (token) => api.request('GET', '/auth/me', { token });

test('a busy user does not block colleagues on the same IP address', async () => {
  const statuses = [];
  for (let i = 0; i < 13; i += 1) statuses.push((await me(admin.access)).status);
  assert.deepEqual([...new Set(statuses.slice(0, 12))], [200]);
  assert.equal(statuses[12], 429);
  assert.equal((await me(colleague.access)).status, 200);
});

test('a refused request says when to try again', async () => {
  const res = await me(admin.access);
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) > 0);
});

test('a forged token is counted on the IP address, not on the user it names', () => {
  const jwt = require('jsonwebtoken');
  const { apiKey } = require('../middleware/rate-limit.middleware');
  const request = (token) => ({ ip: '10.0.0.9', headers: { authorization: `Bearer ${token}` } });
  assert.equal(apiKey(request(jwt.sign({ id: 1, type: 'access' }, 'wrong-secret'))), 'ip:10.0.0.9');
  assert.equal(apiKey(request(admin.access)), 'user:1');
});

test('health checks are never limited', async () => {
  for (let i = 0; i < 15; i += 1) assert.equal((await api.request('GET', '/health')).status, 200);
});

test('only failed logins use up the login limit', async () => {
  const wrong = (n) => api.login({ email: `nobody${n}@smart.local`, password: 'x' });
  assert.deepEqual([(await wrong(1)).status, (await wrong(2)).status, (await wrong(3)).status], [401, 401, 401]);
  assert.equal((await wrong(4)).status, 429);
});
