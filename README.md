# SMaRT Platform

SMaRT runs the daily work of a flight-simulation test centre: test devices and their shifts, maintenance, spare parts, the technicians' roster, tasks and technical documentation.

| Document | Content |
|---|---|
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | How to use every page |
| [DOCKER.md](DOCKER.md) | Containers, settings, common commands, troubleshooting |
| [docs/synology-ds224-install.md](docs/synology-ds224-install.md) | Installation on a Synology NAS |
| [CLAUDE.md](CLAUDE.md) | Commands and conventions for Claude Code |

---

## Quick start

You only need Docker.

```bash
cp .env.example .env      # then set the passwords and the two JWT secrets
docker compose up -d --build
```

Open http://localhost:4200 and sign in with `admin@smart.local` / `Admin@1234`. That password is published in this repository, so the first thing the platform asks is to choose a new one.

If port 3000 or 3306 is already in use on your PC, change `BACKEND_PORT` or `DB_HOST_PORT` in `.env`.

To try the platform with sample data, load the demo set. **It deletes everything in the database first, accounts included**, and its passwords are public: use it only for demonstrations. The accounts are listed at the top of the file.

```bash
docker compose exec -T db sh -c 'mysql --default-character-set=utf8mb4 -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' < database/demo_presentation_seed.sql
```

---

## Development

### With Docker (no Node.js on the PC)

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build --watch
```

Open http://localhost:4200. Saving a file under `backend/src` restarts the API; saving one under `frontend/src` reloads the page. It uses the same database as the normal stack.

### With Node.js 24

```bash
docker compose up -d db

cd backend
cp .env.example .env      # DB_PASSWORD = MYSQL_PASSWORD of the root .env
npm ci
npm run dev               # http://localhost:3000

cd ../frontend            # in a second terminal
npm ci
npm start                 # http://localhost:4200
```

The development server forwards `/api` and `/socket.io` to the API (`frontend/proxy.conf.js`). It reads the port from `BACKEND_PORT` in the root `.env`; set `API_TARGET` to use another address.

### Checks

| Folder | Command | What it does |
|---|---|---|
| `backend` | `npm run lint` | ESLint |
| `backend` | `npm test` | Unit tests |
| `backend` | `npm run test:integration` | Runs the real API against MySQL |
| `frontend` | `npm run lint` | ESLint, including templates and accessibility |
| `frontend` | `npm test` | Unit tests (Vitest) |
| `frontend` | `npm run build:prod` | Production build with strict type checks |

The integration tests need `DB_HOST`, `DB_USER`, `DB_PASSWORD` and `DB_NAME`. **They delete and recreate that database**, so they only accept a name ending in `_test`.

GitHub Actions runs all of these, and builds both Docker images, on every push and pull request (`.github/workflows/ci.yml`).

---

## Architecture

```
Browser ──► frontend: Nginx + Angular ──/api, /socket.io──► backend: Express ──► MySQL 8.0
```

| Part | Technology |
|---|---|
| Frontend | Angular 22 (standalone components), TypeScript 6 strict, SCSS, Chart.js, TipTap, Mermaid |
| Backend | Node.js 24, Express 4, Sequelize 6, Socket.IO |
| Database | MySQL 8.0 |

```
backend/src/
├── server.js, app.js     Start-up, security headers, CORS, route list
├── config/               Database connection, logger, migrations (migrate.js)
├── middleware/           Authentication, section access, rate limits, validation, audit log
├── routes/, controllers/ One file per area of the API
├── services/             Business rules without HTTP, covered by unit tests
├── models/index.js       All tables and their relations
├── reports/              Every report and export: data, preview, PDF, Word and Excel files
└── __integration__/      Tests that run the API against MySQL

frontend/src/app/
├── app.config.ts         Pages and global providers
├── core/                 API client, sign-in, sockets, guards
├── shared/               Layout, reusable components, utilities
└── features/             One folder per page

database/schema.sql       Base tables for a new installation (same file in docker/mysql/init/);
                          newer changes are applied by the migrations
```

### Test devices and hours

There are three classes of test device: **Test Places**, **IOS Consoles** and **Proc. Devices**. Each one has a daily sheet, split into shifts, with one entry per device:

```
simulator_daily_logs → simulator_daily_shifts → simulator_shift_entries
```

An entry is `READY`, `IN_USE` or `NA`. These rules apply on every page and in every export:

- Only `IN_USE` entries count as **actual testing hours**. A `READY` device is available, not testing.
- A shift that passes midnight belongs to the day it started.

The calculation lives in `backend/src/services/simulator-helpers.service.js`. Use it instead of adding hours up again elsewhere.

The tables `operations`, `operation_types`, `operation_members` and `operation_logs` hold the sorties of an earlier version. They are kept only for their data: no code reads them, and the Test Schedule page (`/operations`) shows the daily sheets.

### Reports

Every export button opens a preview, and the file is saved from there. The code is in `backend/src/reports/`:

| Part | Purpose |
|---|---|
| `definitions/` | One file per report: its data, sections, filters and Excel columns |
| `render/` | Turns any report into PDF, Word or Excel |
| `assets/official-template.docx` | The CAE template. Word files start from it, and the PDF follows the same layout |

The preview shows the real PDF pages, and in Word every title is on the same page as in the PDF. To add a report, write a definition, list it in `definitions/index.js` and place `<app-report-button report="…">` on the page.

### Date filter

The period chosen in the header is shared by the pages that show it:

1. `DateFilterService` keeps the selected range.
2. `ApiService` adds it to each request as `?from=…&to=…`.
3. `parseDateFilter` in the backend checks it and fills `req.dateRange`.
4. Each route applies it to its own date column.

### Database changes

Migrations are in `backend/src/config/migrate.js` and run when the backend starts. To change the schema, add a new migration at the end of the list; never edit one that has already been released.

---

## API access

```
GET  /api/auth/config           → is self-registration enabled?
POST /api/auth/register         → { username, email, password, first_name, last_name }
POST /api/auth/login            → { email, password } → { access_token, refresh_token, user }
POST /api/auth/refresh          → { refresh_token } → new pair of tokens
POST /api/auth/logout           → closes this session only
GET  /api/auth/me               → current user
PUT  /api/auth/profile          → update profile or change password
GET  /api/auth/sessions         → devices signed in to the account
POST /api/auth/revoke-sessions  → sign out every device
```

Every other route needs `Authorization: Bearer <access_token>`.

## Security

- Access tokens last 15 minutes. Refresh tokens last 7 days, change at every use and belong to one session.
- Self-registered accounts are read-only and stay disabled until an administrator activates them. `ALLOW_SELF_REGISTRATION=false` turns registration off.
- An account that still has the published default password can only change it.
- Limits per 15 minutes: 1500 API requests per signed-in user and 50 failed logins per IP address (`API_RATE_LIMIT`, `LOGIN_RATE_LIMIT`).
- Permissions depend on the role (`admin`, `manager`, `tech`, `viewer`) and on the sections visible to the user.
- Changes and refused requests are recorded in the audit log.

Before going online, follow the [production checklist](DOCKER.md#production-checklist).
