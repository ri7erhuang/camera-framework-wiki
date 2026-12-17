#!/usr/bin/env node
/**
 * Camera Framework 互动知识库 · 站点服务
 *
 * 功能：
 *   - 整站登录（Node 应用层，scrypt 口令 + HMAC 签名 HttpOnly Cookie）
 *   - 静态站点 public/
 *   - GET  /api/health     健康检查（登录后可见）
 *   - POST /api/ai/chat    AI 助教代理（OpenCode Go API，轻量检索 + SSE 流式）
 *
 * 启动：node server.js（默认 127.0.0.1:8899）
 * 环境：PORT / HOST / AI_ENABLED / OPENCODE_GO_API_KEY / OPENCODE_GO_BASE_URL /
 *       OPENCODE_GO_MODEL / WIKI_AUTH_PASSCODES / WIKI_SESSION_SECRET /
 *       WIKI_SESSION_TTL_HOURS / AI_REQUESTS_PER_MIN / AI_DAILY_LIMIT /
 *       AI_MAX_CONCURRENT / AI_TIMEOUT_MS
 */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONTEXT_FILE = path.join(ROOT, 'data', 'ai-context.json');
const RETRIEVAL_FILE = path.join(ROOT, 'data', 'retrieval-index.json');
const ENV_FILE = process.env.CFW_ENV_FILE || path.join(os.homedir(), '.config', 'secrets', 'project-camera-framework-site.env');

const AI_ENABLED = process.env.AI_ENABLED === '1';

/* ---------- 可选：从 ~/.config/secrets 读取缺失的环境变量（本地开发用） ---------- */
function loadFallbackEnv() {
  try {
    if (!fs.existsSync(ENV_FILE)) return;
    const allowed = new Set([
      'WIKI_AUTH_PASSCODES',
      'WIKI_SESSION_SECRET',
      'WIKI_SESSION_TTL_HOURS'
    ]);
    if (AI_ENABLED) {
      [
        'OPENCODE_GO_API_KEY',
        'OPENCODE_GO_BASE_URL',
        'OPENCODE_GO_MODEL',
        'AI_REQUESTS_PER_MIN',
        'AI_DAILY_LIMIT',
        'AI_MAX_CONCURRENT',
        'AI_TIMEOUT_MS'
      ].forEach((key) => allowed.add(key));
    }
    const lines = fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/.exec(line);
      if (!m || !allowed.has(m[1]) || process.env[m[1]]) continue;
      let value = m[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      process.env[m[1]] = value;
    }
  } catch (err) {
    console.warn('[env] 读取环境文件失败：' + err.message);
  }
}
loadFallbackEnv();

function toBoundedNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function parsePasscodeEntries(raw) {
  const entries = [];
  for (const part of String(raw || '').split(/[;\n]+/)) {
    const line = part.trim();
    if (!line) continue;
    const fields = line.split(':');
    if (fields.length < 3) continue;
    const label = fields.shift().trim();
    const saltHex = fields.shift().trim();
    const hashHex = fields.join(':').trim();
    if (!label || !saltHex || !hashHex) continue;
    try {
      const salt = Buffer.from(saltHex, 'hex');
      const hash = Buffer.from(hashHex, 'hex');
      if (salt.length < 8 || hash.length < 16) continue;
      entries.push({ label, salt, hash });
    } catch (err) {
      /* skip malformed entry */
    }
  }
  return entries;
}

const PORT = Number(process.env.PORT || 8899);
const HOST = process.env.HOST || '127.0.0.1';

const AUTH_PASSCODES = parsePasscodeEntries(process.env.WIKI_AUTH_PASSCODES || '');
const SESSION_SECRET = String(process.env.WIKI_SESSION_SECRET || '');
const SESSION_TTL_HOURS = toBoundedNumber(process.env.WIKI_SESSION_TTL_HOURS, 168, 1, 720);
const SESSION_TTL_MS = SESSION_TTL_HOURS * 3600 * 1000;
const SESSION_COOKIE = 'cfw_session';
const AUTH_CONFIGURED = AUTH_PASSCODES.length > 0 && SESSION_SECRET.length >= 32;

const AI_BASE = (process.env.OPENCODE_GO_BASE_URL || 'https://opencode.ai/zen/go/v1').replace(/\/+$/, '');
const AI_MODEL = process.env.OPENCODE_GO_MODEL || 'deepseek-v4.1-flash';
const AI_API_KEY = AI_ENABLED ? (process.env.OPENCODE_GO_API_KEY || '') : '';
const AI_REQUESTS_PER_MIN = toBoundedNumber(process.env.AI_REQUESTS_PER_MIN, 20, 1, 300);
const AI_DAILY_LIMIT = toBoundedNumber(process.env.AI_DAILY_LIMIT, 200, 1, 10000);
const AI_MAX_CONCURRENT = toBoundedNumber(process.env.AI_MAX_CONCURRENT, 2, 1, 20);
const AI_TIMEOUT_MS = toBoundedNumber(process.env.AI_TIMEOUT_MS, 60000, 10000, 120000);

/* ---------- 加载 AI 语境（构建产物） ---------- */
let aiContext = { lessons: {}, terms: {} };
try {
  aiContext = JSON.parse(fs.readFileSync(CONTEXT_FILE, 'utf8'));
} catch (err) {
  console.warn('[context] 未找到 data/ai-context.json（先运行 npm run build）：' + err.message);
}

/* ---------- 工具 ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendJson(res, status, payload, extraHeaders) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, extraHeaders || {}));
  res.end(body);
}

function stripHtml(html) {
  return String(html == null ? '' : html)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(text, max) {
  const s = String(text == null ? '' : text);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function readRawBody(req, maxBytes = 48 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (err) => reject(Object.assign(err, { statusCode: 400 })));
  });
}

async function readJsonBody(req, maxBytes = 48 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  try {
    return raw ? JSON.parse(raw) : {};
  } catch (err) {
    throw Object.assign(new Error('JSON 格式错误'), { statusCode: 400 });
  }
}

function getClientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return cf.trim().slice(0, 80);
  return String(req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}

/* ==========================================================================
   整站登录（scrypt 口令 + HMAC 会话 Cookie）
   ========================================================================== */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 8;
const loginFails = new Map();

function loginBlocked(ip) {
  const entry = loginFails.get(ip);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    loginFails.delete(ip);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILS;
}

function recordLoginFail(ip) {
  const now = Date.now();
  let entry = loginFails.get(ip);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    loginFails.set(ip, entry);
  }
  entry.count += 1;
  if (loginFails.size > 1000) {
    for (const [key, value] of loginFails) {
      if (now > value.resetAt) loginFails.delete(key);
    }
  }
}

function verifyPasscode(input) {
  const passcode = String(input == null ? '' : input);
  if (!passcode || passcode.length > 256) return null;
  for (const entry of AUTH_PASSCODES) {
    try {
      const derived = crypto.scryptSync(passcode, entry.salt, entry.hash.length, { N: 16384, r: 8, p: 1 });
      if (derived.length === entry.hash.length && crypto.timingSafeEqual(derived, entry.hash)) {
        return entry;
      }
    } catch (err) {
      /* try next */
    }
  }
  return null;
}

function parseCookies(req) {
  const raw = String(req.headers.cookie || '');
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    let val = part.slice(idx + 1).trim();
    try { val = decodeURIComponent(val); } catch (err) { /* keep raw */ }
    if (key) out[key] = val;
  }
  return out;
}

function signSessionPayload(payloadB64) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
}

function createSessionToken(label) {
  const now = Date.now();
  const payload = {
    v: 1,
    u: label,
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomBytes(8).toString('hex')
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return payloadB64 + '.' + signSessionPayload(payloadB64);
}

function verifySessionToken(token) {
  if (!AUTH_CONFIGURED || !token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = signSessionPayload(payloadB64);
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || payload.v !== 1 || typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

function getSession(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[SESSION_COOKIE]);
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https' || req.socket.encrypted) return true;
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  return host === 'cfw.ri7er.cn' || host.endsWith('.ri7er.cn');
}

function buildSessionCookie(req, token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeSeconds)}`
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

function buildClearCookie(req) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  return parts.join('; ');
}

async function handleLogin(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: '仅支持 POST' });
    return;
  }
  if (!AUTH_CONFIGURED) {
    sendJson(res, 503, { error: '登录功能尚未配置。' });
    return;
  }
  const ip = getClientIp(req);
  if (loginBlocked(ip)) {
    sendJson(res, 429, { error: '尝试次数过多，请 15 分钟后再试。' });
    return;
  }
  let raw = '';
  try {
    raw = await readRawBody(req, 4096);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  let passcode = '';
  try {
    if (contentType.includes('application/json')) {
      const data = JSON.parse(raw || '{}');
      passcode = String(data && (data.passcode || data.password) || '');
    } else {
      passcode = new URLSearchParams(raw).get('passcode') || '';
    }
  } catch (err) {
    sendJson(res, 400, { error: '请求格式错误' });
    return;
  }
  const entry = verifyPasscode(passcode);
  if (!entry) {
    recordLoginFail(ip);
    console.warn(`[auth] login failed ip=${ip}`);
    sendJson(res, 401, { error: '口令不正确，请重试。' });
    return;
  }
  loginFails.delete(ip);
  const token = createSessionToken(entry.label);
  const cookie = buildSessionCookie(req, token, SESSION_TTL_MS / 1000);
  console.log(`[auth] login ok user=${entry.label} ip=${ip} scope=ai`);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Set-Cookie': cookie,
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify({ ok: true, user: entry.label }));
}

function handleLogout(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.writeHead(405, { Allow: 'GET, POST', 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }
  const token = getSession(req);
  const headers = {
    'Set-Cookie': buildClearCookie(req),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  if (req.method === 'POST') {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers));
    res.end(JSON.stringify({ ok: true }));
  } else {
    res.writeHead(302, Object.assign({ Location: '/' }, headers));
    res.end();
  }
  if (token) console.log(`[auth] logout user=${token.u}`);
}

function handleSession(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: '仅支持 GET' });
    return;
  }
  const session = AUTH_CONFIGURED ? getSession(req) : null;
  sendJson(res, 200, {
    configured: AUTH_CONFIGURED,
    authenticated: !!session,
    user: session ? session.u : null
  });
}

/* ==========================================================================
   轻量检索（13 课按小节 + 46 术语，字符 bigram / 英文词 BM25）
   ========================================================================== */
const RETRIEVAL_STOPWORDS = new Set([
  '什么', '怎么', '如何', '为什', '可以', '这个', '那个', '一下', '我们', '你们',
  '帮我', '请帮', '解释', '说明', '这段', '原文', '一下', '以及', '还是', '或者'
]);

const RETRIEVAL_ASCII_RE = /[a-z0-9_]+/g;
const RETRIEVAL_CJK_RE = /[\u4e00-\u9fff]+/g;

function tokenizeRetrieval(text) {
  const s = String(text == null ? '' : text).toLowerCase();
  const out = [];
  let m;
  RETRIEVAL_ASCII_RE.lastIndex = 0;
  while ((m = RETRIEVAL_ASCII_RE.exec(s))) {
    const token = m[0];
    if (token.length >= 2 && !RETRIEVAL_STOPWORDS.has(token)) {
      out.push(token);
      if (token.includes('_')) {
        for (const part of token.split('_')) {
          if (part.length >= 3 && !RETRIEVAL_STOPWORDS.has(part)) out.push(part);
        }
      }
    }
  }
  RETRIEVAL_CJK_RE.lastIndex = 0;
  while ((m = RETRIEVAL_CJK_RE.exec(s))) {
    const run = m[0];
    if (run.length === 1) {
      if (!RETRIEVAL_STOPWORDS.has(run)) out.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        const bg = run.slice(i, i + 2);
        if (!RETRIEVAL_STOPWORDS.has(bg)) out.push(bg);
      }
    }
  }
  return out;
}

function buildRetrievalState(chunks) {
  const docs = [];
  const df = new Map();
  let totalLen = 0;
  for (const chunk of chunks) {
    const tf = new Map();
    let len = 0;
    const add = (text, weight) => {
      for (const token of tokenizeRetrieval(text)) {
        tf.set(token, (tf.get(token) || 0) + weight);
        len += weight;
      }
    };
    add(chunk.title || '', 2.2);
    add(chunk.text || '', 1);
    docs.push({ chunk, tf, len });
    totalLen += len;
    for (const token of tf.keys()) df.set(token, (df.get(token) || 0) + 1);
  }
  return {
    chunks,
    docs,
    df,
    N: docs.length,
    avgLen: docs.length ? totalLen / docs.length : 1
  };
}

let retrieval = { chunks: [], docs: [], df: new Map(), N: 0, avgLen: 1 };
try {
  const retrievalData = JSON.parse(fs.readFileSync(RETRIEVAL_FILE, 'utf8'));
  const chunks = Array.isArray(retrievalData.chunks) ? retrievalData.chunks : [];
  retrieval = buildRetrievalState(chunks);
} catch (err) {
  console.warn('[retrieval] 未找到 data/retrieval-index.json（先运行 npm run build）：' + err.message);
}

function retrieveChunks(query, lessonId, limit = 5) {
  if (!retrieval.N) return [];
  const queryTokens = tokenizeRetrieval(query);
  if (!queryTokens.length) return fallbackLessonChunks(lessonId, limit);
  const qCount = new Map();
  for (const token of queryTokens) qCount.set(token, (qCount.get(token) || 0) + 1);
  const results = [];
  for (const doc of retrieval.docs) {
    let score = 0;
    for (const [token, qWeight] of qCount) {
      const tf = doc.tf.get(token);
      if (!tf) continue;
      const df = retrieval.df.get(token) || 0;
      const idf = Math.log(1 + (retrieval.N - df + 0.5) / (df + 0.5));
      const denom = tf + 1.2 * (1 - 0.75 + 0.75 * (doc.len / Math.max(1, retrieval.avgLen)));
      score += idf * ((tf * (1.2 + 1)) / denom) * Math.min(qWeight, 3);
    }
    if (score > 0) {
      if (lessonId && doc.chunk.lessonId === lessonId) score *= 1.06;
      results.push({ score, chunk: doc.chunk });
    }
  }
  results.sort((a, b) => b.score - a.score);
  const top = results.slice(0, limit);
  if (!top.length) return fallbackLessonChunks(lessonId, limit);
  return top;
}

function fallbackLessonChunks(lessonId, limit) {
  if (!lessonId) return [];
  return retrieval.chunks
    .filter((chunk) => chunk.lessonId === lessonId && chunk.type === 'lesson')
    .slice(0, limit)
    .map((chunk, i) => ({ score: 1 - i * 0.01, chunk }));
}

function sourceForClient(chunk) {
  if (!chunk) return null;
  if (chunk.type === 'term') {
    return {
      type: 'term',
      termId: chunk.termId,
      termName: chunk.termName,
      title: chunk.title
    };
  }
  if (chunk.type === 'lesson') {
    return {
      type: 'lesson',
      lessonId: chunk.lessonId,
      lessonLabel: chunk.lessonLabel,
      lessonTitle: chunk.lessonTitle,
      sectionId: chunk.sectionId || '',
      sectionTitle: chunk.sectionTitle || '',
      title: chunk.title
    };
  }
  return null;
}

/* ---------- 简易限流 / 每日额度 / 并发控制 ---------- */
const rateBuckets = new Map();
function checkRateLimit(req) {
  const ip = getClientIp(req);
  const now = Date.now();
  const windowMs = 60 * 1000;
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > windowMs) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (rateBuckets.size > 2000) {
    for (const [key, val] of rateBuckets) {
      if (now - val.start > windowMs * 5) rateBuckets.delete(key);
    }
  }
  return bucket.count <= AI_REQUESTS_PER_MIN;
}

let dailyAi = { date: '', count: 0 };
let activeAi = 0;
function currentUtcDate() {
  return new Date().toISOString().slice(0, 10);
}
function aiDailyCount() {
  const today = currentUtcDate();
  if (dailyAi.date !== today) dailyAi = { date: today, count: 0 };
  return dailyAi.count;
}
function consumeDailyAi() {
  const today = currentUtcDate();
  if (dailyAi.date !== today) dailyAi = { date: today, count: 0 };
  dailyAi.count += 1;
  return dailyAi.count;
}

/* ---------- 构造 AI 提示词 ---------- */
const MODES = new Set(['selection', 'term', 'quizReview', 'followup']);

function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return null;
  const out = [];
  let total = 0;
  for (const m of messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    if (typeof m.content !== 'string') continue;
    const content = m.content.trim();
    if (!content) continue;
    if (content.length > 4000 || total + content.length > 18000) return null;
    total += content.length;
    out.push({ role: m.role, content });
  }
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out.slice(-20);
}

function formatQuizReview(review) {
  if (!review || typeof review !== 'object') return '';
  const total = Math.max(0, Math.min(20, Number(review.total) || 0));
  const score = Math.max(0, Math.min(total || 999, Number(review.score) || 0));
  const wrong = Array.isArray(review.wrong) ? review.wrong.slice(0, 8) : [];
  let out = `得分：${score} / ${total}\n`;
  if (!wrong.length) {
    out += '这次测试全部答对，没有错题。请用 3 个要点总结本课重点，并提醒一个最容易混淆的地方。\n';
    return out;
  }
  out += `错题数量：${wrong.length}\n`;
  wrong.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    out += `\n【错题 ${i + 1}】\n`;
    out += `题目：${clip(stripHtml(item.prompt), 360)}\n`;
    out += `用户选择：${clip(stripHtml(item.userText), 240)}\n`;
    out += `正确答案：${clip(stripHtml(item.correctText), 240)}\n`;
    out += `原解析：${clip(stripHtml(item.explanation), 420)}\n`;
  });
  out += '\n请按错题顺序逐题讲解：每题先用一两句话点出错因，再给出正确理解或记忆抓手，不要逐字复述原解析；最后给一句复习建议。整体控制在 400 字以内。';
  return out;
}

function buildRetrievalQuery(payload, messages, mode, reviewText) {
  const parts = [];
  const userMessages = messages.filter((m) => m.role === 'user').slice(-2).map((m) => m.content);
  if (mode === 'term' && payload.termId) {
    const term = aiContext.terms[String(payload.termId)];
    if (term) {
      parts.push(term.name, stripHtml(term.short || ''));
      if (Array.isArray(term.points)) parts.push(term.points.map((p) => stripHtml(p)).join(' '));
    }
  }
  if (mode === 'selection' && payload.selection) {
    parts.push(String(payload.selection).slice(0, 1800));
  }
  if (mode === 'quizReview' && reviewText) {
    parts.push(reviewText.slice(0, 2200));
  }
  parts.push(...userMessages);
  return parts.join('\n');
}

function buildUpstreamMessages(payload) {
  const lessonId = String(payload.lessonId || '');
  const lesson = aiContext.lessons[lessonId];
  if (!lesson) throw Object.assign(new Error('未知课次'), { statusCode: 400 });
  const mode = MODES.has(payload.mode) ? payload.mode : 'selection';
  const messages = sanitizeMessages(payload.messages);
  if (!messages) throw Object.assign(new Error('消息格式无效或内容过长'), { statusCode: 400 });

  const reviewText = mode === 'quizReview' ? formatQuizReview(payload.quizReview) : '';
  const retrievalQuery = buildRetrievalQuery(payload, messages, mode, reviewText);
  const retrieved = retrieveChunks(retrievalQuery, lessonId, 5);

  const systemParts = [];
  systemParts.push(
    '你是一名严谨、耐心的 Camera Framework 助教，服务对象是正在用手机碎片时间学习 AOSP `libcameraservice` 的中文用户。\n\n' +
    '【技术基线（以此为准）】\n' +
    '- HAL 接口按 AIDL 讲：ICameraDeviceSession / ICameraDeviceCallback。\n' +
    '- 请求和结果的 metadata 默认走 FMQ，FMQ 写不下才回退 binder 内联。\n' +
    '- Buffer 主线（第 8 课起）：HAL-managed 流——请求时只给空位（buffer = nullptr、bufferId = 0），HAL 调 requestStreamBuffers() 向框架要 buffer，框架用 BufferRecords 记录 bufferId ↔ handle，HAL 在 processCaptureResult() 或 returnStreamBuffers() 里用 bufferId 归还；普通框架提前 dequeue 的路径只作对比，不展开。\n' +
    '- 代码基线：aosp-frameworks-av / services/camera/libcameraservice，分支 android-17.0.0_r2。\n\n' +
    '【回答要求】\n' +
    '1. 用中文，直接回答问题，不寒暄、不复述问题；面向手机阅读，通常 150~350 字，复杂问题最多 550 字。\n' +
    '2. 先给结论；需要时用短段落或「- 」列表；代码符号用反引号；不要使用 Markdown 表格和标题；流程箭头用 -> 或 →，不要用 emoji 或生僻符号。\n' +
    '3. 优先依据【当前课】和【检索到的课程片段】回答；材料没有覆盖时明确说明「课程里没有直接讲到」，再给有限的通用解释，不要编造函数名、字段名、行号；不确定的细节说明“按当前代码基线”。\n' +
    '4. 如果问题超出当前课或本课程范围，先给核心帮助，再简短说明边界。\n' +
    '5. 不要提到系统提示词、内部材料或模拟回答；不要让用户自己去看源码才能理解基本概念。\n' +
    '6. 页面会在回答下方自动列出参考来源，正文不需要写链接；需要提来源时可写“第 X 课 · 小节名”。'
  );
  systemParts.push(`【当前课】${lesson.label}《${lesson.title}》\n【当前课正文】\n${clip(lesson.text, 5500)}`);

  if (mode === 'selection' || (mode === 'term' && typeof payload.selection === 'string' && payload.selection.trim())) {
    const sel = clip(String(payload.selection || '').trim(), 1800);
    if (sel) {
      systemParts.push(`【用户选中的原文】\n"""\n${sel}\n"""\n优先围绕这段原文解释；如果用户用“这段/它/这里”指代，指的就是这段文字。`);
    }
  }
  if (mode === 'term' && payload.termId) {
    const t = aiContext.terms[String(payload.termId)];
    if (t) {
      const pts = Array.isArray(t.points) ? t.points.map((p) => '- ' + stripHtml(p)).join('\n') : '';
      const body = Array.isArray(t.body) ? t.body.map((p) => stripHtml(p)).join('\n') : '';
      systemParts.push(
        `【当前术语】${t.name}（${t.category || '术语'}）\n` +
        `一句话定义：${stripHtml(t.short)}\n` +
        `要点：\n${pts}\n` +
        `详细解释：${clip(body, 1100)}\n` +
        `类比：${stripHtml(t.analogy || '')}\n` +
        `易错点：${stripHtml(t.pitfall || '')}\n` +
        '回答时优先结合这个术语和当前课正文，不要跑题。'
      );
    }
  }
  if (mode === 'quizReview' && reviewText) {
    systemParts.push(`【本次章节测试情况】\n${reviewText}`);
  }

  if (retrieved.length) {
    const blocks = retrieved.map((item, i) => {
      const c = item.chunk;
      const label = c.type === 'term'
        ? `术语 · ${c.termName}`
        : `${c.lessonLabel}《${c.lessonTitle}》· ${c.sectionTitle || '课程概览'}`;
      return `[片段 ${i + 1}] ${label}\n${clip(c.text || '', 1300)}`;
    }).join('\n\n');
    systemParts.push(
      '【检索到的课程片段（来自全部 13 课与术语表，按相关度排序）】\n' +
      blocks + '\n\n' +
      '【检索使用规则】这些片段可能包含不同课次的相近概念；请结合当前课和用户问题筛选，不要整段照搬。' +
      '如果检索片段与当前课冲突，以当前课正文与源码基线为准；若片段不足以支撑答案，请明确说明。'
    );
  }

  const sources = [];
  const seen = new Set();
  if (mode === 'term' && payload.termId && aiContext.terms[String(payload.termId)]) {
    const t = aiContext.terms[String(payload.termId)];
    sources.push({ type: 'term', termId: String(payload.termId), termName: t.name, title: '术语 · ' + t.name });
    seen.add('term:' + String(payload.termId));
  }
  for (const item of retrieved) {
    const src = sourceForClient(item.chunk);
    if (!src) continue;
    const key = src.type === 'term' ? 'term:' + src.termId : 'lesson:' + src.lessonId + ':' + (src.sectionId || 'overview');
    if (seen.has(key)) continue;
    seen.add(key);
    sources.push(src);
    if (sources.length >= 4) break;
  }

  return {
    messages: [{ role: 'system', content: systemParts.join('\n\n---\n\n') }, ...messages],
    sources: sources.slice(0, 4),
    retrievalCount: retrieved.length
  };
}

/* ---------- 上游调用 ---------- */
function sseWrite(res, obj) {
  if (!res.writableEnded) {
    res.write('data: ' + JSON.stringify(obj) + '\n\n');
  }
}

function sanitizeSessionId(value) {
  const raw = String(value == null ? '' : value).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  return raw.length >= 8 ? raw : crypto.randomUUID();
}

async function handleAiChat(req, res) {
  if (!AI_ENABLED) {
    sendJson(res, 503, { error: 'AI 助教暂时关闭，当前版本仅提供课程阅读与章节测试。' });
    return;
  }
  if (!AI_API_KEY) {
    sendJson(res, 503, { error: 'AI 助教尚未配置模型密钥（OPENCODE_GO_API_KEY）。' });
    return;
  }
  if (!checkRateLimit(req)) {
    sendJson(res, 429, { error: '提问太快了，请稍等一分钟再试。' });
    return;
  }
  if (aiDailyCount() >= AI_DAILY_LIMIT) {
    sendJson(res, 429, { error: '今天的 AI 提问额度已用完，请明天再试。' });
    return;
  }
  if (activeAi >= AI_MAX_CONCURRENT) {
    sendJson(res, 429, { error: '当前提问较多，请稍后再试。' });
    return;
  }

  let payload;
  try {
    payload = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }
  let built;
  try {
    built = buildUpstreamMessages(payload);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message });
    return;
  }

  const mode = MODES.has(payload.mode) ? payload.mode : 'selection';
  consumeDailyAi();
  activeAi += 1;

  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientGone = true;
      controller.abort();
    }
  });

  const body = {
    model: AI_MODEL,
    messages: built.messages,
    stream: true,
    temperature: 0.3,
    max_tokens: 1000,
    stream_options: { include_usage: true }
  };
  if (/^deepseek/i.test(AI_MODEL)) {
    body.thinking = { type: 'disabled' };
  }

  let upstream;
  try {
    upstream = await fetch(AI_BASE + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: 'Bearer ' + AI_API_KEY,
        'User-Agent': 'camera-framework-wiki/1.0',
        'x-opencode-session': sanitizeSessionId(payload.aiSessionId)
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timeout);
    activeAi -= 1;
    console.error(`[ai-error] fetch failed lesson=${payload.lessonId} mode=${mode} msg=${err.message}`);
    if (!res.headersSent) sendJson(res, 502, { error: 'AI 助教暂时连不上，请稍后再试。' });
    return;
  }

  let outputChars = 0;
  let usage = null;
  let finished = false;

  try {
    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      console.error(`[ai-error] upstream ${upstream.status} lesson=${payload.lessonId} mode=${mode} detail=${clip(detail.replace(/\s+/g, ' '), 240)}`);
      if (!res.headersSent) {
        const message = upstream.status === 429
          ? 'AI 助教上游刚好限流或额度不足，请稍后再试。'
          : `AI 助教上游接口返回 ${upstream.status}，请稍后重试。`;
        sendJson(res, 502, { error: message });
      }
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    if (built.sources && built.sources.length) {
      sseWrite(res, { type: 'sources', sources: built.sources });
    }

    const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (upstreamType.includes('application/json')) {
      const data = await upstream.json();
      const text = data?.choices?.[0]?.message?.content || '';
      if (text) {
        outputChars += text.length;
        sseWrite(res, { type: 'delta', text });
      }
      usage = data?.usage || null;
      finished = true;
    } else {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let sawDone = false;
      while (!sawDone) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line || !line.startsWith('data:')) continue;
          const dataLine = line.slice(5).trim();
          if (!dataLine) continue;
          if (dataLine === '[DONE]') {
            sawDone = true;
            break;
          }
          let obj;
          try { obj = JSON.parse(dataLine); } catch (err) { continue; }
          if (obj.usage) usage = obj.usage;
          const delta = obj?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            outputChars += delta.length;
            sseWrite(res, { type: 'delta', text: delta });
          }
        }
      }
      finished = true;
    }
    if (!clientGone) {
      sseWrite(res, { type: 'done' });
      if (!res.writableEnded) res.end();
    }
  } catch (err) {
    if (clientGone) {
      /* 用户关闭了面板/断开连接：静默 */
    } else {
      console.error(`[ai-error] stream lesson=${payload.lessonId} mode=${mode} msg=${err.message}`);
      sseWrite(res, { type: 'error', message: '回答中断了，请重试。' });
      if (!res.writableEnded) res.end();
    }
  } finally {
    clearTimeout(timeout);
    activeAi = Math.max(0, activeAi - 1);
  }

  const ms = Date.now() - started;
  const tokens = usage ? ` tokens=${usage.prompt_tokens || 0}+${usage.completion_tokens || 0}` : '';
  const allowance = usage && usage.opencode && typeof usage.opencode.allowance === 'number'
    ? ` allowance=${usage.opencode.allowance.toFixed(6)}`
    : '';
  console.log(`[ai] lesson=${payload.lessonId} mode=${mode} chars=${outputChars} refs=${built.retrievalCount}${tokens}${allowance} ms=${ms}${finished ? '' : ' incomplete'}`);
}

/* ---------- 静态文件 ---------- */
async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  let rel = decoded.replace(/^\/+/, '');
  if (!rel || decoded.endsWith('/')) rel = path.join(rel, 'index.html');
  const absolute = path.resolve(PUBLIC_DIR, rel);
  if (absolute !== PUBLIC_DIR && !absolute.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  let stat;
  try {
    stat = await fsp.stat(absolute);
    if (stat.isDirectory()) {
      const indexFile = path.join(absolute, 'index.html');
      stat = await fsp.stat(indexFile);
      return streamFile(req, res, indexFile, stat);
    }
  } catch (err) {
    return serveNotFound(res, pathname);
  }
  return streamFile(req, res, absolute, stat);
}

function streamFile(req, res, file, stat) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const headers = {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'private, no-cache' : 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    if (!res.writableEnded) res.end('Internal Server Error');
  });
  stream.pipe(res);
}

async function serveNotFound(res, pathname) {
  try {
    const page = await fsp.readFile(path.join(PUBLIC_DIR, '404.html'));
    res.writeHead(404, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': page.length,
      'Cache-Control': 'no-store'
    });
    res.end(page);
  } catch (err) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

/* ---------- 路由 ---------- */
const server = http.createServer(async (req, res) => {
  let parsed;
  try {
    parsed = new URL(req.url, 'http://localhost');
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  const pathname = parsed.pathname;

  if (pathname === '/api/auth/login') {
    await handleLogin(req, res);
    return;
  }
  if (pathname === '/api/auth/logout' || pathname === '/logout') {
    handleLogout(req, res);
    return;
  }
  if (pathname === '/api/auth/session') {
    handleSession(req, res);
    return;
  }
  if (pathname === '/login') {
    res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      auth: {
        requiredForAI: true,
        configured: AUTH_CONFIGURED
      },
      ai: {
        enabled: AI_ENABLED,
        configured: AI_ENABLED && !!AI_API_KEY,
        model: AI_MODEL,
        contextLoaded: Object.keys(aiContext.lessons || {}).length > 0,
        retrievalChunks: retrieval.N
      }
    });
    return;
  }
  if (pathname === '/api/ai/chat') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: '仅支持 POST' });
      return;
    }
    if (!AI_ENABLED) {
      sendJson(res, 503, { error: 'AI 助教暂时关闭，当前版本只提供课程阅读与章节测试。' });
      return;
    }
    if (!AUTH_CONFIGURED) {
      sendJson(res, 503, { error: 'AI 助教登录尚未配置，暂时不可用。' });
      return;
    }
    if (!getSession(req)) {
      sendJson(res, 401, { error: '使用 AI 助教需要先输入访问口令。', authRequired: true });
      return;
    }
    try {
      await handleAiChat(req, res);
    } catch (err) {
      console.error('[server-error] ' + err.stack);
      if (!res.headersSent) sendJson(res, 500, { error: '服务内部错误' });
      else if (!res.writableEnded) res.end();
    }
    return;
  }
  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { error: 'API Not Found' });
    return;
  }
  try {
    await serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[static-error] ' + err.message);
    if (!res.headersSent) sendJson(res, 500, { error: '服务内部错误' });
    else if (!res.writableEnded) res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[cfw-wiki] listening on http://${HOST}:${PORT}`);
  console.log(`[cfw-wiki] auth configured=${AUTH_CONFIGURED} users=${AUTH_PASSCODES.length} ttl=${SESSION_TTL_HOURS}h scope=ai-only`);
  console.log(`[cfw-wiki] ai enabled=${AI_ENABLED}${AI_ENABLED
    ? ` configured=${!!AI_API_KEY} model=${AI_MODEL} base=${AI_BASE} retrievalChunks=${retrieval.N} limits=rate:${AI_REQUESTS_PER_MIN}/min daily:${AI_DAILY_LIMIT} concurrent:${AI_MAX_CONCURRENT}`
    : ' (disabled)'}`);
});

function shutdown(signal) {
  console.log(`[cfw-wiki] ${signal} received, closing...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
