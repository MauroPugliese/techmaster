# SMaRT with Docker

For a Synology NAS, follow [docs/synology-ds224-install.md](docs/synology-ds224-install.md).

## Containers

| Service | Image | Address on the host | Role |
|---|---|---|---|
| `frontend` | Nginx (unprivileged) with the compiled Angular app | `4200` → container `8080` | Serves the pages and forwards `/api` and `/socket.io` to the backend |
| `backend` | Node.js 24 | `127.0.0.1:3000` | API, live updates, exports |
| `db` | MySQL 8.0 | `127.0.0.1:3306` | Data, kept in the `smart_mysql_data` volume |
| `adminer` | Adminer (optional) | `127.0.0.1:8081` | Database browser |

People only need the frontend address. The backend and the database are reachable from the host itself, not from the network.

They start in order: the backend waits for MySQL to be healthy, the frontend waits for the backend.

## First start

```bash
cp .env.example .env      # then set the passwords and the two JWT secrets
docker compose up -d --build
docker compose ps         # all services should become "healthy"
```

Generate each JWT secret with `openssl rand -hex 32`. The backend refuses to start in production with a missing, short or placeholder secret, or with two identical ones.

Open http://localhost:4200 and sign in with `admin@smart.local` / `Admin@1234`. The platform asks for a new password before anything else.

## Which files to combine

| Purpose | Command |
|---|---|
| Normal use | `docker compose up -d --build` |
| Development with live reload | `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build --watch` |
| Production: memory limits, read-only containers | `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build` |
| Frontend already compiled on a PC (`build-for-nas.ps1`) | `docker compose -f docker-compose.yml -f docker-compose.prebuilt.yml up -d --build` |

These share the same containers and database, so run one at a time. After development, go back with the normal command.

## Settings (`.env`)

| Variable | Description | Default |
|---|---|---|
| `MYSQL_ROOT_PASSWORD` | MySQL root password | **must set** |
| `MYSQL_DATABASE`, `MYSQL_USER` | Database and user of the application | `smart` in `.env.example` |
| `MYSQL_PASSWORD` | Password of that user | **must set** |
| `DB_HOST_PORT` | Where MySQL is reachable on the host | `127.0.0.1:3306` |
| `NODE_ENV` | Backend mode | `production` |
| `BACKEND_PORT` | Host port of the API | `3000` |
| `BACKEND_BIND_HOST` | Host address of the API | `127.0.0.1` |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Keys that sign the sessions, different from each other | **must set** |
| `JWT_EXPIRES_IN` | Life of an access token | `15m` |
| `LOG_LEVEL` | Backend log detail | `info` |
| `FRONTEND_PORT` | Host port of the web interface | `4200` |
| `FRONTEND_ORIGIN` | Address people type in the browser | `http://localhost:4200` |
| `CORS_ORIGINS` | Several addresses, separated by commas (replaces `FRONTEND_ORIGIN`) | empty |
| `FRONTEND_API_URL` | API address compiled into the frontend | `/api` |
| `TRUST_PROXY_HOPS` | `1` behind the bundled Nginx, `2` with another proxy in front | `1` |
| `ENABLE_HSTS` | `true` only when the site is served over HTTPS | `false` |
| `ALLOW_SELF_REGISTRATION` | "Create account" on the sign-in page; an administrator activates each account | `true` |
| `API_RATE_LIMIT` | API requests per signed-in user every 15 minutes | `1500` |
| `LOGIN_RATE_LIMIT` | Failed logins per IP address every 15 minutes | `50` |
| `INSTALL_LIBREOFFICE` | `true` makes the daily maintenance PDFs follow the company Word templates; the backend image grows by about 1.4 GB | `false` |
| `ADMINER_PORT` | Host port of Adminer | `8081` |
| `IMAGE_TAG` | Tag of the built images | `latest` |

After a change, run `docker compose up -d`. Add `--build` for `FRONTEND_API_URL` and `INSTALL_LIBREOFFICE`, which are part of the images.

## Common commands

```bash
docker compose logs -f backend            # follow the API log
docker compose up -d --build backend      # rebuild one service
docker compose down                       # stop everything, keep the data
docker compose --profile tools up -d adminer   # database browser on http://localhost:8081
```

In Adminer use server `db` and the `MYSQL_USER`, `MYSQL_PASSWORD` and `MYSQL_DATABASE` values of `.env`.

### Backup and restore

```bash
./setup.sh backup-db backups/smart.sql
./setup.sh restore-db backups/smart.sql    # overwrites the current data
```

On Windows use `.\setup.bat` with the same arguments.

### Update

Back up first, then:

```bash
git pull
docker compose up -d --build
```

The backend applies the new database migrations when it starts.

### Start again from an empty database

**This deletes all the data.** MySQL reads `docker/mysql/init/01-schema.sql` only when its volume is empty.

```bash
docker compose down -v
docker compose up -d --build
```

## Production checklist

- [ ] Strong, different values for the two MySQL passwords and the two JWT secrets
- [ ] `FRONTEND_ORIGIN` set to the exact address people use, with `https://` if there is one
- [ ] `TRUST_PROXY_HOPS=2` when another proxy (for example Synology's) is in front, `ENABLE_HSTS=true` once HTTPS works
- [ ] `ALLOW_SELF_REGISTRATION=false` if people should not request accounts
- [ ] Default administrator password changed
- [ ] MySQL and the API still bound to `127.0.0.1`
- [ ] A scheduled backup, restored at least once as a test

## Troubleshooting

| Symptom | What to do |
|---|---|
| `port is already allocated` | Another program uses the port: change `FRONTEND_PORT`, `BACKEND_PORT` or `DB_HOST_PORT` |
| `backend` keeps restarting | Read `docker compose logs backend`; it names the setting that is missing or too weak |
| `Access denied for user` | The MySQL passwords were changed in `.env` after the first start. The volume keeps the old ones: put them back or change them in MySQL too |
| The page opens but sign-in fails with a CORS error | `FRONTEND_ORIGIN` must match the address in the browser, port included |
| Sign-in answers "Too many…" | Too many failed logins from that network: wait 15 minutes |
| `World-writable config file … is ignored` in the MySQL log | Happens when the project is on a Windows disk. MySQL runs with its default memory settings, which is fine on a development PC |
