/**
 * QR Manager - servidor para uso local.
 * No Vercel, as mesmas rotas são atendidas por api/[...path].js.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const store = require('./lib/store');
const { handleApi, handleRedirect, getBaseUrl, json, text } = require('./lib/api');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function fail(res, err) {
  console.error('[erro]', err);
  if (!res.headersSent) json(res, 500, { error: 'Erro interno do servidor' });
}

function serveStatic(req, res, pathname) {
  const relative = decodeURIComponent(pathname === '/' ? '/index.html' : pathname)
    .replace(/^[/\\]+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return text(res, 403, 'Acesso negado');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return text(res, 404, 'Arquivo não encontrado');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const baseUrl = getBaseUrl(req);

  try {
    if (url.pathname.startsWith('/api/')) {
      return handleApi(req, res, url, baseUrl).catch(err => fail(res, err));
    }
    if (url.pathname.startsWith('/r/')) {
      return handleRedirect(req, res, url, baseUrl).catch(err => fail(res, err));
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res, url.pathname);
    }
    return text(res, 405, 'Método não permitido');
  } catch (err) {
    return fail(res, err);
  }
});

function shutdown() {
  store.flushLocal();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => {
  console.log(`\n  QR Manager rodando em http://localhost:${PORT}`);
  console.log(`  Modo de dados: ${store.backend === 'supabase' ? 'Supabase Postgres' : 'arquivo local data/codes.json'}`);
  const configured = process.env.QR_BASE_URL || process.env.PUBLIC_BASE_URL;
  if (configured) console.log(`  URL pública configurada: ${configured}`);
  console.log('  Pressione Ctrl+C para encerrar.\n');
});
