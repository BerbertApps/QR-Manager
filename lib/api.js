/**
 * Lógica da API compartilhada entre o servidor local e as funções do Vercel.
 */
'use strict';

const crypto = require('crypto');
const store = require('./store');

const TYPES = new Set(['link', 'whatsapp', 'instagram', 'google', 'wifi', 'pix', 'text', 'blank']);
const DYNAMIC_TYPES = new Set(['link', 'whatsapp', 'instagram', 'google', 'blank']);
const MAX_HISTORY = 1000;

function getBaseUrl(req) {
  const configured = String(process.env.QR_BASE_URL || process.env.PUBLIC_BASE_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const rawProto = req.headers['x-forwarded-proto'] ||
    (req.socket && req.socket.encrypted ? 'https' : 'http');
  const proto = String(rawProto).split(',')[0].trim();
  return `${proto}://${host}`;
}

function newId(codes) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do {
    const bytes = crypto.randomBytes(7);
    id = Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
  } while (codes.some(c => c.id === id));
  return id;
}

function str(value, max = 2000) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function cleanColor(value, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value) : fallback;
}

function cleanStyle(input = {}) {
  return {
    fg: cleanColor(input.fg, '#0f172a'),
    bg: cleanColor(input.bg, '#ffffff'),
    size: [256, 512, 1024].includes(Number(input.size)) ? Number(input.size) : 512,
    margin: Math.min(10, Math.max(0, Number(input.margin) || 0)),
    ec: ['L', 'M', 'Q', 'H'].includes(input.ec) ? input.ec : 'H',
    logo: typeof input.logo === 'string' &&
      /^data:image\/(png|jpeg|webp);base64,/.test(input.logo) && input.logo.length < 350000
      ? input.logo : '',
    frame: cleanFrame(input.frame || {})
  };
}

function cleanFrame(input) {
  const templates = new Set(['none', 'card', 'tag', 'badge', 'minimal']);
  const number = (value, max) => Math.min(max, Math.max(0, Number(value) || 0));
  return {
    template: templates.has(input.template) ? input.template : 'none',
    color: cleanColor(input.color, '#4f46e5'),
    bg: cleanColor(input.bg, '#ffffff'),
    border: number(input.border, 20),
    radius: number(input.radius, 48),
    padding: number(input.padding, 48),
    title: str(input.title, 60),
    subtitle: str(input.subtitle, 60),
    showTitle: input.showTitle !== false,
    showSubtitle: input.showSubtitle !== false
  };
}

function normalizeCode(input = {}) {
  const type = TYPES.has(input.type) ? input.type : 'link';
  const isDynamic = DYNAMIC_TYPES.has(type);
  return {
    name: str(input.name, 80),
    type,
    target: isDynamic ? str(input.target, 2000) : '',
    content: isDynamic ? '' : str(input.content, 2000),
    active: input.active !== false,
    style: cleanStyle(input.style || {})
  };
}

function publicCode(code, baseUrl) {
  return {
    ...code,
    qrUrl: DYNAMIC_TYPES.has(code.type) ? `${baseUrl}/r/${code.id}` : '',
    effectiveUrl: DYNAMIC_TYPES.has(code.type) ? (code.target || `${baseUrl}/r/${code.id}`) : code.content
  };
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function htmlPage(title, body) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · QR Manager</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f1f5f9;color:#0f172a;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px}
.card{max-width:520px;width:100%;background:#fff;border-radius:20px;padding:40px;text-align:center;box-shadow:0 18px 50px rgba(15,23,42,.09)}
.badge{display:inline-grid;place-items:center;width:56px;height:56px;border-radius:16px;background:#eef2ff;color:#4f46e5;font-size:26px;margin-bottom:16px}
h1{font-size:1.5rem;margin:0 0 8px}p{color:#64748b;margin:0 0 20px}
a{display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600}
</style></head><body><div class="card"><div class="badge">◉</div><h1>${escapeHtml(title)}</h1><p>${body}</p><a href="/">Ir para o painel</a></div></body></html>`;
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function text(res, status, body, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    req.on('data', chunk => {
      length += chunk.length;
      if (length > 2 * 1024 * 1024) {
        reject(new Error('Corpo da requisição muito grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new Error('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

async function recordScan(code, req) {
  code.scans = Number(code.scans || 0) + 1;
  code.history = Array.isArray(code.history) ? code.history : [];
  code.history.push({
    t: Date.now(),
    ref: str(req.headers.referer, 200),
    ua: str(req.headers['user-agent'], 180)
  });
  if (code.history.length > MAX_HISTORY) code.history = code.history.slice(-MAX_HISTORY);
  await store.saveCode(code);
}

function sourceName(referer) {
  try {
    const value = new URL(str(referer, 200));
    return value.hostname.replace(/^www\./, '') || 'Direto';
  } catch (err) {
    return 'Direto';
  }
}

function parseAgent(agent) {
  const value = String(agent || '');
  const device = /iPad|Tablet/i.test(value) ? 'Tablet'
    : /Android|iPhone|iPod|Mobile/i.test(value) ? 'Celular' : 'Desktop';
  const browser = /Edg\//i.test(value) ? 'Edge'
    : /OPR\//i.test(value) ? 'Opera'
    : /Firefox\//i.test(value) ? 'Firefox'
    : /Chrome\//i.test(value) ? 'Chrome'
    : /Safari\//i.test(value) ? 'Safari' : 'Outro';
  return { device, browser };
}

function periodBuckets(days, scans) {
  const buckets = [];
  if (days === null) {
    const first = scans.length ? scans[0].t : Date.now();
    const cursor = new Date(first);
    cursor.setUTCDate(1);
    const end = new Date();
    end.setUTCDate(1);
    while (cursor <= end && buckets.length < 60) {
      buckets.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    if (!buckets.length) buckets.push(end.toISOString().slice(0, 7));
    return buckets;
  }
  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(cursor);
    day.setDate(day.getDate() - i);
    buckets.push(day.toISOString().slice(0, 10));
  }
  return buckets;
}

// --------------------------------------------------------------- handlers --

async function handleApi(req, res, url, baseUrl) {
  const parts = url.pathname.split('/').filter(Boolean);
  const method = req.method;

  if (parts[1] === 'config' && method === 'GET') {
    return json(res, 200, { baseUrl, types: [...TYPES] });
  }

  if (parts[1] === 'diag' && method === 'GET') {
    const supabaseUrl = String(process.env.SUPABASE_URL || '');
    const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '');
    let host = null;
    try { host = supabaseUrl ? new URL(supabaseUrl).hostname : null; } catch (err) { host = 'invalida'; }
    return json(res, 200, {
      backend: store.backend,
      commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
      vercel: Boolean(process.env.VERCEL),
      supabaseHost: host,
      keyType: !key ? 'ausente' : key.startsWith('sb_secret_') ? 'sb_secret' :
        key.startsWith('sb_publishable_') ? 'sb_publishable' :
        key.startsWith('eyJ') ? 'jwt_service_role' : 'outro',
      keyPrefix: key.slice(0, 6),
      upstashConfigured: Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN),
      qrBaseUrl: Boolean(process.env.QR_BASE_URL || process.env.PUBLIC_BASE_URL)
    });
  }

  if (parts[1] === 'stats' && method === 'GET') {
    const codes = await store.getCodes();
    const requested = String(url.searchParams.get('period') || '7');
    const days = requested === 'all' ? null
      : ['7', '15', '30', '90'].includes(requested) ? Number(requested) : 7;
    const period = days === null ? 'all' : String(days);
    const dayMs = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const start = days === null ? null : now - days * dayMs;
    const previousStart = days === null ? null : start - days * dayMs;

    const scans = [];
    codes.forEach(code => (Array.isArray(code.history) ? code.history : []).forEach(item => {
      const t = Number(item && item.t);
      if (t > 0) scans.push({ t, code, ref: String((item && item.ref) || ''), ua: String((item && item.ua) || '') });
    }));
    scans.sort((a, b) => a.t - b.t);

    const inPeriod = scans.filter(item => start === null || item.t >= start);
    const previous = start === null ? [] : scans.filter(item => item.t >= previousStart && item.t < start);
    const growth = previous.length
      ? Math.round((inPeriod.length - previous.length) / previous.length * 1000) / 10
      : null;

    const buckets = periodBuckets(days, scans);
    const keyForScan = t => days === null ? new Date(t).toISOString().slice(0, 7) : new Date(t).toISOString().slice(0, 10);
    const series = buckets.map(day => ({ day, scans: 0 }));
    const bucketIndex = new Map(series.map((item, index) => [item.day, index]));
    inPeriod.forEach(item => {
      const index = bucketIndex.get(keyForScan(item.t));
      if (index !== undefined) series[index].scans++;
    });

    let peak = null;
    series.forEach(item => { if (item.scans > 0 && (!peak || item.scans > peak.scans)) peak = item; });

    const perCode = new Map();
    inPeriod.forEach(item => {
      const current = perCode.get(item.code.id) || {
        id: item.code.id, name: item.code.name || item.code.id, type: item.code.type,
        scans: 0, total: Number(item.code.scans || 0), last: 0
      };
      current.scans++;
      current.last = Math.max(current.last, item.t);
      perCode.set(item.code.id, current);
    });
    const topCodes = [...perCode.values()].sort((a, b) => b.scans - a.scans).slice(0, 6);

    const byType = new Map();
    codes.forEach(code => {
      const current = byType.get(code.type) || { type: code.type, codes: 0, scans: 0 };
      current.codes++;
      byType.set(code.type, current);
    });
    inPeriod.forEach(item => {
      const current = byType.get(item.code.type) || { type: item.code.type, codes: 0, scans: 0 };
      current.scans++;
      byType.set(item.code.type, current);
    });

    const sources = new Map();
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, scans: 0 }));
    const weekdays = Array.from({ length: 7 }, (_, day) => ({ day, scans: 0 }));
    inPeriod.forEach(item => {
      const source = sourceName(item.ref);
      sources.set(source, (sources.get(source) || 0) + 1);
      const date = new Date(item.t);
      hours[date.getHours()].scans++;
      weekdays[date.getDay()].scans++;
    });
    const topSources = [...sources.entries()]
      .map(([source, scans]) => ({ source, scans }))
      .sort((a, b) => b.scans - a.scans).slice(0, 6);

    const recent = inPeriod.slice(-8).reverse().map(item => {
      const agent = parseAgent(item.ua);
      return {
        t: item.t, codeId: item.code.id, codeName: item.code.name || item.code.id,
        source: sourceName(item.ref), device: agent.device, browser: agent.browser
      };
    });

    return json(res, 200, {
      period,
      granularity: days === null ? 'month' : 'day',
      totalCodes: codes.length,
      activeCodes: codes.filter(code => code.active).length,
      inactiveCodes: codes.filter(code => !code.active).length,
      totalScans: codes.reduce((sum, code) => sum + Number(code.scans || 0), 0),
      periodScans: inPeriod.length,
      previousScans: previous.length,
      growth,
      dailyAverage: Math.round(inPeriod.length / Math.max(1, days || series.length) * 10) / 10,
      peak,
      codesWithScans: perCode.size,
      series,
      daily: series,
      topCodes,
      byType: [...byType.values()].sort((a, b) => b.scans - a.scans || b.codes - a.codes),
      sources: topSources,
      hours,
      weekdays,
      recent
    });
  }

  if (parts[1] === 'export' && method === 'GET') {
    const codes = await store.getCodes();
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="qr-manager-backup.json"'
    });
    return res.end(JSON.stringify({ version: 1, codes }, null, 2));
  }

  if (parts[1] === 'import' && method === 'POST') {
    try {
      const body = await readJson(req);
      if (!body || !Array.isArray(body.codes)) throw new Error('Arquivo inválido');
      const used = new Set();
      const codes = body.codes.map(raw => {
        const normalized = normalizeCode(raw);
        let id = str(raw.id, 16).toUpperCase();
        if (!/^[A-Z0-9]{4,16}$/.test(id) || used.has(id)) id = newId([]);
        used.add(id);
        return {
          id, ...normalized,
          createdAt: Number(raw.createdAt) || Date.now(),
          scans: Number(raw.scans) || 0,
          history: Array.isArray(raw.history) ? raw.history.slice(-MAX_HISTORY) : []
        };
      });
      await store.replaceAll(codes);
      return json(res, 200, { ok: true, total: codes.length });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (parts[1] !== 'codes') return json(res, 404, { error: 'Rota não encontrada' });

  const id = parts[2] ? decodeURIComponent(parts[2]) : null;
  const codes = await store.getCodes();

  if (!id && method === 'GET') {
    const list = codes.slice().sort((a, b) => b.createdAt - a.createdAt).map(c => publicCode(c, baseUrl));
    return json(res, 200, { codes: list, baseUrl });
  }

  if (!id && method === 'POST') {
    try {
      const body = await readJson(req);
      const code = {
        id: newId(codes),
        ...normalizeCode(body),
        createdAt: Date.now(),
        scans: 0,
        history: []
      };
      await store.saveCode(code);
      return json(res, 201, { code: publicCode(code, baseUrl) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  const current = codes.find(c => c.id === id);
  if (!current) return json(res, 404, { error: 'QR Code não encontrado' });

  if (method === 'GET') {
    return json(res, 200, { code: publicCode(current, baseUrl) });
  }

  if (method === 'PATCH' || method === 'PUT') {
    try {
      const body = await readJson(req);
      const updated = { ...current, ...normalizeCode({ ...current, ...body }) };
      await store.saveCode(updated);
      return json(res, 200, { code: publicCode(updated, baseUrl) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (method === 'DELETE') {
    await store.deleteCode(id);
    return json(res, 200, { ok: true, removed: id });
  }

  return json(res, 405, { error: 'Método não permitido' });
}

async function handleRedirect(req, res, url, baseUrl) {
  const parts = url.pathname.split('/').filter(Boolean);
  const index = parts.indexOf('r');
  const id = index >= 0 && parts[index + 1] ? decodeURIComponent(parts[index + 1]) : '';
  const code = await store.getCode(id);
  if (!code) {
    return text(res, 404, htmlPage('QR Code não encontrado', 'Este endereço não corresponde a nenhum QR Code criado aqui.'), 'text/html; charset=utf-8');
  }
  if (!code.active) {
    return text(res, 200, htmlPage('QR Code desativado', 'O destino deste QR Code foi desativado pelo administrador.'), 'text/html; charset=utf-8');
  }
  if (!code.target) {
    return text(res, 200, htmlPage('QR Code aguardando destino', 'Este QR Code está pronto para uso. Defina o destino no painel para ativá-lo.'), 'text/html; charset=utf-8');
  }
  await recordScan(code, req);
  res.writeHead(302, { Location: code.target, 'Cache-Control': 'no-store' });
  res.end();
}

async function handler(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const baseUrl = getBaseUrl(req);
  const parts = url.pathname.split('/').filter(Boolean);

  try {
    if (parts[0] === 'r' || parts[1] === 'r') {
      return await handleRedirect(req, res, url, baseUrl);
    }
    return await handleApi(req, res, url, baseUrl);
  } catch (err) {
    console.error('[erro]', err);
    if (!res.headersSent) json(res, 500, { error: 'Erro interno do servidor' });
  }
}

module.exports = {
  TYPES, DYNAMIC_TYPES,
  getBaseUrl, newId, str, cleanStyle, normalizeCode, publicCode,
  escapeHtml, htmlPage, json, text, readJson,
  handleApi, handleRedirect, handler
};
