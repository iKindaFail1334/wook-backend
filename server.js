
/**
 * Wook Recruiting — Minimal Backend (Express + SQLite + JWT)
 * Features:
 * - Auth: email/password (bcrypt) with JWT
 * - REST: /api/leads, /api/jobs
 * - Messaging: /api/send/email (SendGrid), /api/send/sms (Twilio)
 * - AI proxy: /api/ai/generate (OpenAI-compatible)
 * - DB: SQLite by default; switch to Postgres via DATABASE_URL (pg) if provided
 *
 * Usage:
 *   npm i
 *   cp .env.example .env   # fill values
 *   node server.js
 */
require('dotenv').config()
const express = require('express')
const helmet = require('helmet')
const cors = require('cors')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')

const app = express()
app.use(helmet())
app.use(express.json({ limit: '1mb' }))

const ORIGIN = process.env.ALLOWED_ORIGIN || '*'
app.use(cors({ origin: ORIGIN === '*' ? true : ORIGIN, credentials: false }))

// -------------------- DB (SQLite by default) --------------------
const usePostgres = !!process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith('postgres')
let db = null
let pgPool = null
if (usePostgres) {
  const { Pool } = require('pg')
  pgPool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : undefined })
  db = {
    all: async (q, params=[]) => (await pgPool.query(q, params)).rows,
    get: async (q, params=[]) => (await pgPool.query(q, params)).rows[0] || null,
    run: async (q, params=[]) => { await pgPool.query(q, params); return { lastID: null, changes: null } },
  }
  console.log('DB: Postgres mode')
} else {
  const sqlite3 = require('sqlite3').verbose()
  const { open } = require('sqlite')
  // immediately-invoked setup
  (async () => {
    const filename = process.env.SQLITE_PATH || './wook.sqlite'
    const conn = await open({ filename, driver: sqlite3.Database })
    await conn.exec(require('fs').readFileSync('./schema.sql', 'utf8'))
    db = {
      all: (...args) => conn.all(...args),
      get: (...args) => conn.get(...args),
      run: (...args) => conn.run(...args),
    }
    console.log('DB: SQLite at', filename)
  })()
}

// Helper: wait for db ready (sqlite async open)
async function waitForDb(req, res, next) {
  if (db) return next()
  let tries = 0
  while (!db && tries < 50) { await new Promise(r => setTimeout(r, 100)); tries++ }
  if (!db) return res.status(500).json({ error: 'DB not ready' })
  next()
}
app.use(waitForDb)

// -------------------- Auth --------------------
const JWT_SECRET = process.env.JWT_SECRET || 'devsecret-change-me'
async function findUserByEmail(email) {
  return await db.get('SELECT id, email, password_hash, role, created_at FROM users WHERE email = $1 LIMIT 1'.replace('$1', usePostgres ? '$1' : '?'), [email])
}
function sqlParams(arr) { return usePostgres ? arr : arr } // trivial helper for symmetry
function placeholders(n, start=1) {
  if (usePostgres) return Array.from({length:n}, (_,i)=>'$'+(i+start)).join(',')
  return ','.join(['?']*n)
}

function authRequired(req, res, next) {
  const h = req.headers.authorization || ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : null
  if (!token) return res.status(401).json({ error: 'missing token' })
  try {
    req.user = jwt.verify(token, JWT_SECRET)
    next()
  } catch (e) {
    return res.status(401).json({ error: 'invalid token' })
  }
}

// bootstrap: register first admin if no users exist
app.post('/api/auth/register-initial', async (req, res) => {
  const { email, password } = req.body || {}
  if (!email || !password) return res.status(400).json({ error: 'email/password required' })
  const countRow = await db.get('SELECT COUNT(*) as c FROM users')
  if (countRow && countRow.c > 0) return res.status(400).json({ error: 'users already exist' })
  const hash = await bcrypt.hash(password, 10)
  await db.run('INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)', [email, hash, 'admin'])
  res.json({ ok: true })
})

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {}
  const u = await findUserByEmail(email || '')
  if (!u) return res.status(401).json({ error: 'invalid credentials' })
  const ok = await bcrypt.compare(password || '', u.password_hash)
  if (!ok) return res.status(401).json({ error: 'invalid credentials' })
  const token = jwt.sign({ id: u.id, email: u.email, role: u.role }, JWT_SECRET, { expiresIn: '12h' })
  res.json({ token, user: { id: u.id, email: u.email, role: u.role } })
})

app.get('/api/auth/me', authRequired, async (req, res) => {
  const u = await db.get('SELECT id, email, role, created_at FROM users WHERE id = ?', [req.user.id])
  res.json({ user: u })
})

// -------------------- Leads --------------------
app.get('/api/leads', authRequired, async (req, res) => {
  const rows = await db.all(`SELECT l.*, j.title as job_title FROM leads l LEFT JOIN jobs j ON j.id = l.job_id ORDER BY l.created_at DESC`)
  res.json({ rows })
})
app.post('/api/leads', async (req, res) => {
  // public endpoint to create a lead from the website contact form
  const { name, email, notes, source, tags, stage, job_id } = req.body || {}
  await db.run(`INSERT INTO leads (name, email, notes, source, tags, stage, job_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [name || '', email || '', notes || '', source || 'Website', (tags||[]).join(','), stage || 'New', job_id || null])
  res.json({ ok: true })
})
app.put('/api/leads/:id', authRequired, async (req, res) => {
  const id = req.params.id
  const { name, email, notes, source, tags, stage, job_id } = req.body || {}
  await db.run(`UPDATE leads SET name=?, email=?, notes=?, source=?, tags=?, stage=?, job_id=? WHERE id=?`,
    [name || '', email || '', notes || '', source || 'Website', (tags||[]).join(','), stage || 'New', job_id || null, id])
  res.json({ ok: true })
})
app.delete('/api/leads/:id', authRequired, async (req, res) => {
  await db.run(`DELETE FROM leads WHERE id=?`, [req.params.id])
  res.json({ ok: true })
})

// -------------------- Jobs --------------------
app.get('/api/jobs', async (req, res) => {
  const rows = await db.all(`SELECT * FROM jobs ORDER BY created_at DESC`)
  res.json({ rows })
})
app.post('/api/jobs', authRequired, async (req, res) => {
  const { title, loc, type, tags, desc } = req.body || {}
  await db.run(`INSERT INTO jobs (title, loc, type, tags, desc) VALUES (?, ?, ?, ?, ?)`,
    [title || '', loc || 'Remote', type || 'Full-time', (tags||[]).join(','), desc || ''])
  res.json({ ok: true })
})
app.delete('/api/jobs/:id', authRequired, async (req, res) => {
  await db.run(`DELETE FROM jobs WHERE id=?`, [req.params.id])
  res.json({ ok: true })
})

// -------------------- Messaging (SendGrid/Twilio) --------------------
app.post('/api/send/email', authRequired, async (req, res) => {
  const { to, subject, text } = req.body || {}
  if (!process.env.SENDGRID_API_KEY || !process.env.SENDGRID_FROM) {
    return res.status(400).json({ error: 'SendGrid not configured' })
  }
  const sg = require('@sendgrid/mail')
  sg.setApiKey(process.env.SENDGRID_API_KEY)
  try {
    await sg.send({ to, from: process.env.SENDGRID_FROM, subject, text })
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ error: 'SendGrid error', detail: String(e) })
  }
})

app.post('/api/send/sms', authRequired, async (req, res) => {
  const { to, text } = req.body || {}
  const sid = process.env.TWILIO_SID
  const token = process.env.TWILIO_TOKEN
  const from = process.env.TWILIO_FROM
  if (!sid || !token || !from) return res.status(400).json({ error: 'Twilio not configured' })
  const twilio = require('twilio')(sid, token)
  try {
    const msg = await twilio.messages.create({ to, from, body: text })
    res.json({ ok: true, sid: msg.sid })
  } catch (e) {
    res.status(500).json({ error: 'Twilio error', detail: String(e) })
  }
})

// -------------------- AI Proxy --------------------
app.post('/api/ai/generate', authRequired, async (req, res) => {
  const { prompt, system, model } = req.body || {}
  const provider = (process.env.LLM_PROVIDER || 'openai').toLowerCase()
  try {
    if (provider === 'openai') {
      const apiKey = process.env.OPENAI_API_KEY
      if (!apiKey) return res.status(400).json({ error: 'OPENAI_API_KEY missing' })
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || 'gpt-4o-mini',
          messages: [
            system ? { role: 'system', content: system } : null,
            { role: 'user', content: prompt || 'Say hello' }
          ].filter(Boolean),
          temperature: 0.5
        })
      })
      const data = await resp.json()
      const text = data?.choices?.[0]?.message?.content || ''
      return res.json({ text })
    } else {
      return res.status(400).json({ error: 'Unsupported LLM_PROVIDER' })
    }
  } catch (e) {
    res.status(500).json({ error: 'LLM proxy error', detail: String(e) })
  }
})

// -------------------- Health --------------------
app.get('/api/health', (req, res) => res.json({ ok: true }))

const PORT = process.env.PORT || 3000
app.listen(PORT, () => console.log('Server listening on http://localhost:'+PORT))
