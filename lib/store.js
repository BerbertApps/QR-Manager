/**
 * Camada de persistência.
 * - No Vercel (com SUPABASE_* configurado): usa Supabase Postgres via REST.
 * - No computador (sem essas variáveis): continua usando data/codes.json.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);
const TABLE = `${SUPABASE_URL}/rest/v1/qr_codes`;

if (USE_SUPABASE && /^sb_(secret|publishable)_/.test(SUPABASE_KEY)) {
  console.warn('[aviso] SUPABASE_SERVICE_ROLE_KEY deve ser a chave service_role legada (começa com eyJ...). Chaves sb_secret_/sb_publishable_ retornam 401 na REST.');
}

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'codes.json');

let localCache = null;

function readLocal() {
  if (localCache) return localCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    localCache = Array.isArray(parsed.codes) ? parsed : { version: 1, codes: [] };
  } catch (err) {
    localCache = { version: 1, codes: [] };
  }
  return localCache;
}

function writeLocal() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = DATA_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(localCache, null, 2));
  fs.renameSync(temp, DATA_FILE);
}

function flushLocal() {
  if (!USE_SUPABASE && localCache) writeLocal();
}

function headers(extra = {}) {
  return {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    ...extra
  };
}

async function request(pathAndQuery, options = {}) {
  const response = await fetch(`${TABLE}${pathAndQuery}`, {
    ...options,
    headers: headers(options.headers),
    cache: 'no-store'
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 400);
    throw new Error(`Supabase HTTP ${response.status}: ${detail}`);
  }
  const raw = await response.text();
  return raw ? JSON.parse(raw) : null;
}

function toRow(code) {
  return {
    id: code.id,
    name: String(code.name || ''),
    type: String(code.type || 'link'),
    target: String(code.target || ''),
    content: String(code.content || ''),
    active: code.active !== false,
    style: code.style && typeof code.style === 'object' ? code.style : {},
    created_at: Number(code.createdAt) || Date.now(),
    scans: Number(code.scans) || 0,
    history: Array.isArray(code.history) ? code.history : []
  };
}

function fromRow(row) {
  return {
    id: row.id,
    name: row.name || '',
    type: row.type || 'link',
    target: row.target || '',
    content: row.content || '',
    active: row.active !== false,
    style: row.style && typeof row.style === 'object' ? row.style : {},
    createdAt: Number(row.created_at) || Date.now(),
    scans: Number(row.scans) || 0,
    history: Array.isArray(row.history) ? row.history : []
  };
}

async function getCodes() {
  if (!USE_SUPABASE) return readLocal().codes.slice();
  const rows = await request('?select=*&order=created_at.desc');
  return (rows || []).map(fromRow);
}

async function getCode(id) {
  if (!USE_SUPABASE) return readLocal().codes.find(c => c.id === id) || null;
  const rows = await request(`?select=*&id=eq.${encodeURIComponent(id)}`);
  return rows && rows.length ? fromRow(rows[0]) : null;
}

async function saveCode(code) {
  if (!USE_SUPABASE) {
    const data = readLocal();
    const index = data.codes.findIndex(c => c.id === code.id);
    if (index === -1) data.codes.push(code);
    else data.codes[index] = code;
    writeLocal();
    return;
  }
  await request('', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([toRow(code)])
  });
}

async function deleteCode(id) {
  if (!USE_SUPABASE) {
    const data = readLocal();
    data.codes = data.codes.filter(c => c.id !== id);
    writeLocal();
    return;
  }
  await request(`?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
}

async function replaceAll(codes) {
  if (!USE_SUPABASE) {
    readLocal().codes = codes;
    writeLocal();
    return;
  }
  await request('?id=not.is.null', { method: 'DELETE' });
  for (let i = 0; i < codes.length; i += 100) {
    const batch = codes.slice(i, i + 100).map(toRow);
    await request('', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(batch)
    });
  }
}

module.exports = {
  isRemote: USE_SUPABASE,
  backend: USE_SUPABASE ? 'supabase' : 'local',
  getCodes,
  getCode,
  saveCode,
  deleteCode,
  replaceAll,
  flushLocal
};
