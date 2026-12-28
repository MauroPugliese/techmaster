# SMaRT Platform

Angular 22 + Express 4 + MySQL 8.0 platform for a flight-simulation test centre. For structure and architecture read `README.md`.

## Commands

- Development with live reload: `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build --watch`
- Backend checks, in `backend/`: `npm run lint`, `npm test`, `npm run test:integration`
- Frontend checks, in `frontend/`: `npm run lint`, `npm test`, `npm run build:prod`
- IMPORTANT: `test:integration` drops and recreates `DB_NAME`. Only use a throwaway database ending in `_test`.
- Without Node.js on the machine, run them in a `node:24` container.

Run the checks of the part you changed before finishing. CI runs all of them.

## Domain rules

- Test devices are Test Places, IOS Consoles and Proc. Devices (table `simulators`, column `station_kind`).
- Test shifts are `simulator_daily_logs` → `simulator_daily_shifts` → `simulator_shift_entries`. `shifts` is the technicians' roster, a different thing.
- Only `IN_USE` entries count as actual testing hours, never `READY`. A shift that passes midnight belongs to the day it started.
- Hours are calculated only in `backend/src/services/simulator-helpers.service.js`. Pages, analytics and exports must reuse it.
- The tables `operations` and `operation_*` hold the retired sorties and no code reads them. Do not build on them; the page at `/operations` shows the daily sheets.

## Conventions

- Schema change: add a new migration at the end of `backend/src/config/migrate.js` and update `models/index.js`. Never edit a released migration.
- `database/schema.sql` is the starting point (migrations 1-12); newer changes exist only as migrations. It must stay identical to `docker/mysql/init/01-schema.sql`.
- Every API route is protected by `authenticate`, then `requireSectionAccess` or `authorize(...)`. Hiding a button is not a permission check.
- New dependency versions must keep `npm audit` clean; `overrides` in `backend/package.json` pins patched versions.
- Frontend components are standalone, declare `changeDetection`, and use `@if` / `@for`. TypeScript and templates are strict: fix the type instead of using `any` or `!`.
- `localhost` addresses never go in frontend code: the API is always `/api`, forwarded by Nginx or `proxy.conf.js`.
- Reports and exports are one definition each in `backend/src/reports/definitions`, drawn in the official CAE template. The preview is the real PDF; Excel has only plain data. A filter used by a page must also exist in its report.
- Report files are sent inside JSON (base64): download managers intercept PDF responses.
- The interface is in English.
- Commit messages follow `type(scope): summary`.
