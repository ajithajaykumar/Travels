# KGR Travels: Production Server Guide (AWS Lightsail, no Docker)

This guide explains how the live site **https://kgrtravels.in** is hosted. It covers the server and the software
installed on it, the domain at GoDaddy, how to deploy and update, and how to check that everything is healthy.
It is written so that someone new to the project can pick it up.

> **This repository is public.** Never add passwords, keys, tokens or the contents of `.env` to this file or to
> any other file in the repo. Secrets live only on the server, in `/opt/kgr-travels/.env`. Ask the owner for access.

Last checked against the live server: **2026-12-15**, live code commit `72b11fa7` (branch `develop`).

---

## 1. The big picture

```mermaid
flowchart LR
  U["Visitor's browser"] -->|"kgrtravels.in"| DNS["GoDaddy DNS"]
  DNS -->|"A record 15.252.252.183"| FW["Lightsail firewall<br>ports 22, 80, 443"]
  FW --> NG["nginx (ports 80/443)<br>HTTPS, security headers,<br>rate limits, caching"]
  NG -->|"/, /admin, /assets, /images"| WWW["/var/www/kgr-travels<br>built React website"]
  NG -->|"/api/*, /uploads/*"| API["uvicorn on 127.0.0.1:8000<br>FastAPI backend, 2 workers<br>(systemd: kgr-backend)"]
  API --> PG[("PostgreSQL 16<br>database aurelia_db")]
  API --> RD[("Redis 7<br>rate-limit counters")]
  API --> UP["/var/lib/kgr-travels/uploads<br>uploaded images"]
```

- **One small server runs everything.** There is no Docker; every program is installed directly on Ubuntu.
  This was the owner's choice: it is simpler and cheaper on a 1 GB machine.
- **nginx is the only program the internet can reach** (ports 80 and 443). PostgreSQL, Redis and the backend
  listen on `127.0.0.1` only, so they can't be reached from outside.
- **The website is built on a laptop** (`npm run build`), not on the server. Node.js is not installed on the server.
- The backend code still uses the template's old internal names (`aurelia_*` for the database and cookies).
  They are internal only; don't rename them on a live system.

## 2. Quick facts

| Item | Value |
|---|---|
| Provider | AWS Lightsail, region Mumbai (`ap-south-1`) |
| Plan | 1 GB RAM, 2 vCPU, 40 GB SSD (+ 2 GB swap file) |
| Operating system | Ubuntu 24.04.5 LTS, kernel 7.0.0-1021-aws |
| Static IP | `15.252.252.183` (Lightsail static IP, attached to the instance) |
| Domain | `kgrtravels.in` and `www.kgrtravels.in` (registered at GoDaddy) |
| Server time zone | `Asia/Kolkata` (IST) |
| SSH | user `ubuntu`, key-only login (the Lightsail default key for `ap-south-1`; ask the owner) |
| Backend service | `kgr-backend` (systemd) |
| Live code version | written in `/opt/kgr-travels/DEPLOYED_COMMIT` |

## 3. Domain and DNS (GoDaddy)

The domain was bought at GoDaddy and still uses **GoDaddy's DNS**. In GoDaddy → *My Products* → *Domain* →
*DNS* → *DNS Records*:

| Type | Name | Value | TTL | Why |
|---|---|---|---|---|
| `A` | `@` | `15.252.252.183` | 600 seconds | Sends `kgrtravels.in` to the server |
| `CNAME` | `www` | `@` (that is, `kgrtravels.in`) | 1 hour | Sends `www.kgrtravels.in` to the same place |

Important details:

- **GoDaddy's "Parked" A record was replaced** with the server IP, and **GoDaddy "Forwarding" was deleted**.
  Forwarding takes priority over DNS records and would send visitors to a GoDaddy page.
- **There is deliberately no `AAAA` (IPv6) record.** nginx listens on IPv4 only. An `AAAA` record would send
  some phones and networks to an address that doesn't answer.
- Leave GoDaddy's `NS`, `SOA` and any `TXT` or `MX` records as they are. `MX` records only matter if email is
  set up for the domain later.
- To check DNS from any computer:
  `nslookup kgrtravels.in 8.8.8.8` and `nslookup www.kgrtravels.in 8.8.8.8` should both show `15.252.252.183`.
- If the server IP ever changes (a new instance or a new static IP), update the `A` record. Then wait about
  10 minutes (the TTL) before testing.

## 4. Lightsail settings

- **Instance:** Ubuntu 24.04 LTS blueprint, 1 GB plan, Mumbai.
- **Static IP:** `15.252.252.183` is attached. Without a static IP, the address changes when the instance stops
  and starts.
- **Firewall** (instance → *Networking* tab) allows:
  - SSH TCP 22
  - HTTP TCP 80, used for the redirect to HTTPS and for certificate renewal
  - HTTPS TCP 443
  - Nothing else is open.
- Ubuntu's own firewall (`ufw`) is **not** enabled; the Lightsail firewall does that job. The internal services
  only listen on `127.0.0.1`, so they would stay private even if a port were opened by mistake.
- **SSH:** password login is turned off (`PasswordAuthentication no`); only the key works.
  Connect with `ssh -i <path-to-key.pem> ubuntu@15.252.252.183`, or use the browser SSH button in Lightsail.

## 5. Installed software and versions

Installed with `apt` from Ubuntu's own repositories, so security fixes arrive automatically (see section 12):

| Software | Version | Purpose | Check with |
|---|---|---|---|
| nginx | 1.24.0 | Web server: HTTPS, serves the website, forwards `/api` to the backend | `nginx -v` |
| PostgreSQL | 16.16 | Main database | `psql --version` |
| Redis | 7.0.15 | Rate-limit counters (temporary data only) | `redis-server --version` |
| Python | 3.12.3 | Runs the backend (virtual environment `/opt/kgr-travels/venv`) | `python3 --version` |
| certbot | 2.9.0 | Free HTTPS certificate from Let's Encrypt, renews itself | `certbot --version` |
| unattended-upgrades | Ubuntu default | Installs security updates every day | `systemctl status unattended-upgrades` |
| git, rsync | 2.43.0 / Ubuntu default | Tools used for deploys | `git --version` |

Backend Python packages, installed in the virtual environment from `backend/requirements.txt`:

| Package | Version | Package | Version |
|---|---|---|---|
| fastapi | 0.115.6 | starlette | 0.41.3 |
| uvicorn | 0.34.0 | pydantic | 2.10.3 |
| SQLAlchemy | 2.0.36 | asyncpg | 0.30.0 |
| alembic | 1.14.0 | argon2-cffi | 23.1.0 |
| PyJWT | 2.15.1 | pillow | 13.0.0 |
| redis (client) | 5.2.1 | httpx | 0.28.1 |

To see them all: `/opt/kgr-travels/venv/bin/pip list`.

Website build tools, used on the developer's laptop only: Node.js 24, npm 11, React 19.3, react-router 7.18,
Vite 6.4, TypeScript 5.7, Tailwind CSS 3.4. End-to-end tests use Playwright 1.66.

## 6. Where things are on the server

| Path | Owner and permissions | What it is |
|---|---|---|
| `/opt/kgr-travels/backend/` | root, read-only to the app | Backend code (`app/`, `alembic/`, `requirements.txt`) |
| `/opt/kgr-travels/venv/` | root | Python virtual environment |
| `/opt/kgr-travels/.env` | `root:kgr`, mode `640` | **All settings and secrets.** The backend reads it from here (`app/core/config.py` looks two folders above `app/`). |
| `/opt/kgr-travels/DEPLOYED_COMMIT` | root | One line: which commit is live and when it was deployed |
| `/opt/kgr-travels/backups/` | root, mode `700` | Copies taken just before each deploy (code, site, nginx config) |
| `/var/www/kgr-travels/` | root, world-readable | The built website (`frontend/dist`) |
| `/var/lib/kgr-travels/uploads/` | `kgr:kgr`, mode `750` | Images uploaded in the admin console |
| `/var/log/kgr-travels/security.log` | `kgr:kgr` | Security events from the backend (logins, lockouts) |
| `/etc/nginx/sites-available/kgr-travels` | root | nginx site config (linked from `sites-enabled`) |
| `/etc/systemd/system/kgr-backend.service` | root | How the backend is started |
| `/var/www/letsencrypt/` | root | Folder certbot uses to prove domain ownership |
| `/etc/letsencrypt/live/kgrtravels.in/` | root | The HTTPS certificate and its private key |
| `/swapfile` | root | 2 GB swap (`vm.swappiness=10` in `/etc/sysctl.d/99-swap.conf`) |

**System user `kgr`:** the backend runs as this user. It has no login shell and no home folder, and it can only
write to the uploads and log folders.

## 7. Services

| systemd unit | What it runs | Starts on boot |
|---|---|---|
| `kgr-backend` | `uvicorn app.main:app` on `127.0.0.1:8000`, 2 workers, as user `kgr` | yes |
| `nginx` | Web server on ports 80 and 443 | yes |
| `postgresql` | Database on `127.0.0.1:5432` | yes |
| `redis-server` | Redis on `127.0.0.1:6379` | yes |
| `certbot.timer` | Renews the HTTPS certificate when needed (runs twice a day) | yes |
| `unattended-upgrades` | Daily security updates | yes |

The `kgr-backend` unit restarts the backend automatically if it crashes (`Restart=always`). It is also locked
down: it can't write anywhere except uploads and logs, gets no extra privileges, and has a private `/tmp`.
uvicorn trusts proxy headers only from `127.0.0.1`, which is nginx, so the backend sees each visitor's real IP
address.

Everyday commands (run with `sudo`):

```bash
systemctl status kgr-backend nginx postgresql redis-server   # are they running?
systemctl restart kgr-backend                                 # after a backend deploy
nginx -t && systemctl reload nginx                            # after an nginx change (test first!)
journalctl -u kgr-backend -n 100 --no-pager                   # last 100 backend log lines
journalctl -u kgr-backend -f                                  # follow backend logs live
tail -f /var/log/nginx/access.log /var/log/nginx/error.log    # web traffic and errors
curl -s http://127.0.0.1:8000/api/v1/health                   # backend health from the server itself
```

## 8. Database (PostgreSQL 16)

- **Database:** `aurelia_db`, listening on `127.0.0.1` only. Settings are Ubuntu's defaults
  (`max_connections=100`, `shared_buffers=128MB`), which is enough for this size.
- **Two roles, least privilege:**
  - `aurelia_owner` owns the tables. It is used **only** to run migrations (`alembic`) and the seed script.
  - `aurelia_app` is what the running backend uses. It can only `SELECT`, `INSERT`, `UPDATE` and `DELETE`
    rows. It can't create, change or drop tables. This was set with `ALTER DEFAULT PRIVILEGES FOR ROLE
    aurelia_owner ... GRANT ... TO aurelia_app`.
  - `PUBLIC` has no rights on the database or the `public` schema.
- **Migrations:** Alembic, in `backend/alembic/versions/`. Current head is `a4b8c2d91e30`.
  Check with: `cd /opt/kgr-travels/backend && sudo -u kgr /opt/kgr-travels/venv/bin/alembic current`.
- **Seed data:** `python -m app.db.seed` adds the starting cars, routes and site settings. Don't re-run it on
  the live site without checking `app/db/seed.py` first: it also brings back the sample reviews that were
  deliberately removed.
- **Test database:** `aurelia_test` with roles `kgr_test_owner` and `kgr_test_app`. It is used only for automated
  tests (see section 15). These roles **cannot connect** to `aurelia_db`, so tests can never touch live data.
  Never point tests at `aurelia_db`.
- Open a database shell (read-only use, please): `sudo -u postgres psql aurelia_db`.

## 9. Redis

- Listens on `127.0.0.1` and `::1` only, with protected mode on.
- `maxmemory 64mb` and `allkeys-lru`: it can never use more than 64 MB.
- **No saving to disk** (`save ""` and `appendonly no`). Redis only holds rate-limit counters, which are fine to
  lose on a restart.
- If Redis is down, the backend falls back to counting in memory, so the site keeps working.

## 10. nginx

The live config `/etc/nginx/sites-available/kgr-travels` is made from **`nginx/nginx.tls.conf`** in this repo,
plus one extra block on port 80 for certificate renewal (`/.well-known/acme-challenge/` served from
`/var/www/letsencrypt`). What it does:

- **HTTP → HTTPS:** port 80 sends everything to `https://` with a 301 redirect, except certificate-renewal files.
- **HTTPS:** TLS 1.2 and 1.3 only, with the Let's Encrypt certificate. HTTP/2 is on.
- **Security headers on every page,** including `/admin`:
  - `Strict-Transport-Security`
  - `Content-Security-Policy` (local scripts and styles, with explicit exceptions for OpenStreetMap tiles and the existing location lookup)
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - Referrer and permissions policies
  - Never add an `add_header` line inside a `location` block. In nginx that silently drops all of these
    server-wide headers for that location.
- **Rate limits** (per visitor IP). nginx allows 10 requests a second for the API and 5 a minute for logins;
  the backend adds its own limits (`RATE_LIMIT_API_PER_MIN=120`, `RATE_LIMIT_LOGIN_PER_MIN=5`):
  - `/api/` uses the normal API limit;
  - password and code endpoints (`/api/v1/auth/login`, `register`, `mfa-*`, `admin-reauth`, `*-password`,
    `verify-email`) use a strict limit. Too many tries get HTTP 429.
- **Caching** (a `map` on the request path):
  - `/assets/*` (file names include a content hash): cached 1 year, `immutable`;
  - `/images/*`: 7 days;
  - pages: `no-cache` (always checks for a new version);
  - `/admin`: `no-store`;
  - API: the backend sets its own headers.
- `/assets/` returns a **real 404** for missing files. After a deploy, an open browser tab that asks for an old file
  gets a 404 and reloads itself, instead of receiving the home page as if it were JavaScript.
- `/uploads/` forwards to the backend. The `Range` header is removed there: it works around a slow-parsing issue
  in Starlette 0.41.
- **Hidden:** dotfiles (`/.env`, `/.git`), backup and config file types, and the API docs (`/api/docs`,
  `/api/openapi.json`) all return 404.

**Changing nginx safely:**

```bash
sudo cp -a /etc/nginx/sites-available/kgr-travels /opt/kgr-travels/backups/nginx-$(date +%Y%m%d-%H%M%S).conf
sudo nano /etc/nginx/sites-available/kgr-travels
sudo nginx -t && sudo systemctl reload nginx     # reload only if the test passes
```

Keep `nginx/nginx.tls.conf` in the repo in step with the server. `nginx/nginx.conf` is the Docker-only version
and is not used on this server.

## 11. HTTPS certificate (Let's Encrypt)

- Created with:
  `certbot certonly --webroot -w /var/www/letsencrypt -d kgrtravels.in -d www.kgrtravels.in`.
- It covers `kgrtravels.in` and `www.kgrtravels.in`. Valid for 90 days; on 2026-12-15 it expired on 2027-03-15.
- **Renews automatically:** `certbot.timer` runs twice a day and renews when 30 days or fewer are left.
- Check: `sudo certbot certificates`. Practice a renewal without changing anything: `sudo certbot renew --dry-run`.
- Renewal needs port 80 open in Lightsail and the GoDaddy `A` record pointing at this server.

## 12. Updates

- **Automatic:** `unattended-upgrades` installs Ubuntu **security** updates every day (nginx, PostgreSQL, Redis,
  OpenSSL, the kernel and others). It does **not** reboot by itself.
- **Manual check, about once a month:**

  ```bash
  sudo apt update && apt list --upgradable
  sudo apt full-upgrade -y
  [ -f /var/run/reboot-required ] && echo "reboot needed"
  sudo reboot                     # all services start again by themselves
  ```

  After a reboot, wait a minute and open https://kgrtravels.in to check.
- **History:**
  - 2026-12-15: all pending Ubuntu updates were installed and the server rebooted (kernel 7.0.0-1014 → 1021).
    Nothing was pending after that.
- **Python packages** don't update by themselves. Change versions in `backend/requirements.txt`, test locally, then
  deploy (section 13). Run `pip-audit -r backend/requirements.txt` to find known security issues.
- **Website packages:** `npm audit --omit=dev` in `frontend/` (0 issues on 2026-12-15).

## 13. Deploying a new version

The rule: **build and test on the laptop, back up on the server, then replace.**

### 13.1 On the laptop (Git Bash)

```bash
cd Travels
git pull                                   # be on the commit you want to deploy

# Website
cd frontend && npm ci && npm run build && cd ..
tar --force-local -czf site.tgz -C frontend/dist .

# Backend (core.autocrlf=false keeps Linux line endings when packing from Windows)
git -c core.autocrlf=false archive --format=tar.gz -o backend.tgz HEAD:backend

scp -i <key.pem> site.tgz backend.tgz ubuntu@15.252.252.183:/tmp/
```

### 13.2 On the server

```bash
sudo -i
TS=$(date +%Y%m%d-%H%M%S); B=/opt/kgr-travels/backups

# 1. Back up what is live now
tar -czf $B/backend-app-$TS.tgz -C /opt/kgr-travels/backend .
tar -czf $B/site-$TS.tgz -C /var/www kgr-travels

# 2. Backend: replace the code, install packages, run migrations, restart
rm -rf /tmp/be && mkdir /tmp/be && tar -xzf /tmp/backend.tgz -C /tmp/be
rsync -a --delete --exclude tests/ /tmp/be/ /opt/kgr-travels/backend/
chown -R root:root /opt/kgr-travels/backend
/opt/kgr-travels/venv/bin/pip install -q -r /opt/kgr-travels/backend/requirements.txt
cd /opt/kgr-travels/backend && sudo -u kgr PYTHONDONTWRITEBYTECODE=1 /opt/kgr-travels/venv/bin/alembic upgrade head
systemctl restart kgr-backend
sleep 3; curl -fsS http://127.0.0.1:8000/api/v1/health && echo " backend OK"

# 3. Website: unpack next to the live folder, then swap in one step
rm -rf /var/www/kgr-travels.new && mkdir /var/www/kgr-travels.new
tar -xzf /tmp/site.tgz -C /var/www/kgr-travels.new
chown -R root:root /var/www/kgr-travels.new && chmod -R a+rX,go-w /var/www/kgr-travels.new
mv /var/www/kgr-travels /var/www/kgr-travels.old && mv /var/www/kgr-travels.new /var/www/kgr-travels
rm -rf /var/www/kgr-travels.old

# 4. Record what is live, and clean up
echo "<commit> (<branch>), deployed $(date '+%Y-%m-%d %H:%M %Z')" > /opt/kgr-travels/DEPLOYED_COMMIT
rm -f /tmp/site.tgz /tmp/backend.tgz; rm -rf /tmp/be
```

Steps that need extra care:

- The `rsync --delete` replaces the whole backend folder. `.env` is safe, because it sits one level up in
  `/opt/kgr-travels/`.
- **Database migrations can't be undone just by restoring code.** Read new files in `backend/alembic/versions/`
  before deploying them. Take a Lightsail snapshot first if a migration changes or deletes data.

### 13.3 After every deploy

Open these and check they load on a phone and on a computer:

- https://kgrtravels.in
- https://kgrtravels.in/track
- https://kgrtravels.in/booking-history
- https://kgrtravels.in/admin/login

Then check for errors: `journalctl -u kgr-backend --since "-10 min" -p err`.

### 13.4 Rolling back

```bash
sudo -i; B=/opt/kgr-travels/backups; ls -lt $B | head     # pick the timestamp you want
rm -rf /opt/kgr-travels/backend/* && tar -xzf $B/backend-app-<TS>.tgz -C /opt/kgr-travels/backend
systemctl restart kgr-backend
rm -rf /var/www/kgr-travels && tar -xzf $B/site-<TS>.tgz -C /var/www
```

Note: the backup taken on 2026-12-15 (`backend-app-20261215-175429.tgz`) holds only the `app/` folder. To restore
it, replace only that folder: `rm -rf /opt/kgr-travels/backend/app && tar -xzf $B/backend-app-20261215-175429.tgz -C /opt/kgr-travels/backend`.

## 14. Settings file (`/opt/kgr-travels/.env`)

The backend reads every setting from this file. It is owned by `root:kgr` with mode `640`: only root can change
it, and only the backend can read it. **Restart `kgr-backend` after any change.**

Settings it contains (names only, never copy the values anywhere):

| Group | Variables | Notes |
|---|---|---|
| App | `APP_NAME`, `ENVIRONMENT=production`, `DEBUG=false`, `FRONTEND_URL` | `production` turns on the strict security checks |
| Route estimates | `OSRM_BASE_URL`, `OSRM_PROFILE=driving`, `OSRM_ALLOW_GPS=false` | Optional. Set the base URL of your OSRM-compatible service, without `/route/v1/`. |
| Address lookup | `NOMINATIM_BASE_URL` | Optional. Set the base URL of a hosted or private Nominatim service, without `/search` or `/reverse`. |
| Database | `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_OWNER_USER/PASSWORD`, `POSTGRES_APP_USER/PASSWORD`, `POSTGRES_SSLMODE` | Local database, so no SSL is needed |
| Secrets | `JWT_SECRET_KEY`, `CSRF_SECRET_KEY`, `MFA_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY` | Random values made with `openssl rand`. **Changing them logs everyone out.** |
| Cookies and web | `COOKIE_SECURE=true`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN`, `CORS_ORIGINS`, `ALLOWED_HOSTS`, `TRUST_CF_CONNECTING_IP=false` | Only `https://kgrtravels.in` and `www` are allowed |
| Rate limits | `REDIS_URL`, `RATE_LIMIT_LOGIN_PER_MIN`, `RATE_LIMIT_API_PER_MIN` | |
| Files and logs | `UPLOAD_DIR`, `MAX_UPLOAD_BYTES`, `SECURITY_LOG_FILE` | |
| Admin | `ADMIN_AUTH_REQUIRED=true`, `ADMIN_MFA_REQUIRED=false`, `BOOTSTRAP_ADMIN_EMAIL/PASSWORD/NAME` | The bootstrap admin is created on first start. **Remove `BOOTSTRAP_ADMIN_PASSWORD` once the admin has changed their password.** |
| Email | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, `SMTP_USE_TLS` | Gmail SMTP is planned. `SMTP_HOST` stays **empty** until a Gmail App Password is added; until then emails are only logged, not sent. |
| WhatsApp and SMS | `WHATSAPP_*`, `ADMIN_WHATSAPP_NUMBER`, `WHATSAPP_BRIDGE_*`, `FAST2SMS_API_KEY` | **Not set up** (owner's choice). Bookings still work without them. |

The full list with explanations is in `docs/DEPLOYMENT.md` and `backend/app/core/config.py`.

### Booking maps and address lookup

- Use a hosted or privately operated routing endpoint for `OSRM_BASE_URL` and a separate geocoder for `NOMINATIM_BASE_URL`. The booking form sends lookup requests when customers ask to find an address or use their current location.
- Enable `OSRM_ALLOW_GPS=true` after confirming that the routing provider accepts customer locations. This lets OSRM use GPS points and selected address matches. With it off, routing uses the built-in public landmarks and popular destinations.
- Leave either provider URL blank to keep the corresponding fallback. Customers can enter addresses manually, and a failed route uses the saved standard-route estimate when available. Other fares can be confirmed by KGR Travels.
- The Leaflet preview loads tiles from `tile.openstreetmap.org`. When updating a live nginx config, include that host in `img-src` as shown in `nginx/nginx.tls.conf`. [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/)

## 15. Testing

All of these were run and passing on 2026-12-15:

| Test | Command (from the repo) | Result |
|---|---|---|
| Backend tests | `cd backend && pytest` | 32 passed, 1 skipped (MFA test; MFA is off) |
| Lint, backend | `ruff check app tests` | Clean, apart from a few old style warnings |
| Type check, website | `cd frontend && npx tsc -b` | Clean |
| Website build | `cd frontend && npm run build` | OK |
| End-to-end, desktop and phone size | `cd e2e && npx playwright test` | 17 of 17 passed |

**Tests must use the test database, never the live one.** Use an SSH tunnel to the server's `aurelia_test`
database and a local settings file with the test roles:

```bash
ssh -i <key.pem> -N -L 55432:127.0.0.1:5432 ubuntu@15.252.252.183
# then set POSTGRES_PORT=55432, POSTGRES_DB=aurelia_test and the kgr_test_* roles in a local test .env
```

The end-to-end tests use Google Chrome. Set `E2E_CHROME_PATH` if Chrome is installed somewhere unusual, and use
`E2E_CUSTOMER_URL` and `E2E_ADMIN_URL` to point them at the site being tested.

## 16. Backups

- **The database has no scheduled backup yet** (the owner's decision for now). The scripts
  `scripts/backup_db.sh` and `scripts/restore_db.sh` exist but are not scheduled.
- **Recommended:** turn on **Lightsail automatic snapshots** (instance → *Snapshots* → *Automatic snapshots*).
  They copy the whole server every day for a small monthly cost and are the simplest safety net.
- Each deploy keeps copies of the code, website and nginx config in `/opt/kgr-travels/backups/`.
  These are **not** database backups.
- Uploaded images in `/var/lib/kgr-travels/uploads/` are only protected by snapshots.

## 17. Troubleshooting

| Problem | Check | Usual fix |
|---|---|---|
| Site doesn't open | `nslookup kgrtravels.in 8.8.8.8`, `systemctl status nginx` | Fix the DNS `A` record; `systemctl restart nginx` |
| "502 Bad Gateway" | `systemctl status kgr-backend`, `journalctl -u kgr-backend -n 50` | Fix the error shown, then `systemctl restart kgr-backend` |
| Backend won't start after a deploy | `journalctl -u kgr-backend -n 50` | Usually a missing package (`pip install -r requirements.txt`) or migration (`alembic upgrade head`); otherwise roll back (13.4) |
| Login says "too many requests" | `grep "limiting requests" /var/log/nginx/error.log` | Wait one minute; the limits protect against password guessing |
| Admin locked out | Wait 15 minutes (the lock ends by itself) | |
| Certificate warning in the browser | `sudo certbot certificates` | `sudo certbot renew`; check port 80 is open and DNS is correct |
| Server slow or out of memory | `free -m`, `top` | 1 GB is small: restart `kgr-backend`, or move to the 2 GB plan |
| Disk full | `df -h /`, `du -sh /var/log/* /opt/kgr-travels/backups` | Delete old files in `backups/`; logs rotate by themselves (nginx daily, backend `security.log` at 5 MB × 5 files) |

## 18. History (all 2026-12-15)

1. Created the Lightsail instance (Mumbai, Ubuntu 24.04), attached static IP `15.252.252.183`, opened ports 80
   and 443 in the Lightsail firewall.
2. Pointed the GoDaddy domain at the server (`A @`, `CNAME www`) and removed GoDaddy forwarding.
3. Built the server by hand, without Docker:
   - swap file and time zone;
   - packages (`postgresql`, `redis-server`, `python3-venv`, `nginx`, `certbot`, `unattended-upgrades`);
   - system user `kgr`;
   - database roles with least privilege;
   - Redis memory limits;
   - Python virtual environment;
   - migrations and seed data;
   - the systemd service;
   - nginx from `nginx/nginx.tls.conf`;
   - the Let's Encrypt certificate.
4. First deploy: commit `a2c6893a`.
5. Commit `64b4c948`:
   - admin "Change your password" screen;
   - adding admin users;
   - reviews section hidden when there are no reviews;
   - sample reviews removed from the live site.
6. Health check, then all Ubuntu updates installed and the server rebooted.
7. Fixed the "String should match pattern" error when adding routes and cars: web names are now cleaned
   automatically.
8. Full review of the whole site, desktop and mobile, then fixes deployed in commit `72b11fa7`:
   - booking flow and form checks;
   - drivers' status kept correct;
   - pricing rules;
   - account lockouts;
   - admin paging and confirm-before-delete;
   - mobile layout;
   - nginx security headers, rate limits and caching.

## 19. Open items

- [ ] Remove `BOOTSTRAP_ADMIN_PASSWORD` from `.env` once the admin has changed their password, then restart the
      backend.
- [ ] Add a Gmail App Password to turn on email (`SMTP_*`).
- [ ] Turn on Lightsail automatic snapshots, and/or schedule `scripts/backup_db.sh`.
- [ ] Upgrade FastAPI and Starlette: `pip-audit` reports advisories for Starlette 0.41.3. The one that affects
      this site is blocked in nginx, but the upgrade needs its own round of testing.
- [ ] Optional hardening: install `fail2ban` for SSH and limit SSH in the Lightsail firewall to known IPs.
- [ ] Optional: set up WhatsApp booking notifications (`WHATSAPP_*`).
