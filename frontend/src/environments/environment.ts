// =============================================================================
// environment.ts  — Development
// Used by:  ng serve / ng build (default)
// Requests go through the dev server, which forwards them to the API (proxy.conf.js).
// =============================================================================
export const environment = {
  production: false,
  apiUrl: '/api',
  appName: 'SMaRT',
  version: '1.0.0',
};
