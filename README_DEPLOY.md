
# Wook Recruiting — Full Stack (Single-File Frontend + Minimal Node API)

This folder contains everything you need:
- `index.html` — upload to Namecheap as a single static file (images are **embedded** as inline SVG placeholders; replace with your base64 PNGs later).
- `server.js` — Node/Express API with JWT auth, SQLite storage, SendGrid/Twilio wiring, and an LLM proxy.
- `schema.sql` — Database schema for SQLite.
- `package.json` — dependencies.
- `.env.example` — copy to `.env` and fill.

## Quick Start (Local)
```bash
npm i
cp .env.example .env
# (Optional) set ALLOWED_ORIGIN=http://localhost:5500 if you open index.html via a local web server
node server.js
# API at http://localhost:3000
# Open index.html in a browser (or serve it with `npx http-server .`)
```

### Create the first admin
Open the site, the login modal has a "First-time setup" button that calls `/api/auth/register-initial`.
After that, sign in normally via `/api/auth/login`.

## Cheap Hosting Options

### Render (free tier)
1. New + Web Service → "Build and deploy from a repo".
2. Root Directory: your backend folder; Start Command: `node server.js`.
3. Add environment variables from `.env` (especially `JWT_SECRET`, `SENDGRID_*`, `TWILIO_*`, `OPENAI_API_KEY`).
4. After deploy, note the API URL (e.g., `https://wook-api.onrender.com`).  
   In `index.html`, you can set `window.API_BASE_OVERRIDE = 'https://wook-api.onrender.com'` (inline script) or serve both from the same domain via Nginx.

### Railway
1. Create a new project → Deploy from repo.
2. Add a `service` for Node. Set Start Command `node server.js`.
3. Add variables from `.env`. Use Railway's built-in PostgreSQL if desired; set `DATABASE_URL` and `PGSSLMODE=require`.

### Fly.io (cheap VM + persistent volume)
```bash
fly launch  # choose Node, set port 3000
fly secrets set JWT_SECRET=... SENDGRID_API_KEY=... SENDGRID_FROM=...
fly volumes create data --size 1 --region <region>
# Mount volume and point SQLITE_PATH to /data/wook.sqlite (edit server.js or set env)
fly deploy
```

### DigitalOcean App Platform
- Create App → Source → Specify repo + directory.
- Build command: `npm i`
- Run command: `node server.js`
- Add `.env` vars. If you want Postgres, add a managed DB and copy `DATABASE_URL`.

## Switching to Postgres
- Set `DATABASE_URL=postgres://USER:PASSWORD@HOST:5432/DBNAME`
- (On Render or Railway) also set `PGSSLMODE=require`.
- The server auto-detects Postgres when `DATABASE_URL` is set.

## Embedding your exact images in `index.html`
1. Convert your PNGs to Base64: in a terminal `base64 -w0 your.png` (Mac: `base64 your.png`).
2. Replace the `src="data:image/svg+xml;base64,..."` with `src="data:image/png;base64,PASTE_HERE"` for both logo(s).
3. Re-upload only `index.html` to Namecheap.

## Endpoints Summary
- `POST /api/auth/register-initial` — only works when there are zero users.
- `POST /api/auth/login` → `{ token }`
- `GET /api/auth/me` (Bearer token)
- `GET /api/jobs` (public), `POST /api/jobs` (auth), `DELETE /api/jobs/:id` (auth)
- `GET /api/leads` (auth)
- `POST /api/leads` (public form capture)
- `PUT /api/leads/:id` (auth), `DELETE /api/leads/:id` (auth)
- `POST /api/send/email` (auth) — SendGrid
- `POST /api/send/sms` (auth) — Twilio
- `POST /api/ai/generate` (auth) — LLM proxy (OpenAI)

## Security tips
- Always set a strong `JWT_SECRET` and restrict `ALLOWED_ORIGIN` to your real site origin.
- Use HTTPS everywhere (Render/Railway provide it out of the box).
- Keep API keys on the server only (never in `index.html`).

Good luck!
