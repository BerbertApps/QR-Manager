/**
 * Função serverless única para todas as rotas /api/* e /r/:id.
 */
'use strict';

const { handleApi, handleRedirect, getBaseUrl, json } = require('../lib/api');

module.exports = async function handler(req, res) {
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
};
