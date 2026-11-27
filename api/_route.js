'use strict';

/** Wrapper compartilhado pelas funções serverless do Vercel. */
module.exports = function route(req, res) {
  return require('../lib/api').handler(req, res);
};
