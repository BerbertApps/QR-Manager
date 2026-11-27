/**
 * Camada de persistência.
 * - No Vercel (com UPSTASH_* configurado): usa Upstash Redis via REST.
 * - No computador (sem essas variáveis): continua usando data/codes.json.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const URL_REDIS = String(process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const TOKEN_REDIS = String(process.env.UPSTASH_REDIS_REST_TOKEN || '');
const USE_REDIS = Boolean(URL_REDIS && TOKEN_REDIS);

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'codes.json');
const IDS_KEY = 'qr:ids';
const keyFor = id => `qr:${id}`;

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
  if (!USE_REDIS && localCache) writeLocal();
}

function headers() {
  return {
    Authorization: `Bearer ${TOKEN_REDIS}`,
    'Content-Type': 'application/json'
  };
}

async function command(parts) {
  const response = await fetch(URL_REDIS, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(parts),
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error(`Upstash HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const payload = await response.json();
  if (payload.error) throw new Error(String(payload.error));
  return payload.result;
}

async function pipeline(commands) {
  if (!commands.length) return [];
  const response = await fetch(`${URL_REDIS}/pipeline`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(commands),
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error(`Upstash pipeline HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const payload = await response.json();
  if (!Array.isArray(payload)) throw new Error('Resposta inválida do Upstash');
  return payload.map(item => {
    if (item.error) throw new Error(String(item.error));
    return item.result;
  });
}

async function getCodes() {
  if (!USE_REDIS) return readLocal().codes.slice();
  const ids = (await command(['SMEMBERS', IDS_KEY])) || [];
  if (!ids.length) return [];
  const raw = await pipeline(ids.map(id => ['GET', keyFor(id)]));
  return raw.filter(Boolean).map(value => JSON.parse(value));
}

async function getCode(id) {
  if (!USE_REDIS) return readLocal().codes.find(c => c.id === id) || null;
  const raw = await command(['GET', keyFor(id)]);
  return raw ? JSON.parse(raw) : null;
}

async function saveCode(code) {
  if (!USE_REDIS) {
    const data = readLocal();
    const index = data.codes.findIndex(c => c.id === code.id);
    if (index === -1) data.codes.push(code);
    else data.codes[index] = code;
    writeLocal();
    return;
  }
  await pipeline([
    ['SET', keyFor(code.id), JSON.stringify(code)],
    ['SADD', IDS_KEY, code.id]
  ]);
}

async function deleteCode(id) {
  if (!USE_REDIS) {
    const data = readLocal();
    data.codes = data.codes.filter(c => c.id !== id);
    writeLocal();
    return;
  }
  await pipeline([['DEL', keyFor(id)], ['SREM', IDS_KEY, id]]);
}

async function replaceAll(codes) {
  if (!USE_REDIS) {
    readLocal().codes = codes;
    writeLocal();
    return;
  }
  const ids = (await command(['SMEMBERS', IDS_KEY])) || [];
  const cleanup = ids.map(id => ['DEL', keyFor(id)]);
  cleanup.push(['DEL', IDS_KEY]);
  await pipeline(cleanup);
  if (!codes.length) return;
  const writes = codes.flatMap(code => [
    ['SADD', IDS_KEY, code.id],
    ['SET', keyFor(code.id), JSON.stringify(code)]
  ]);
  await pipeline(writes);
}

module.exports = {
  isRemote: USE_REDIS,
  getCodes,
  getCode,
  saveCode,
  deleteCode,
  replaceAll,
  flushLocal
};
