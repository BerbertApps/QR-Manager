/* QR Manager - interface */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const TYPES = {
  link: { label: 'Link', icon: '🔗', dynamic: true },
  whatsapp: { label: 'WhatsApp', icon: '💬', dynamic: true },
  instagram: { label: 'Instagram', icon: '📷', dynamic: true },
  google: { label: 'Google Review', icon: '⭐', dynamic: true },
  wifi: { label: 'Wi-Fi', icon: '📶', dynamic: false },
  pix: { label: 'Pix', icon: '💳', dynamic: false },
  text: { label: 'Texto', icon: '📝', dynamic: false },
  blank: { label: 'QR virgem', icon: '⚪', dynamic: true }
};

const state = { baseUrl: '', codes: [], editId: null, createdId: null, period: '7' };
const imageCache = new Map();
const thumbCache = new Map();

// ------------------------------------------------------------ utilitários -

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function digits(value) { return String(value || '').replace(/\D/g, ''); }

function escapeWifi(value) {
  return String(value || '').replace(/([\\;,:"])/g, '\\$1');
}

// -------------------------------------------------------------- PIX (EMV) --

function pixText(value, max) {
  return String(value || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]/g, '')
    .slice(0, max);
}

function pixField(id, value) {
  const text = String(value == null ? '' : value);
  return `${id}${String(text.length).padStart(2, '0')}${text}`;
}

function pixCrc16(text) {
  let crc = 0xFFFF;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixPayload({ key, name, city, amount, txid }) {
  const account = pixField('00', 'br.gov.bcb.pix') + pixField('01', String(key).trim());
  let payload = pixField('00', '01') +
    pixField('01', '11') +
    pixField('26', account) +
    pixField('52', '0000') +
    pixField('53', '986');
  if (amount) payload += pixField('54', amount);
  payload += pixField('58', 'BR') +
    pixField('59', pixText(name, 25)) +
    pixField('60', pixText(city, 15));
  const id = String(txid || '').trim();
  if (id) payload += pixField('62', pixField('05', id.slice(0, 25)));
  payload += '6304';
  return payload + pixCrc16(payload);
}

function pixReadFields(raw) {
  const fields = {};
  let i = 0;
  while (i + 4 <= raw.length) {
    const id = raw.slice(i, i + 2);
    const length = Number(raw.slice(i + 2, i + 4));
    if (!Number.isFinite(length) || i + 4 + length > raw.length) break;
    fields[id] = raw.slice(i + 4, i + 4 + length);
    i += 4 + length;
  }
  return fields;
}

function pixLabel(content) {
  const fields = pixReadFields(String(content || ''));
  const parts = [];
  if (fields['59']) parts.push(fields['59'].trim());
  if (fields['54']) parts.push(`R$ ${Number(fields['54']).toFixed(2).replace('.', ',')}`);
  return parts.length ? `Pix · ${parts.join(' · ')}` : 'Pix';
}

function toast(message, error = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 3200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copiado para a área de transferência!');
  } catch (err) {
    const input = document.createElement('textarea');
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
    toast('Copiado para a área de transferência!');
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json', ...(options.headers || {}) } : options.headers
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Erro HTTP ${response.status}`);
  return body;
}

function loadImage(src) {
  if (imageCache.has(src)) return imageCache.get(src);
  const promise = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
  imageCache.set(src, promise);
  return promise;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------- QR drawing ---

async function drawQr(canvas, text, style = {}) {
  const ec = ['L', 'M', 'Q', 'H'].includes(style.ec) ? style.ec : 'H';
  const size = Number(style.size) || 512;
  const margin = Math.min(10, Math.max(0, Number(style.margin) || 0));
  const qr = qrcode(0, ec);
  qr.addData(String(text || ' '));
  qr.make();

  const count = qr.getModuleCount();
  const modules = count + margin * 2;
  const cell = Math.max(1, Math.floor(size / modules));
  const pixels = cell * modules;
  canvas.width = pixels;
  canvas.height = pixels;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = style.bg || '#ffffff';
  ctx.fillRect(0, 0, pixels, pixels);
  ctx.fillStyle = style.fg || '#0f172a';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect((col + margin) * cell, (row + margin) * cell, cell, cell);
      }
    }
  }

  if (style.logo) {
    try {
      const img = await loadImage(style.logo);
      const box = Math.floor(pixels * 0.22);
      const pad = Math.round(box * 0.1);
      const x = Math.round((pixels - box) / 2);
      ctx.fillStyle = style.bg || '#ffffff';
      roundRect(ctx, x - pad, x - pad, box + pad * 2, box + pad * 2, pad);
      ctx.fill();
      ctx.drawImage(img, x, x, box, box);
    } catch (err) {
      /* logo inválida: mantém o QR sem ela */
    }
  }
  return canvas;
}

function makeQrDataUrl(text, style) {
  const key = `${text}|${style.fg}|${style.bg}|${style.margin}|${style.ec}|${style.logo || ''}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  const canvas = document.createElement('canvas');
  const promise = drawQr(canvas, text, { ...style, size: 200 }).then(c => c.toDataURL('image/png'));
  thumbCache.set(key, promise);
  if (thumbCache.size > 120) thumbCache.delete(thumbCache.keys().next().value);
  return promise;
}

// ------------------------------------------------------------- molduras --

function limitNumber(value, max, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(0, number)) : fallback;
}

function fitText(ctx, text, maxWidth) {
  const original = String(text || '');
  if (!original) return '';
  if (ctx.measureText(original).width <= maxWidth) return original;
  let value = original;
  while (value.length > 1 && ctx.measureText(value + '…').width > maxWidth) value = value.slice(0, -1);
  return value + '…';
}

async function drawFramed(canvas, text, style = {}, meta = {}) {
  const frame = style.frame || {};
  const template = frame.template || 'none';
  if (template === 'none') return drawQr(canvas, text, style);

  const qrSize = Math.max(128, Number(style.size) || 512);
  const scale = qrSize / 512;
  const border = limitNumber(frame.border, 20) * scale;
  const padding = limitNumber(frame.padding, 48) * scale;
  const radius = limitNumber(frame.radius, 48) * scale;
  const accent = frame.color || '#4f46e5';
  const title = frame.showTitle !== false ? String(frame.title || meta.name || '') : '';
  const subtitle = frame.showSubtitle !== false ? String(frame.subtitle || meta.id || '') : '';
  const head = title ? 56 * scale : 12 * scale;
  const foot = subtitle ? 42 * scale : 12 * scale;
  const inner = qrSize + padding * 2;
  const width = Math.ceil(inner + border * 2);
  const height = Math.ceil(inner + head + foot + border * 2);

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = frame.bg || '#ffffff';
  roundRect(ctx, 0, 0, width, height, radius);
  ctx.fill();

  if (template === 'tag' && title) {
    ctx.save();
    roundRect(ctx, 0, 0, width, height, radius);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, width, head);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (title) {
    if (template === 'badge') {
      ctx.font = `700 ${Math.round(21 * scale)}px system-ui, sans-serif`;
      const textWidth = ctx.measureText(fitText(ctx, title, width - border * 2 - 32 * scale)).width;
      const pillWidth = Math.min(width - border * 2, textWidth + 30 * scale);
      const pillHeight = 34 * scale;
      const x = (width - pillWidth) / 2;
      const y = border + (head - pillHeight) / 2;
      ctx.fillStyle = accent;
      roundRect(ctx, x, y, pillWidth, pillHeight, pillHeight / 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(21 * scale)}px system-ui, sans-serif`;
      ctx.fillText(fitText(ctx, title, pillWidth - 20 * scale), width / 2, y + pillHeight / 2);
    } else {
      ctx.fillStyle = template === 'tag' ? '#ffffff' : accent;
      ctx.font = `700 ${Math.round(24 * scale)}px system-ui, sans-serif`;
      const y = template === 'tag' ? head / 2 : border + head / 2;
      ctx.fillText(fitText(ctx, title, width - border * 2 - 16 * scale), width / 2, y);
    }
  }

  const qrCanvas = document.createElement('canvas');
  await drawQr(qrCanvas, text, { ...style, size: qrSize });
  const x = Math.round(border + padding + (qrSize - qrCanvas.width) / 2);
  const y = Math.round(border + head + padding + (qrSize - qrCanvas.height) / 2);
  ctx.drawImage(qrCanvas, x, y);

  if (subtitle) {
    ctx.fillStyle = template === 'tag' ? '#64748b' : accent;
    ctx.font = `600 ${Math.round(16 * scale)}px system-ui, sans-serif`;
    const baseline = height - border - foot / 2;
    ctx.fillText(fitText(ctx, subtitle, width - border * 2 - 16 * scale), width / 2, baseline);
  }

  if (border > 0) {
    ctx.strokeStyle = accent;
    ctx.lineWidth = border;
    roundRect(ctx, border / 2, border / 2, width - border, height - border, Math.max(0, radius - border / 2));
    ctx.stroke();
  }

  return canvas;
}

function makeFramedDataUrl(text, style, meta) {
  const frame = style && style.frame;
  if (!frame || frame.template === 'none') return makeQrDataUrl(text, style);
  const key = `frame|${text}|${JSON.stringify(style)}|${meta && meta.name}|${meta && meta.id}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  const canvas = document.createElement('canvas');
  const promise = drawFramed(canvas, text, { ...style, size: 200 }, meta).then(c => c.toDataURL('image/png'));
  thumbCache.set(key, promise);
  if (thumbCache.size > 120) thumbCache.delete(thumbCache.keys().next().value);
  return promise;
}

// --------------------------------------------------------------- forms ---

function formMarkup(prefix) {
  const id = name => `${prefix}-${name}`;
  const typeChips = Object.entries(TYPES).map(([key, info]) => `
    <button type="button" class="type-chip" data-type="${key}">
      <span class="chip-icon">${info.icon}</span><span>${info.label}</span>
    </button>`).join('');

  return `
    <div class="field">
      <label for="${id('name')}">Nome do QR Code <span style="color:#94a3b8;font-weight:400">(opcional)</span></label>
      <input type="text" name="name" id="${id('name')}" maxlength="80" placeholder="Ex.: Cardápio da loja">
    </div>

    <div class="field">
      <span class="field-title">Tipo de QR Code</span>
      <div class="type-grid">${typeChips}</div>
      <input type="hidden" name="type" value="link">
    </div>

    <div class="type-group" data-group="link">
      <div class="field">
        <label for="${id('link')}">URL de destino</label>
        <input type="url" name="linkUrl" id="${id('link')}" placeholder="https://seusite.com.br/pagina">
        <div class="hint">Você poderá trocar esse link depois sem trocar o QR Code impresso.</div>
      </div>
    </div>

    <div class="type-group" data-group="whatsapp" hidden>
      <div class="row-3">
        <div class="field">
          <label for="${id('waCountry')}">País</label>
          <input type="tel" name="waCountry" id="${id('waCountry')}" value="55" inputmode="numeric" maxlength="3">
          <div class="hint">Brasil = 55</div>
        </div>
        <div class="field">
          <label for="${id('waDdd')}">DDD</label>
          <input type="tel" name="waDdd" id="${id('waDdd')}" value="21" inputmode="numeric" maxlength="3">
          <div class="hint">Rio de Janeiro = 21</div>
        </div>
        <div class="field">
          <label for="${id('wa')}">Telefone</label>
          <input type="tel" name="waPhone" id="${id('wa')}" placeholder="999999999" inputmode="numeric">
          <div class="hint">Somente o número, sem país nem DDD</div>
        </div>
      </div>
      <div class="field">
        <label for="${id('waMessage')}">Mensagem (opcional)</label>
        <input type="text" name="waMessage" id="${id('waMessage')}" placeholder="Olá! Preciso de ajuda.">
      </div>
    </div>

    <div class="type-group" data-group="instagram" hidden>
      <div class="field">
        <label for="${id('insta')}">Perfil do Instagram</label>
        <input type="text" name="instaUser" id="${id('insta')}" placeholder="@seuperfil">
      </div>
    </div>

    <div class="type-group" data-group="google" hidden>
      <div class="row-2">
        <div class="field">
          <label for="${id('gname')}">Nome do local</label>
          <input type="text" name="googleName" id="${id('gname')}" placeholder="Minha Loja">
        </div>
        <div class="field">
          <label for="${id('gplace')}">Place ID (opcional)</label>
          <input type="text" name="googlePlace" id="${id('gplace')}" placeholder="ChIJ...">
        </div>
      </div>
      <div class="hint">Com o Place ID, o QR abre direto na página de avaliação do Google. Sem ele, abre uma busca no Google.</div>
    </div>

    <div class="type-group" data-group="wifi" hidden>
      <div class="row-2">
        <div class="field">
          <label for="${id('ssid')}">Nome da rede (SSID)</label>
          <input type="text" name="wifiSsid" id="${id('ssid')}" placeholder="MinhaRede">
        </div>
        <div class="field">
          <label for="${id('pass')}">Senha</label>
          <input type="text" name="wifiPass" id="${id('pass')}" placeholder="senha123">
        </div>
      </div>
      <div class="row-2">
        <div class="field">
          <label for="${id('enc')}">Segurança</label>
          <select name="wifiEnc" id="${id('enc')}">
            <option value="WPA">WPA / WPA2</option>
            <option value="WEP">WEP</option>
            <option value="nopass">Sem senha</option>
          </select>
        </div>
        <div class="field">
          <label class="inline-check" for="${id('hidden')}" style="margin-top:38px">
            <input type="checkbox" name="wifiHidden" id="${id('hidden')}"> Rede oculta
          </label>
        </div>
      </div>
      <div class="info-box">QR Codes de Wi-Fi e texto são <strong>estáticos</strong>: o conteúdo fica gravado no desenho, pois o celular lê diretamente o QR.</div>
    </div>

    <div class="type-group" data-group="pix" hidden>
      <div class="field">
        <label for="${id('pixKey')}">Chave Pix</label>
        <input type="text" name="pixKey" id="${id('pixKey')}" placeholder="CPF, CNPJ, e-mail, telefone ou chave aleatória">
      </div>
      <div class="row-2">
        <div class="field">
          <label for="${id('pixName')}">Nome do recebedor</label>
          <input type="text" name="pixName" id="${id('pixName')}" placeholder="NOME DO RECEBEDOR" maxlength="25">
        </div>
        <div class="field">
          <label for="${id('pixCity')}">Cidade</label>
          <input type="text" name="pixCity" id="${id('pixCity')}" value="RIO DE JANEIRO" maxlength="15">
        </div>
      </div>
      <div class="row-2">
        <div class="field">
          <label for="${id('pixAmount')}">Valor (opcional)</label>
          <input type="text" name="pixAmount" id="${id('pixAmount')}" placeholder="Ex.: 49,90" inputmode="decimal">
        </div>
        <div class="field">
          <label for="${id('pixTxid')}">Identificador / TXID (opcional)</label>
          <input type="text" name="pixTxid" id="${id('pixTxid')}" placeholder="Ex.: pedido123" maxlength="25">
        </div>
      </div>
      <div class="info-box">Este QR é <strong>estático</strong>: o código Pix fica gravado no desenho. Deixe o valor em branco para cobranças em qualquer valor.</div>
    </div>

    <div class="type-group" data-group="text" hidden>
      <div class="field">
        <label for="${id('text')}">Texto</label>
        <textarea name="textContent" id="${id('text')}" placeholder="Digite o texto que aparecerá ao escanear"></textarea>
      </div>
      <div class="info-box">Este é um QR Code <strong>estático</strong>: o texto fica gravado no desenho.</div>
    </div>

    <div class="type-group" data-group="blank" hidden>
      <div class="info-box">Crie um <strong>QR Code virgem</strong>: imprima agora e defina o destino depois no painel. Ao escanear antes da ativação, aparece uma mensagem informando que o destino ainda será definido.</div>
    </div>

    <details class="style-panel">
      <summary>Personalização visual</summary>
      <div class="style-body">
        <div class="color-row">
          <label for="${id('fg')}">Cor principal</label>
          <input type="color" name="fgPick" value="#0f172a">
          <input type="text" name="fg" id="${id('fg')}" value="#0f172a" maxlength="7">
          <label for="${id('bg')}" style="margin-left:auto">Fundo</label>
          <input type="color" name="bgPick" value="#ffffff">
          <input type="text" name="bg" id="${id('bg')}" value="#ffffff" maxlength="7">
        </div>
        <div class="row-2">
          <div class="field">
            <label for="${id('size')}">Tamanho do PNG</label>
            <select name="size" id="${id('size')}">
              <option value="256">256 × 256 px</option>
              <option value="512" selected>512 × 512 px</option>
              <option value="1024">1024 × 1024 px</option>
            </select>
          </div>
          <div class="field">
            <label for="${id('ec')}">Correção de erro</label>
            <select name="ec" id="${id('ec')}">
              <option value="L">Baixa</option><option value="M">Média</option>
              <option value="Q">Alta</option><option value="H" selected>Máxima</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="${id('margin')}">Borda (módulos): <span data-margin-value>0</span></label>
          <input type="range" name="margin" id="${id('margin')}" min="0" max="6" value="0">
          <div class="hint">Aumente a borda se for colar uma logo no centro.</div>
        </div>
        <div class="field">
          <span class="field-title">Logo no centro (opcional)</span>
          <div class="logo-row">
            <div class="logo-thumb" data-logo-thumb>▢</div>
            <label class="btn small outline">Escolher imagem<input type="file" name="logoFile" accept="image/png,image/jpeg,image/webp"></label>
            <button type="button" class="btn small ghost" data-remove-logo>Remover</button>
            <input type="hidden" name="logoData" value="">
          </div>
        </div>
      </div>
    </details>

    <details class="style-panel">
      <summary>Moldura e etiqueta</summary>
      <div class="style-body">
        <div class="field">
          <span class="field-title">Modelo da moldura</span>
          <div class="frame-grid">
            <button type="button" class="frame-chip" data-frame="none">Sem moldura</button>
            <button type="button" class="frame-chip" data-frame="card">Cartão</button>
            <button type="button" class="frame-chip" data-frame="tag">Etiqueta</button>
            <button type="button" class="frame-chip" data-frame="badge">Selo</button>
            <button type="button" class="frame-chip" data-frame="minimal">Minimal</button>
          </div>
          <input type="hidden" name="frameTemplate" value="none">
        </div>
        <div class="color-row">
          <label for="${id('frameColorPick')}">Cor da moldura</label>
          <input type="color" name="frameColorPick" value="#4f46e5">
          <input type="text" name="frameColor" id="${id('frameColor')}" value="#4f46e5" maxlength="7">
          <label for="${id('frameBgPick')}" style="margin-left:auto">Fundo</label>
          <input type="color" name="frameBgPick" value="#ffffff">
          <input type="text" name="frameBg" id="${id('frameBg')}" value="#ffffff" maxlength="7">
        </div>
        <div class="row-3">
          <div class="field">
            <label for="${id('frameBorder')}">Borda: <span data-frame-border-value>6</span> px</label>
            <input type="range" name="frameBorder" id="${id('frameBorder')}" min="0" max="20" value="6">
          </div>
          <div class="field">
            <label for="${id('frameRadius')}">Cantos: <span data-frame-radius-value>24</span> px</label>
            <input type="range" name="frameRadius" id="${id('frameRadius')}" min="0" max="48" value="24">
          </div>
          <div class="field">
            <label for="${id('framePadding')}">Espaço interno: <span data-frame-padding-value>20</span> px</label>
            <input type="range" name="framePadding" id="${id('framePadding')}" min="0" max="48" value="20">
          </div>
        </div>
        <div class="row-2">
          <div class="field">
            <label for="${id('frameTitle')}">Título da etiqueta</label>
            <input type="text" name="frameTitle" id="${id('frameTitle')}" placeholder="Usa o nome do QR Code">
          </div>
          <div class="field">
            <label for="${id('frameSubtitle')}">Rodapé da etiqueta</label>
            <input type="text" name="frameSubtitle" id="${id('frameSubtitle')}" placeholder="Usa o código do QR">
          </div>
        </div>
        <div class="row-2">
          <label class="inline-check" for="${id('frameShowTitle')}">
            <input type="checkbox" name="frameShowTitle" id="${id('frameShowTitle')}" checked> Exibir título
          </label>
          <label class="inline-check" for="${id('frameShowSubtitle')}">
            <input type="checkbox" name="frameShowSubtitle" id="${id('frameShowSubtitle')}" checked> Exibir código no rodapé
          </label>
        </div>
        <div class="hint">A moldura aparece na prévia, no PNG baixado e na folha de impressão.</div>
      </div>
    </details>

    <div class="form-actions">
      <button class="btn primary" type="submit">${prefix === 'edit' ? 'Salvar alterações' : 'Criar QR Code dinâmico'}</button>
      ${prefix === 'edit' ? '<button class="btn outline" type="button" data-close-modal>Cancelar</button>' : ''}
      <div class="form-error" data-error></div>
    </div>
  `;
}

function syncType(form) {
  const type = $('input[name="type"]', form).value;
  $$('.type-chip', form).forEach(chip => chip.classList.toggle('active', chip.dataset.type === type));
  $$('.type-group', form).forEach(group => { group.hidden = group.dataset.group !== type; });
}

function syncFrame(form) {
  const template = $('[name="frameTemplate"]', form).value;
  $$('.frame-chip', form).forEach(chip => chip.classList.toggle('active', chip.dataset.frame === template));
}

function fillForm(form, code = {}) {
  const set = (name, value) => {
    const el = $(`[name="${name}"]`, form);
    if (!el) return;
    if (el.type === 'checkbox') el.checked = Boolean(value);
    else el.value = value == null ? '' : value;
  };
  const type = code.type || 'link';
  set('type', type);
  set('name', code.name || '');
  set('linkUrl', type === 'link' ? (code.target || '') : '');
  set('waCountry', '55');
  set('waDdd', '21');
  set('waPhone', '');
  set('waMessage', '');
  set('instaUser', '');
  set('googleName', '');
  set('googlePlace', '');
  set('wifiSsid', '');
  set('wifiPass', '');
  set('wifiEnc', 'WPA');
  set('wifiHidden', false);
  set('pixKey', '');
  set('pixName', '');
  set('pixCity', 'RIO DE JANEIRO');
  set('pixAmount', '');
  set('pixTxid', '');
  set('textContent', type === 'text' ? (code.content || '') : '');

  if (type === 'whatsapp') {
    const match = /^https:\/\/wa\.me\/(\d+)(?:\?text=(.*))?$/.exec(code.target || '');
    if (match) {
      let number = match[1];
      // QRs antigos podem ter sido salvos sem o código do país.
      if (number.length >= 12 && number.startsWith('55')) number = number.slice(2);
      set('waCountry', '55');
      set('waDdd', number.slice(0, 2));
      set('waPhone', number.slice(2));
      set('waMessage', match[2] ? decodeURIComponent(match[2].replace(/\+/g, ' ')) : '');
    }
  }
  if (type === 'instagram') {
    const match = /instagram\.com\/([^/?#]+)/.exec(code.target || '');
    if (match) set('instaUser', decodeURIComponent(match[1]));
  }
  if (type === 'google') {
    const place = /[?&]placeid=([^&]+)/.exec(code.target || '');
    if (place) {
      set('googlePlace', decodeURIComponent(place[1]));
      set('googleName', code.name || '');
    } else {
      const q = /[?&]q=([^&]+)/.exec(code.target || '');
      if (q) set('googleName', decodeURIComponent(q[1]).replace(/^avaliar\s+/i, '').replace(/\s+no Google.*$/i, ''));
    }
  }
  if (type === 'wifi') {
    const raw = code.content || '';
    const field = letter => {
      const m = new RegExp(`(?:^|;)${letter}:((?:\\\\.|[^;])*)`).exec(raw);
      return m ? m[1].replace(/\\([\\;,:"])/g, '$1') : '';
    };
    set('wifiSsid', field('S'));
    set('wifiPass', field('P'));
    set('wifiEnc', field('T') || 'WPA');
    set('wifiHidden', field('H') === 'true');
  }

  if (type === 'pix') {
    const fields = pixReadFields(code.content || '');
    const account = fields['26'] ? pixReadFields(fields['26']) : {};
    const extra = fields['62'] ? pixReadFields(fields['62']) : {};
    set('pixKey', account['01'] || '');
    set('pixName', fields['59'] || '');
    set('pixCity', fields['60'] || '');
    set('pixAmount', fields['54'] || '');
    set('pixTxid', extra['05'] || '');
  }

  set('frameTemplate', 'none');
  set('frameColor', '#4f46e5');
  set('frameColorPick', '#4f46e5');
  set('frameBg', '#ffffff');
  set('frameBgPick', '#ffffff');
  set('frameBorder', 6);
  set('frameRadius', 24);
  set('framePadding', 20);
  set('frameTitle', '');
  set('frameSubtitle', '');
  set('frameShowTitle', true);
  set('frameShowSubtitle', true);

  const style = code.style || {};
  set('fg', style.fg || '#0f172a');
  set('fgPick', style.fg || '#0f172a');
  set('bg', style.bg || '#ffffff');
  set('bgPick', style.bg || '#ffffff');
  set('size', style.size || 512);
  set('ec', style.ec || 'H');
  set('margin', style.margin == null ? 0 : style.margin);
  set('logoData', style.logo || '');
  const frame = style.frame || {};
  set('frameTemplate', frame.template || 'none');
  set('frameColor', frame.color || '#4f46e5');
  set('frameColorPick', /^#[0-9a-f]{6}$/i.test(frame.color || '') ? frame.color : '#4f46e5');
  set('frameBg', frame.bg || '#ffffff');
  set('frameBgPick', /^#[0-9a-f]{6}$/i.test(frame.bg || '') ? frame.bg : '#ffffff');
  set('frameBorder', frame.border == null ? 6 : frame.border);
  set('frameRadius', frame.radius == null ? 24 : frame.radius);
  set('framePadding', frame.padding == null ? 20 : frame.padding);
  set('frameTitle', frame.title || '');
  set('frameSubtitle', frame.subtitle || '');
  set('frameShowTitle', frame.showTitle !== false);
  set('frameShowSubtitle', frame.showSubtitle !== false);
  $('[data-frame-border-value]', form).textContent = $('[name="frameBorder"]', form).value;
  $('[data-frame-radius-value]', form).textContent = $('[name="frameRadius"]', form).value;
  $('[data-frame-padding-value]', form).textContent = $('[name="framePadding"]', form).value;
  updateLogoThumb(form);
  syncType(form);
  syncFrame(form);
}

function updateLogoThumb(form) {
  const thumb = $('[data-logo-thumb]', form);
  const data = $('[name="logoData"]', form).value;
  if (!thumb) return;
  thumb.innerHTML = data ? `<img src="${escapeHtml(data)}" alt="Logo">` : '▢';
}

function mountForm(form, initial = {}, onChange = null) {
  form.innerHTML = formMarkup(form.id === 'editForm' ? 'edit' : 'create');
  fillForm(form, initial);
  $('[data-margin-value]', form).textContent = $('[name="margin"]', form).value;
  syncFrame(form);

  form.addEventListener('click', event => {
    const chip = event.target.closest('.type-chip');
    if (chip) {
      $('input[name="type"]', form).value = chip.dataset.type;
      syncType(form);
      onChange?.();
    }
    if (event.target.closest('[data-remove-logo]')) {
      $('[name="logoData"]', form).value = '';
      $('[name="logoFile"]', form).value = '';
      updateLogoThumb(form);
      onChange?.();
    }
    const frameChip = event.target.closest('.frame-chip');
    if (frameChip) {
      $('[name="frameTemplate"]', form).value = frameChip.dataset.frame;
      syncFrame(form);
      onChange?.();
    }
  });

  form.addEventListener('input', event => {
    const name = event.target.name;
    if (name === 'fgPick') $('[name="fg"]', form).value = event.target.value;
    if (name === 'fg') $('[name="fgPick"]', form).value = /^#[0-9a-f]{6}$/i.test(event.target.value) ? event.target.value : '#000000';
    if (name === 'bgPick') $('[name="bg"]', form).value = event.target.value;
    if (name === 'bg') $('[name="bgPick"]', form).value = /^#[0-9a-f]{6}$/i.test(event.target.value) ? event.target.value : '#ffffff';
    if (name === 'margin') $('[data-margin-value]', form).textContent = event.target.value;
    if (name === 'frameColorPick') $('[name="frameColor"]', form).value = event.target.value;
    if (name === 'frameColor') $('[name="frameColorPick"]', form).value = /^#[0-9a-f]{6}$/i.test(event.target.value) ? event.target.value : '#4f46e5';
    if (name === 'frameBgPick') $('[name="frameBg"]', form).value = event.target.value;
    if (name === 'frameBg') $('[name="frameBgPick"]', form).value = /^#[0-9a-f]{6}$/i.test(event.target.value) ? event.target.value : '#ffffff';
    if (name === 'frameBorder') $('[data-frame-border-value]', form).textContent = event.target.value;
    if (name === 'frameRadius') $('[data-frame-radius-value]', form).textContent = event.target.value;
    if (name === 'framePadding') $('[data-frame-padding-value]', form).textContent = event.target.value;
    onChange?.();
  });
  form.addEventListener('change', event => { onChange?.(); });

  form.addEventListener('change', event => {
    if (event.target.name !== 'logoFile') return;
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 250000) { toast('A logo deve ter até 250 KB.', true); event.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      $('[name="logoData"]', form).value = reader.result;
      updateLogoThumb(form);
      onChange?.();
    };
    reader.readAsDataURL(file);
  });

  onChange?.();
}

function readForm(form) {
  const val = name => $(`[name="${name}"]`, form)?.value ?? '';
  const checked = name => !!$(`[name="${name}"]`, form)?.checked;
  const type = val('type');
  const name = val('name').trim();
  let target = '';
  let content = '';
  let error = '';

  if (type === 'link') {
    target = val('linkUrl').trim();
    if (target && !/^https?:\/\//i.test(target)) target = 'https://' + target;
    try {
      const parsed = new URL(target);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
      target = parsed.toString();
    } catch (err) {
      error = 'Informe uma URL válida (ex.: https://seusite.com.br).';
    }
  } else if (type === 'whatsapp') {
    const country = digits(val('waCountry')) || '55';
    const area = digits(val('waDdd'));
    const phone = digits(val('waPhone'));
    const full = country + area + phone;
    if (country.length < 1 || country.length > 3) {
      error = 'Informe o código do país (ex.: 55 para Brasil).';
    } else if (area.length < 2 || area.length > 3) {
      error = 'Informe o DDD (ex.: 21 para Rio de Janeiro).';
    } else if (phone.length < 8 || phone.length > 9) {
      error = 'Informe o telefone com 8 ou 9 dígitos, sem país nem DDD.';
    } else if (full.length < 10 || full.length > 15) {
      error = 'Número internacional inválido.';
    } else {
      const message = val('waMessage').trim();
      target = `https://wa.me/${full}` + (message ? `?text=${encodeURIComponent(message)}` : '');
    }
  } else if (type === 'instagram') {
    const user = val('instaUser').trim().replace(/^@+/, '');
    if (!user) error = 'Informe o perfil do Instagram.';
    else target = `https://www.instagram.com/${encodeURIComponent(user)}/`;
  } else if (type === 'google') {
    const place = val('googlePlace').trim();
    const placeName = val('googleName').trim() || name;
    if (place) target = `https://search.google.com/local/writereview?placeid=${encodeURIComponent(place)}`;
    else if (placeName) target = `https://www.google.com/search?q=${encodeURIComponent(`avaliar ${placeName} no Google`)}`;
    else error = 'Informe o nome do local ou o Place ID.';
  } else if (type === 'wifi') {
    const ssid = val('wifiSsid').trim();
    if (!ssid) error = 'Informe o nome da rede Wi-Fi.';
    else {
      const enc = val('wifiEnc');
      const pass = enc === 'nopass' ? '' : val('wifiPass');
      content = `WIFI:T:${enc};S:${escapeWifi(ssid)};P:${escapeWifi(pass)};H:${checked('wifiHidden') ? 'true' : 'false'};;`;
    }
  } else if (type === 'pix') {
    const key = val('pixKey').trim();
    const receiver = pixText(val('pixName') || name, 25);
    const city = val('pixCity').trim();
    const rawAmount = val('pixAmount').trim().replace(/\s/g, '');
    let amount = '';
    if (rawAmount) {
      const value = Number(rawAmount.replace(',', '.'));
      if (!Number.isFinite(value) || value <= 0) error = 'Informe um valor válido para o Pix.';
      else amount = value.toFixed(2);
    }
    if (!error && !key) error = 'Informe a chave Pix.';
    if (!error && !receiver) error = 'Informe o nome do recebedor.';
    if (!error && !city) error = 'Informe a cidade do recebedor.';
    if (!error) content = buildPixPayload({ key, name: receiver, city, amount, txid: val('pixTxid').trim() });
  } else if (type === 'text') {
    content = val('textContent').trim();
    if (!content) error = 'Digite o texto do QR Code.';
  }

  const color = (field, fallback) => /^#[0-9a-f]{6}$/i.test(val(field)) ? val(field) : fallback;
  const style = {
    fg: color('fg', '#0f172a'),
    bg: color('bg', '#ffffff'),
    size: [256, 512, 1024].includes(Number(val('size'))) ? Number(val('size')) : 512,
    margin: Math.min(6, Math.max(0, Number(val('margin')) || 0)),
    ec: ['L', 'M', 'Q', 'H'].includes(val('ec')) ? val('ec') : 'H',
    logo: val('logoData'),
    frame: {
      template: ['none', 'card', 'tag', 'badge', 'minimal'].includes(val('frameTemplate')) ? val('frameTemplate') : 'none',
      color: color('frameColor', '#4f46e5'),
      bg: color('frameBg', '#ffffff'),
      border: Math.min(20, Math.max(0, Number(val('frameBorder')) || 0)),
      radius: Math.min(48, Math.max(0, Number(val('frameRadius')) || 0)),
      padding: Math.min(48, Math.max(0, Number(val('framePadding')) || 0)),
      title: val('frameTitle').trim(),
      subtitle: val('frameSubtitle').trim(),
      showTitle: checked('frameShowTitle'),
      showSubtitle: checked('frameShowSubtitle')
    }
  };

  return {
    ok: !error,
    error,
    payload: { name: name || `QR Code ${type}`, type, target, content, style }
  };
}

// -------------------------------------------------------------- preview --

async function updatePreview() {
  const { payload } = readForm($('#createForm'));
  const dynamic = TYPES[payload.type].dynamic;
  const badge = $('#previewBadge');
  badge.textContent = dynamic ? 'Dinâmico' : 'Estático';
  badge.classList.toggle('static', !dynamic);

  const qrText = dynamic
    ? `${state.baseUrl || location.origin}/r/${state.createdId || 'SEUCODIGO'}`
    : (payload.content || 'Digite o conteúdo');

  $('#previewUrl').textContent = dynamic
    ? (payload.target || 'Destino ainda não definido — você poderá definir depois')
    : (payload.type === 'pix' && payload.content ? pixLabel(payload.content) : (payload.content || '—'));
  $('#previewCaption').textContent = dynamic
    ? 'QR dinâmico: o destino pode ser alterado no painel.'
    : 'QR estático: o conteúdo fica gravado no desenho.';

  await drawFramed($('#previewCanvas'), qrText, payload.style, {
    name: payload.name, id: state.createdId || 'SEUCODIGO'
  });
}

$('#downloadPreview')?.addEventListener('click', () => {
  const link = document.createElement('a');
  link.download = 'qrcode-previa.png';
  link.href = $('#previewCanvas').toDataURL('image/png');
  link.click();
});

// --------------------------------------------------------------- carrega --

async function loadStats() {
  const stats = await api('/api/stats?period=' + encodeURIComponent(state.period));
  renderStats(stats);
}

async function loadAll() {
  try {
    const [config, list] = await Promise.all([
      api('/api/config'), api('/api/codes'), loadStats()
    ]);
    state.baseUrl = config.baseUrl;
    state.codes = list.codes;
    $('#serverPillText').textContent = config.baseUrl.replace(/^https?:\/\//, '');
    renderTable(list.codes);
    renderHero();
    updatePreview();
  } catch (err) {
    toast('Não foi possível carregar os dados: ' + err.message, true);
  }
}

$$('#periodTabs button').forEach(button => button.addEventListener('click', async () => {
  if (state.period === button.dataset.period) return;
  state.period = button.dataset.period;
  $$('#periodTabs button').forEach(item => item.classList.toggle('active', item === button));
  try {
    await loadStats();
  } catch (err) {
    toast('Não foi possível carregar as estatísticas: ' + err.message, true);
  }
}));

async function renderHero() {
  const canvas = document.createElement('canvas');
  await drawQr(canvas, state.baseUrl || location.origin, { fg: '#312e81', bg: '#ffffff', ec: 'M', margin: 0, size: 400 });
  $('#heroQr').src = canvas.toDataURL('image/png');
}

function formatBucket(day, granularity) {
  if (!day) return '—';
  const date = new Date(granularity === 'month' ? `${day}-01T12:00:00` : `${day}T12:00:00`);
  return date.toLocaleDateString('pt-BR', granularity === 'month'
    ? { month: 'short', year: '2-digit' }
    : { day: '2-digit', month: '2-digit' });
}

function miniBars(items, labelFor, max) {
  return items.map(item => {
    const height = Math.max(3, Math.round(item.scans / max * 56));
    return `<div class="mini-col">
      <div class="mini ${item.scans ? '' : 'zero'}" style="height:${height}px" title="${item.scans} leitura(s)"></div>
      <span>${escapeHtml(labelFor(item))}</span>
    </div>`;
  }).join('');
}

function renderStats(stats) {
  $('#statCodes').textContent = stats.totalCodes;
  $('#statActive').textContent = stats.activeCodes;
  $('#statScans').textContent = stats.periodScans;
  $('#statScansFoot').textContent = `de ${stats.totalScans} leituras no total`;
  $('#statAvg').textContent = String(stats.dailyAverage).replace('.', ',');
  $('#statAvgFoot').textContent = stats.granularity === 'month' ? 'por mês no período' : 'por dia no período';
  $('#statPeak').textContent = stats.peak ? stats.peak.scans : 0;
  $('#statPeakFoot').textContent = stats.peak ? formatBucket(stats.peak.day, stats.granularity) : 'Sem leituras no período';

  const growth = $('#statGrowth');
  growth.textContent = stats.growth == null ? '—'
    : `${stats.growth > 0 ? '+' : ''}${String(stats.growth).replace('.', ',')}%`;
  growth.classList.toggle('up', stats.growth > 0);
  growth.classList.toggle('down', stats.growth < 0);
  $('#statGrowthFoot').textContent = `período anterior: ${stats.previousScans}`;
  $('#statWithScans').textContent = stats.codesWithScans;
  $('#statInactive').textContent = stats.inactiveCodes;
  $('#statPrevious').textContent = stats.previousScans;

  const series = stats.series || [];
  const max = Math.max(1, ...series.map(item => item.scans));
  const labelEvery = Math.max(1, Math.ceil(series.length / 12));
  $('#chartTitle').textContent = stats.granularity === 'month'
    ? 'Leituras por mês · todo o período'
    : `Leituras nos últimos ${stats.period} dias`;
  $('#chart').style.gridTemplateColumns = `repeat(${Math.max(1, series.length)}, minmax(22px, 1fr))`;
  $('#chart').innerHTML = series.map((item, index) => {
    const height = Math.max(2, Math.round(item.scans / max * 150));
    const label = index % labelEvery === 0 || index === series.length - 1
      ? formatBucket(item.day, stats.granularity) : '';
    return `<div class="bar-col">
      <span class="bar-value">${item.scans || ''}</span>
      <div class="bar ${item.scans ? '' : 'zero'}" style="height:${height}px"></div>
      <span class="bar-label">${escapeHtml(label)}</span>
    </div>`;
  }).join('');

  const empty = '<p class="muted-empty">Sem leituras neste período.</p>';
  const topMax = Math.max(1, ...stats.topCodes.map(item => item.scans));
  $('#topCodes').innerHTML = stats.topCodes.length ? stats.topCodes.map(item => {
    const icon = (TYPES[item.type] || {}).icon || '🔗';
    const width = Math.round(item.scans / topMax * 100);
    return `<div class="rank-row">
      <div class="rank-info"><span>${icon} ${escapeHtml(item.name)}</span><strong>${item.scans}</strong></div>
      <div class="rank-track"><div class="rank-bar" style="width:${width}%"></div></div>
    </div>`;
  }).join('') : empty;

  const sourceMax = Math.max(1, ...stats.sources.map(item => item.scans));
  $('#sources').innerHTML = stats.sources.length ? stats.sources.map(item => {
    const width = Math.round(item.scans / sourceMax * 100);
    return `<div class="rank-row">
      <div class="rank-info"><span>${escapeHtml(item.source)}</span><strong>${item.scans}</strong></div>
      <div class="rank-track"><div class="rank-bar" style="width:${width}%"></div></div>
    </div>`;
  }).join('') : empty;

  $('#byType').innerHTML = stats.byType.length ? stats.byType.map(item => {
    const label = (TYPES[item.type] || {}).label || item.type;
    const icon = (TYPES[item.type] || {}).icon || '🔗';
    return `<div class="rank-row static">
      <div class="rank-info"><span>${icon} ${escapeHtml(label)}</span><strong>${item.scans}</strong></div>
      <div class="rank-sub">${item.codes} QR Code${item.codes === 1 ? '' : 's'} cadastrado${item.codes === 1 ? '' : 's'}</div>
    </div>`;
  }).join('') : empty;

  const hourMax = Math.max(1, ...stats.hours.map(item => item.scans));
  $('#hourChart').innerHTML = miniBars(stats.hours, item => item.hour % 4 === 0 ? `${item.hour}h` : '', hourMax);
  const weekdayMax = Math.max(1, ...stats.weekdays.map(item => item.scans));
  const weekdayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  $('#weekdayChart').innerHTML = miniBars(stats.weekdays, item => weekdayNames[item.day], weekdayMax);

  $('#recentScans').innerHTML = stats.recent.length ? stats.recent.map(item => {
    const when = new Date(item.t).toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
    return `<div class="recent-row">
      <strong>${escapeHtml(item.codeName)}</strong>
      <span>${escapeHtml(when)}</span>
      <span>${escapeHtml(item.source)} · ${escapeHtml(item.device)} · ${escapeHtml(item.browser)}</span>
    </div>`;
  }).join('') : empty;
}

async function renderTable(codes) {
  const term = $('#searchInput').value.trim().toLowerCase();
  const typeFilter = $('#filterType').value;
  const filtered = codes.filter(code => {
    if (typeFilter && code.type !== typeFilter) return false;
    if (!term) return true;
    return [code.name, code.id, code.type, code.target, code.content]
      .some(value => String(value || '').toLowerCase().includes(term));
  });

  $('#emptyState').hidden = filtered.length > 0;
  $('#tableCount').textContent = `${filtered.length} QR Code${filtered.length === 1 ? '' : 's'}`;

  const rows = await Promise.all(filtered.map(async code => {
    const info = TYPES[code.type] || TYPES.link;
    const qrText = info.dynamic ? code.qrUrl : code.effectiveUrl;
    let thumb = '';
    try { thumb = await makeFramedDataUrl(qrText, code.style, code); } catch (err) { /* ignora */ }
    const destination = code.target || (code.type === 'pix' ? pixLabel(code.content) : code.content);
    const shortDest = escapeHtml(destination.length > 60 ? destination.slice(0, 60) + '…' : destination);
    const destHtml = !destination
      ? '<span class="dest-empty">Aguardando destino</span>'
      : info.dynamic
        ? `<a href="${escapeHtml(destination)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(destination)}">${shortDest}</a>`
        : `<span title="${escapeHtml(destination)}">${shortDest}</span>`;
    return `<tr data-id="${escapeHtml(code.id)}">
      <td class="check-col"><input type="checkbox" class="row-check" value="${escapeHtml(code.id)}" aria-label="Selecionar ${escapeHtml(code.name)}"></td>
      <td><div class="code-cell">
        <div class="code-thumb">${thumb ? `<img src="${thumb}" alt="QR">` : ''}</div>
        <div><div class="code-name">${escapeHtml(code.name)}</div><div class="code-short">${escapeHtml(code.id)}</div></div>
      </div></td>
      <td><span class="type-pill ${info.dynamic ? 'dynamic' : ''}">${info.icon} ${info.label}</span></td>
      <td class="dest-cell">${destHtml}</td>
      <td><strong>${Number(code.scans) || 0}</strong></td>
      <td><span class="status ${code.active ? 'on' : 'off'}">${code.active ? 'Ativo' : 'Desativado'}</span></td>
      <td class="actions-col"><div class="row-actions">
        <button type="button" data-action="edit" title="Editar" aria-label="Editar">✎</button>
        <button type="button" data-action="copy" title="Copiar link do QR" aria-label="Copiar link">⧉</button>
        <button type="button" data-action="download" title="Baixar PNG" aria-label="Baixar PNG">⇩</button>
        <button type="button" data-action="toggle" title="${code.active ? 'Desativar' : 'Ativar'}" aria-label="Alterar status">${code.active ? '◉' : '○'}</button>
        <button type="button" class="danger" data-action="delete" title="Excluir" aria-label="Excluir">✕</button>
      </div></td>
    </tr>`;
  }));
  $('#codesBody').innerHTML = rows.join('');
}

// ------------------------------------------------------------- criação ---

const createForm = $('#createForm');
mountForm(createForm, {}, updatePreview);

createForm.addEventListener('submit', async event => {
  event.preventDefault();
  const result = readForm(createForm);
  $('[data-error]', createForm).textContent = result.ok ? '' : result.error;
  if (!result.ok) return;

  const button = $('button[type="submit"]', createForm);
  button.disabled = true;
  button.textContent = 'Criando...';
  try {
    const { code } = await api('/api/codes', { method: 'POST', body: JSON.stringify(result.payload) });
    state.createdId = code.id;
    $('#createdBox').hidden = false;
    const createdText = code.qrUrl || (code.type === 'pix' ? pixLabel(code.content) : code.effectiveUrl);
    $('#createdUrl').textContent = createdText;
    $('#createdUrl').dataset.url = code.qrUrl || code.effectiveUrl;
    await updatePreview();
    await loadAll();
    toast('QR Code criado com sucesso!');
    if (window.innerWidth < 980) $('#previewCard').scrollIntoView({ behavior: 'smooth' });
  } catch (err) {
    toast(err.message, true);
  } finally {
    button.disabled = false;
    button.textContent = 'Criar QR Code dinâmico';
  }
});

$('#copyCreated')?.addEventListener('click', () => copyText($('#createdUrl').dataset.url || $('#createdUrl').textContent));
$('#printCreated')?.addEventListener('click', () => printSheet([state.createdId]));

$('#searchInput')?.addEventListener('input', () => renderTable(state.codes));
$('#filterType')?.addEventListener('change', () => renderTable(state.codes));

// ----------------------------------------------------------- gerenciar ---

const editForm = $('#editForm');
mountForm(editForm, {});

function openEdit(id) {
  const code = state.codes.find(c => c.id === id);
  if (!code) return;
  state.editId = id;
  fillForm(editForm, code);
  editForm.dataset.mode = 'edit';
  $('[data-error]', editForm).textContent = '';
  $('#editModal').hidden = false;
}

function closeEdit() { $('#editModal').hidden = true; state.editId = null; }

editForm.addEventListener('submit', async event => {
  event.preventDefault();
  const result = readForm(editForm);
  $('[data-error]', editForm).textContent = result.ok ? '' : result.error;
  if (!result.ok) return;
  try {
    await api(`/api/codes/${encodeURIComponent(state.editId)}`, {
      method: 'PATCH', body: JSON.stringify(result.payload)
    });
    closeEdit();
    await loadAll();
    toast('QR Code atualizado!');
  } catch (err) {
    toast(err.message, true);
  }
});

$$('[data-close-modal]').forEach(el => el.addEventListener('click', closeEdit));
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeEdit(); });

$('#codesBody').addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const row = button.closest('tr');
  const id = row.dataset.id;
  const code = state.codes.find(c => c.id === id);
  if (!code) return;
  const info = TYPES[code.type] || TYPES.link;

  try {
    switch (button.dataset.action) {
      case 'edit':
        openEdit(id);
        break;
      case 'copy':
        await copyText(code.qrUrl || code.effectiveUrl);
        break;
      case 'download': {
        const canvas = document.createElement('canvas');
        await drawFramed(canvas, code.qrUrl || code.effectiveUrl, code.style, code);
        const link = document.createElement('a');
        link.download = `qrcode-${code.id}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        break;
      }
      case 'toggle':
        await api(`/api/codes/${encodeURIComponent(id)}`, {
          method: 'PATCH', body: JSON.stringify({ active: !code.active })
        });
        await loadAll();
        toast(code.active ? 'QR Code desativado.' : 'QR Code ativado.');
        break;
      case 'delete':
        if (!confirm(`Excluir o QR Code "${code.name}" (${code.id})? Essa ação não pode ser desfeita.`)) break;
        await api(`/api/codes/${encodeURIComponent(id)}`, { method: 'DELETE' });
        await loadAll();
        toast('QR Code excluído.');
        break;
    }
  } catch (err) {
    toast(err.message, true);
  }
});

$('#selectAll').addEventListener('change', event => {
  $$('.row-check').forEach(check => { check.checked = event.target.checked; });
});

$('#printSelected').addEventListener('click', () => {
  const ids = $$('.row-check:checked').map(check => check.value);
  if (!ids.length) return toast('Selecione ao menos um QR Code.', true);
  printSheet(ids);
});

$('#printAll').addEventListener('click', () => printSheet(state.codes.map(c => c.id)));

$('#exportBtn').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/export');
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'qr-manager-backup.json';
    link.click();
    URL.revokeObjectURL(link.href);
    toast('Backup baixado.');
  } catch (err) { toast(err.message, true); }
});

$('#importFile').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const content = await file.text();
    const result = await api('/api/import', { method: 'POST', body: content });
    event.target.value = '';
    state.createdId = null;
    await loadAll();
    toast(`${result.total} QR Codes importados.`);
  } catch (err) {
    event.target.value = '';
    toast('Falha ao importar: ' + err.message, true);
  }
});

// --------------------------------------------------------------- impressão

async function printSheet(ids) {
  const selected = state.codes.filter(c => ids.includes(c.id));
  if (!selected.length) return toast('Nenhum QR Code para imprimir.', true);

  const items = await Promise.all(selected.map(async code => {
    const info = TYPES[code.type] || TYPES.link;
    const text = info.dynamic ? code.qrUrl : code.effectiveUrl;
    let image = '';
    try {
      const canvas = document.createElement('canvas');
      await drawFramed(canvas, text, { ...code.style, size: 600 }, code);
      image = canvas.toDataURL('image/png');
    } catch (err) { /* ignora */ }
    return `<div class="item">
      <img src="${image}" alt="QR Code ${escapeHtml(code.name)}">
      <div class="label">${escapeHtml(code.name)}</div>
      <div class="short">${escapeHtml(code.id)}</div>
    </div>`;
  }));

  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Folha A4 · QR Manager</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;color:#0f172a}
.print-toolbar{position:sticky;top:0;background:#fff;padding:14px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:center;gap:12px;align-items:center}
.print-toolbar button{padding:10px 18px;border:0;border-radius:8px;background:#4f46e5;color:#fff;font:600 14px system-ui;cursor:pointer}
.print-toolbar span{color:#64748b;font-size:13px}
.sheet{padding:12mm}
.sheet h1{font-size:18px;margin:0 0 2mm}.sheet p{color:#64748b;font-size:11px;margin:0 0 8mm}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8mm}
.item{break-inside:avoid;border:1px dashed #cbd5e1;border-radius:4mm;padding:5mm;text-align:center}
.item img{display:block;width:46mm;height:auto;max-height:60mm;object-fit:contain;margin:0 auto 3mm;image-rendering:pixelated}
.item .label{font-size:11px;font-weight:700;word-break:break-word}.item .short{font:10px ui-monospace,monospace;color:#64748b}
@page{size:A4 portrait;margin:0}
@media print{.print-toolbar{display:none}}
</style></head><body>
<div class="print-toolbar"><span>${selected.length} QR Code(s) · folha A4 pronta para recortar</span><button onclick="window.print()">Imprimir</button></div>
<div class="sheet"><h1>QR Manager · Folha de QR Codes</h1><p>Recorte cada quadro e use quantas vezes quiser — o destino pode mudar sem reimprimir.</p>
<div class="grid">${items.join('')}</div></div>
<script>window.onload=function(){setTimeout(function(){window.print()},800)}<\/script>
</body></html>`;

  const popup = window.open('', '_blank');
  if (!popup) return toast('Permita pop-ups para abrir a folha de impressão.', true);
  popup.document.write(html);
  popup.document.close();
}

// ------------------------------------------------------------------ init --

loadAll();
