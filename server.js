/**
 * QR Manager - servidor para QR Codes dinâmicos
 * Sem dependências externas: basta `node server.js`.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'codes.json');
const MAX_HISTORY = 1000;

const TYPES = new Set(['link', 'whatsapp', 'instagram', 'google', 'wifi', 'text', 'blank']);
const DYNAMIC_TYPES = new Set(['link', 'whatsapp', 'instagram', 'google', 'blank']);

// ---------------------------------------------------------------- dados ----

function emptyData() {
  return { version: 1, codes: [] };
}

function loadData() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!parsed || !Array.isArray(parsed.codes)) return emptyData();
    return parsed;
  } catch (err) {
    return emptyData();
  }
}

let data = loadData();

let saveTimer = null;
function saveData() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const temp = DATA_FILE + '.tmp';
      fs.writeFileSync(temp, JSON.stringify(data, null, 2));
      fs.renameSync(temp, DATA_FILE);
    } catch (err) {
      console.error('[erro] Falha ao salvar dados:', err.message);
    }
  }, 80);
}

function saveDataNow() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE + '.tmp', JSON.stringify(data, null, 2));
    fs.renameSync(DATA_FILE + '.tmp', DATA_FILE);
  } catch (err) {
    console.error('[erro] Falha ao salvar dados:', err.message);
  }
}

process.on('SIGINT', () => { saveDataNow(); process.exit(0); });
process.on('SIGTERM', () => { saveDataNow(); process.exit(0); });

// ------------------------------------------------------------- utilitários -

function getBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const rawProto = req.headers['x-forwarded-proto'] ||
    (req.socket && req.socket.encrypted ? 'https' : 'http');
  const proto = String(rawProto).split(',')[0].trim();
  return `${proto}://${host}`;
}

function newId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id;
  do {
    const bytes = crypto.randomBytes(7);
    id = Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
  } while (data.codes.some(c => c.id === id));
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
    logo: typeof input.logo === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(input.logo) && input.logo.length < 350000
      ? input.logo
      : ''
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

function findIndex(id) {
  return data.codes.findIndex(c => c.id === id);
}

function qrUrl(baseUrl, id) {
  return `${baseUrl}/r/${id}`;
}

function publicCode(code, baseUrl) {
  return {
    ...code,
    qrUrl: DYNAMIC_TYPES.has(code.type) ? qrUrl(baseUrl, code.id) : '',
    effectiveUrl: DYNAMIC_TYPES.has(code.type) ? (code.target || qrUrl(baseUrl, code.id)) : code.content
  };
}

function recordScan(code, req) {
  code.scans = Number(code.scans || 0) + 1;
  code.history = Array.isArray(code.history) ? code.history : [];
  code.history.push({
    t: Date.now(),
    ref: str(req.headers.referer, 200),
    ua: str(req.headers['user-agent'], 180)
  });
  if (code.history.length > MAX_HISTORY) {
    code.history = code.history.slice(-MAX_HISTORY);
  }
  saveData();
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

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

// -------------------------------------------------------------- respostas --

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

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function serveStatic(req, res, pathname) {
  const relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
    .replace(/^[/\\]+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return text(res, 403, 'Acesso negado');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      return text(res, 404, 'Arquivo não encontrado');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

// ----------------------------------------------------------------- rotas ---

function handleApi(req, res, url, baseUrl) {
  const parts = url.pathname.split('/').filter(Boolean); // api, codes, :id, ...
  const method = req.method;

  if (parts[1] === 'config' && method === 'GET') {
    return json(res, 200, { baseUrl, types: [...TYPES] });
  }

  if (parts[1] === 'stats' && method === 'GET') {
    const totalScans = data.codes.reduce((sum, c) => sum + Number(c.scans || 0), 0);
    const daily = {};
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      daily[d.toISOString().slice(0, 10)] = 0;
    }
    data.codes.forEach(c => (c.history || []).forEach(h => {
      const key = new Date(h.t).toISOString().slice(0, 10);
      if (key in daily) daily[key]++;
    }));
    return json(res, 200, {
      totalCodes: data.codes.length,
      activeCodes: data.codes.filter(c => c.active).length,
      totalScans,
      daily: Object.entries(daily).map(([day, scans]) => ({ day, scans }))
    });
  }

  if (parts[1] === 'export' && method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="qr-manager-backup.json"'
    });
    return res.end(JSON.stringify(data, null, 2));
  }

  if (parts[1] === 'import' && method === 'POST') {
    return readJson(req).then(body => {
      if (!body || !Array.isArray(body.codes)) throw new Error('Arquivo inválido');
      const used = new Set();
      data.codes = body.codes.map(raw => {
        const normalized = normalizeCode(raw);
        let id = str(raw.id, 16).toUpperCase();
        if (!/^[A-Z0-9]{4,16}$/.test(id) || used.has(id)) id = newId();
        used.add(id);
        return {
          id,
          ...normalized,
          createdAt: Number(raw.createdAt) || Date.now(),
          scans: Number(raw.scans) || 0,
          history: Array.isArray(raw.history) ? raw.history.slice(-MAX_HISTORY) : []
        };
      });
      saveDataNow();
      json(res, 200, { ok: true, total: data.codes.length });
    }).catch(err => json(res, 400, { error: err.message }));
  }

  if (parts[1] !== 'codes') return json(res, 404, { error: 'Rota não encontrada' });

  const id = parts[2] ? decodeURIComponent(parts[2]) : null;

  if (!id && method === 'GET') {
    const list = data.codes
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(c => publicCode(c, baseUrl));
    return json(res, 200, { codes: list, baseUrl });
  }

  if (!id && method === 'POST') {
    return readJson(req).then(body => {
      const code = {
        id: newId(),
        ...normalizeCode(body),
        createdAt: Date.now(),
        scans: 0,
        history: []
      };
      data.codes.push(code);
      saveDataNow();
      json(res, 201, { code: publicCode(code, baseUrl) });
    }).catch(err => json(res, 400, { error: err.message }));
  }

  const index = id ? findIndex(id) : -1;
  if (index === -1) return json(res, 404, { error: 'QR Code não encontrado' });

  if (method === 'GET') {
    return json(res, 200, { code: publicCode(data.codes[index], baseUrl) });
  }

  if (method === 'PATCH' || method === 'PUT') {
    return readJson(req).then(body => {
      const current = data.codes[index];
      const updates = normalizeCode({ ...current, ...body });
      data.codes[index] = { ...current, ...updates };
      saveDataNow();
      json(res, 200, { code: publicCode(data.codes[index], baseUrl) });
    }).catch(err => json(res, 400, { error: err.message }));
  }

  if (method === 'DELETE') {
    const removed = data.codes.splice(index, 1)[0];
    saveDataNow();
    return json(res, 200, { ok: true, removed: removed.id });
  }

  return json(res, 405, { error: 'Método não permitido' });
}

function handleRedirect(res, url, req, baseUrl) {
  const id = decodeURIComponent(url.pathname.slice(3).split('/')[0] || '');
  const index = findIndex(id);
  if (index === -1) {
    return text(res, 404, htmlPage('QR Code não encontrado', 'Este endereço não corresponde a nenhum QR Code criado aqui.'), 'text/html; charset=utf-8');
  }
  const code = data.codes[index];
  if (!code.active) {
    return text(res, 200, htmlPage('QR Code desativado', 'O destino deste QR Code foi desativado pelo administrador.'), 'text/html; charset=utf-8');
  }
  if (!code.target) {
    return text(res, 200, htmlPage('QR Code aguardando destino', 'Este QR Code está pronto para uso. Defina o destino no painel para ativá-lo.'), 'text/html; charset=utf-8');
  }
  recordScan(code, req);
  res.writeHead(302, { Location: code.target, 'Cache-Control': 'no-store' });
  res.end();
}

// --------------------------------------------------------------- servidor -

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const baseUrl = getBaseUrl(req);

  try {
    if (url.pathname.startsWith('/api/')) {
      return handleApi(req, res, url, baseUrl);
    }
    if (url.pathname.startsWith('/r/')) {
      return handleRedirect(res, url, req, baseUrl);
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res, url.pathname);
    }
    return text(res, 405, 'Método não permitido');
  } catch (err) {
    console.error('[erro]', err);
    if (!res.headersSent) json(res, 500, { error: 'Erro interno do servidor' });
  }
});

server.listen(PORT, () => {
  console.log(`\n  QR Manager rodando em http://localhost:${PORT}`);
  console.log(`  Dados salvos em: ${DATA_FILE}`);
  if (process.env.PUBLIC_BASE_URL) {
    console.log(`  URL pública configurada: ${process.env.PUBLIC_BASE_URL}`);
  }
  console.log('  Pressione Ctrl+C para encerrar.\n');
});
