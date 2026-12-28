# Synology DS224+ Install Guide

SMaRT runs on a Synology DS224+ with Container Manager, using the Docker setup in this repository.

## 1. Prepare the NAS

1. Update DSM to the latest stable release.
2. Install `Container Manager` from Package Center.
3. Create a shared folder such as `docker/smart` and copy this repository into it.
4. Enable SSH in DSM (`Control Panel > Terminal & SNMP`) to run the commands below.
5. Reserve a fixed LAN address for the NAS in your router.

## 2. Create the settings file

Copy `.env.example` to `.env` in the project folder and set:

- `MYSQL_ROOT_PASSWORD` and `MYSQL_PASSWORD`
- `JWT_SECRET` and `JWT_REFRESH_SECRET`: two different values, each from `openssl rand -hex 32`
- `FRONTEND_ORIGIN=http://YOUR_NAS_IP:4200`

Leave the other values as they are. [DOCKER.md](../DOCKER.md#settings-env) describes all of them.

## 3. Build and start

### Option A: compile the frontend on your PC (recommended)

Compiling Angular needs more memory than a DS224+ usually has free. On a Windows PC, in the project folder:

```powershell
.\build-for-nas.ps1
```

The PC needs Docker Desktop or Node.js 24. The script reads `FRONTEND_API_URL` from the `.env` on the PC and uses `/api` when there is none.

Copy the project to the NAS, including `docker/prebuilt-frontend`. Leave out the `node_modules` folders, and keep the `.env` already on the NAS. Then, on the NAS:

```bash
docker compose -f docker-compose.yml -f docker-compose.prebuilt.yml up -d --build
```

### Option B: compile everything on the NAS

```bash
docker compose up -d --build
```

If your DSM only has the older command, write `docker-compose` instead of `docker compose`.

## 4. First access

1. Wait until `docker compose ps` shows all the services as `healthy`.
2. Open `http://YOUR_NAS_IP:4200`.
3. Sign in with `admin@smart.local` / `Admin@1234`.
4. Choose a new password. The platform does nothing else until you do, because the default one is public.

Colleagues can use **Create account** on the sign-in page. Their accounts are read-only and stay disabled until you activate them in `Admin Settings > Users`, where you also assign the role. To turn this off, set `ALLOW_SELF_REGISTRATION=false`.

## 5. Optional: HTTPS address with the Synology reverse proxy

For an address such as `https://smart.yourdomain.com`:

1. Go to `Control Panel > Login Portal > Advanced > Reverse Proxy`.
2. Create one rule:
   - Source: `https://smart.yourdomain.com`
   - Destination: `http`, `localhost`, port `4200`
3. In the rule, open `Custom Header > Create > WebSocket`. Live notifications need it.
4. Change `.env`, then run the start command of step 3 again:

```env
FRONTEND_ORIGIN=https://smart.yourdomain.com
TRUST_PROXY_HOPS=2
ENABLE_HSTS=true
```

The API goes through the same address, so it needs no rule of its own.

## 6. Security

- Do not open MySQL (`3306`) or the API (`3000`) on the router. Both only listen on the NAS itself.
- Keep `.env` out of shared folders and public backups.

## 7. Back up and update

```bash
./setup.sh backup-db backups/smart.sql
```

Then copy the new version of the project, keeping your `.env`, and run the start command of step 3 again. Database changes are applied when the backend starts.

## 8. Common problems

- **The page opens but sign-in fails:** `FRONTEND_ORIGIN` must be exactly the address in the browser, port included.
- **`backend` is unhealthy:** read `docker compose logs backend`; it names the setting that is missing or too weak.
- **`db` fails on the first start:** check that the passwords in `.env` are set and that there is free space.
- **Reverse proxy errors:** the destination must be port `4200`. Port `8080` only exists inside the container.
- **Notifications only appear after a page reload:** the WebSocket header of step 5 is missing.
