const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi, ADMIN } = require('./harness');

let api;
test.before(async () => { api = await startApi(); });
test.after(async () => { await api?.stop(); });

const refresh = (token) => api.request('POST', '/auth/refresh', { body: { refresh_token: token } });
const logout = (session) => api.request('POST', '/auth/logout', { token: session.access, body: { refresh_token: session.refresh } });

test('logging out of one device leaves the other devices signed in', async () => {
  const pc = await api.login();
  const phone = await api.login();

  assert.equal((await logout(pc)).status, 200);

  assert.equal((await refresh(pc.refresh)).status, 401, 'the session that logged out must be closed');
  assert.equal((await refresh(phone.refresh)).status, 200, 'the other device must stay signed in');
});

test('two tabs refreshing with the same token both stay signed in', async () => {
  const session = await api.login();
  const [a, b] = await Promise.all([refresh(session.refresh), refresh(session.refresh)]);
  assert.deepEqual([a.status, b.status], [200, 200]);

  // Whichever response is stored last must keep working
  assert.equal((await refresh(a.body.data.refresh_token)).status, 200);
  assert.equal((await refresh(b.body.data.refresh_token)).status, 200);
});

test('a rotated token cannot revive a session that was signed out', async () => {
  const session = await api.login();
  const rotated = await refresh(session.refresh);
  await logout({ access: rotated.body.data.access_token, refresh: rotated.body.data.refresh_token });

  assert.equal((await refresh(session.refresh)).status, 401);
  assert.equal((await refresh(rotated.body.data.refresh_token)).status, 401);
});

test('a rotated token stops working once the grace window is over', async () => {
  const { RefreshToken } = require('../models');
  const { hashRefreshToken, ROTATION_GRACE_MS } = require('../services/session.service');
  const session = await api.login();
  await refresh(session.refresh);
  await RefreshToken.update(
    { rotated_at: new Date(Date.now() - ROTATION_GRACE_MS - 1000) },
    { where: { token: hashRefreshToken(session.refresh) } }
  );
  assert.equal((await refresh(session.refresh)).status, 401);
});

test('sessions are listed one per device and "sign out all" closes every one', async () => {
  await api.request('POST', '/auth/revoke-sessions', { token: (await api.login()).access });
  const pc = await api.login();
  const phone = await api.login();
  await refresh(phone.refresh);

  const list = await api.request('GET', '/auth/sessions', { token: pc.access });
  assert.equal(list.body.data.active_count, 2);
  assert.deepEqual(list.body.data.sessions.map((s) => s.is_current), [true, false]);

  await api.request('POST', '/auth/revoke-sessions', { token: pc.access });
  assert.equal((await refresh(pc.refresh)).status, 401);
});

test('changing the password signs out the other devices but not the current one', async () => {
  const pc = await api.login();
  const phone = await api.login();
  const change = (current, next) => api.request('PUT', '/auth/profile', {
    token: pc.access,
    body: { current_password: current, new_password: next }
  });

  assert.equal((await change(ADMIN.password, 'Changed@5678')).status, 200);
  assert.equal((await refresh(phone.refresh)).status, 401);
  assert.equal((await refresh(pc.refresh)).status, 200);
  assert.equal((await change('Changed@5678', ADMIN.password)).status, 200);
});
