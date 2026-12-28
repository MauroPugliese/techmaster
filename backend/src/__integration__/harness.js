// =============================================================================
// Integration test harness: real Express app + real MySQL.
// Requires a throwaway database whose name ends with "_test" (it is recreated).
// =============================================================================
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

process.env.JWT_SECRET ||= 'integration-access-secret-0123456789abcdef';
process.env.JWT_REFRESH_SECRET ||= 'integration-refresh-secret-0123456789abcdef';
process.env.LOG_LEVEL ||= 'error';

const ADMIN = { email: 'admin@smart.local', password: 'Admin@1234' };

async function resetDatabase() {
  const name = String(process.env.DB_NAME || '');
  if (!/_test$/.test(name)) {
    throw new Error(`Refusing to reset database "${name}": integration tests need a DB_NAME ending with "_test".`);
  }
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true
  });
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\`; CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; USE \`${name}\`;`);
    const schema = fs.readFileSync(path.resolve(__dirname, '../../../database/schema.sql'), 'utf8');
    await conn.query(schema.replace(/^\s*(CREATE DATABASE|USE)\b[^;]*;/gim, ''));
  } finally {
    await conn.end();
  }
}

/** `adminReady` skips the forced change of the default password. */
async function startApi({ adminReady = false } = {}) {
  await resetDatabase();
  const { runMigrations } = require('../config/migrate');
  await runMigrations();
  if (adminReady) {
    const { User } = require('../models');
    await User.update({ must_change_password: false }, { where: { email: ADMIN.email } });
  }

  const app = require('../app');
  const { initSocket } = require('../config/socket');
  const { sequelize } = require('../config/database');
  const server = http.createServer(app);
  const io = initSocket(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const request = async (method, url, { token, body, headers } = {}) => {
    const res = await fetch(`${origin}/api${url}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON response */ }
    return { status: res.status, body: json, headers: res.headers };
  };

  const login = async (credentials = ADMIN) => {
    const res = await request('POST', '/auth/login', { body: credentials });
    return { status: res.status, body: res.body, access: res.body?.data?.access_token, refresh: res.body?.data?.refresh_token };
  };

  const stop = async () => {
    await new Promise((resolve) => io.close(resolve));
    await sequelize.close();
  };

  return { origin, request, login, stop };
}

module.exports = { startApi, ADMIN };
