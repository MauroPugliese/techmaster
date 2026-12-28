// Proxy of the development server (ng serve): the browser talks to one address only,
// exactly as it does behind Nginx in production.
// The API address is API_TARGET when set, otherwise the BACKEND_PORT of the root .env file.
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');

function backendPort() {
  const envFile = resolve(__dirname, '../.env');
  const match = existsSync(envFile) && readFileSync(envFile, 'utf8').match(/^\s*BACKEND_PORT\s*=\s*(\d+)/m);
  return match ? match[1] : '3000';
}

const target = process.env.API_TARGET || `http://localhost:${backendPort()}`;

module.exports = {
  '/api': { target, secure: false },
  '/socket.io': { target, secure: false, ws: true }
};
