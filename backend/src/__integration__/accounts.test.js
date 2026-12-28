process.env.ALLOW_SELF_REGISTRATION = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi, ADMIN } = require('./harness');

const NEW_ADMIN_PASSWORD = 'Changed@5678';
const APPLICANT = {
  username: 'new-person', email: 'New.Person@smart.local', password: 'Welcome@2026',
  first_name: 'New', last_name: 'Person'
};

let api;
test.before(async () => { api = await startApi(); });
test.after(async () => { await api?.stop(); });

test('the default administrator password only allows changing it', async () => {
  const session = await api.login();
  assert.equal(session.body.data.user.must_change_password, true);

  const blocked = await api.request('GET', '/dashboard/overview', { token: session.access });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');

  const change = (new_password) => api.request('PUT', '/auth/profile', {
    token: session.access, body: { current_password: ADMIN.password, new_password }
  });
  assert.equal((await change(ADMIN.password)).status, 400, 'the same password is not a change');

  const changed = await change(NEW_ADMIN_PASSWORD);
  assert.equal(changed.status, 200);
  assert.equal(changed.body.data.must_change_password, false);
  assert.equal((await api.request('GET', '/dashboard/overview', { token: session.access })).status, 200);
});

test('a person can register, waits for activation, then signs in with read-only access', async () => {
  assert.equal((await api.request('GET', '/auth/config')).body.data.registration_enabled, true);

  const registered = await api.request('POST', '/auth/register', { body: { ...APPLICANT, role_id: 1, is_active: true } });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.data.pending_activation, true);
  assert.equal(registered.body.data.user.role.name, 'viewer', 'the role cannot be chosen by the applicant');
  assert.equal(registered.body.data.access_token, undefined);

  const early = await api.login(APPLICANT);
  assert.equal(early.status, 403);
  assert.match(early.body.message, /waiting for an administrator/);

  const admin = await api.login({ ...ADMIN, password: NEW_ADMIN_PASSWORD });
  const notifications = await api.request('GET', '/notifications', { token: admin.access });
  const notice = notifications.body.data.find((n) => n.type === 'USER_REGISTRATION');
  assert.match(notice.title, /New Person/);

  const id = registered.body.data.user.id;
  assert.equal((await api.request('PATCH', `/admin/users/${id}/toggle`, { token: admin.access })).status, 200);

  const session = await api.login(APPLICANT);
  assert.equal(session.status, 200);
  assert.equal((await api.request('GET', '/dashboard/overview', { token: session.access })).status, 200);
  assert.equal((await api.request('POST', '/tasks', { token: session.access, body: { title: 'x' } })).status, 403);
});

test('an email or username already in use cannot be registered again', async () => {
  const again = await api.request('POST', '/auth/register', { body: { ...APPLICANT, username: 'someone-else' } });
  assert.equal(again.status, 409);
});

test('registration can be switched off', async () => {
  process.env.ALLOW_SELF_REGISTRATION = 'false';
  const res = await api.request('POST', '/auth/register', { body: { ...APPLICANT, email: 'x@smart.local', username: 'other' } });
  assert.equal(res.status, 403);
  assert.equal((await api.request('GET', '/auth/config')).body.data.registration_enabled, false);
});
