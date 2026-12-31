'use strict';

const MIB = 1024 * 1024;

async function boundedBytes(bytes, compressed, budget, limit = MIB, format = 'deflate', collect = true) {
  const chunks = [];
  let size = 0;
  const input = new Blob([bytes]).stream();
  const reader = (compressed ? input.pipeThrough(new DecompressionStream(format)) : input).getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      budget.remaining -= value.length;
      if (size > limit || budget.remaining < 0) throw new Error('Bloque demasiado grande para inspeccionarlo.');
      if (collect) chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return collect ? new Uint8Array(await new Blob(chunks).arrayBuffer()) : size;
}
async function pngText(bytes, compressed, budget) {
  return new TextDecoder().decode(await boundedBytes(bytes, compressed, budget));
}
async function imageMetadata(buffer, kind) {
  const lines = [];
  const budget = { remaining: 2 * MIB };
  const readExif = input => {
    if (!self.EXIF) return;
    const tags = EXIF.readFromBinaryFile(input) || {};
    for (const [name, value] of Object.entries(tags)) {
      if (name !== 'thumbnail') lines.push(`${name}: ${Array.isArray(value) ? value.join(', ') : String(value)}`);
    }
  };
  if (kind === 'jpeg') readExif(buffer);
  else {
    const view = new DataView(buffer);
    const decode = new TextDecoder();
    for (let pos = 8; pos + 12 <= view.byteLength && budget.remaining >= 0;) {
      const length = view.getUint32(pos);
      if (length > view.byteLength - pos - 12) break;
      const type = decode.decode(new Uint8Array(buffer, pos + 4, 4));
      const bytes = new Uint8Array(buffer, pos + 8, length);
      const keyEnd = bytes.subarray(0, 80).indexOf(0);
      const latin = new TextDecoder('iso-8859-1');
      if (type === 'tEXt' && keyEnd > 0) {
        try {
          const text = await boundedBytes(bytes.subarray(keyEnd + 1), false, budget);
          lines.push(`${latin.decode(bytes.subarray(0, keyEnd))}: ${latin.decode(text)}`);
        } catch { lines.push('PNG: texto omitido por el límite de metadatos.'); }
      }
      if ((type === 'zTXt' || type === 'iTXt') && keyEnd > 0) {
        const key = latin.decode(bytes.slice(0, keyEnd));
        try {
          if (type === 'zTXt') lines.push(`${key}: ${await pngText(bytes.subarray(keyEnd + 2), true, budget)}`);
          else {
            const languageEnd = bytes.indexOf(0, keyEnd + 3);
            const titleEnd = languageEnd < 0 ? -1 : bytes.indexOf(0, languageEnd + 1);
            if (titleEnd < 0) throw new Error('PNG iTXt incompleto');
            lines.push(`${key}: ${await pngText(bytes.subarray(titleEnd + 1), bytes[keyEnd + 1] === 1, budget)}`);
          }
        } catch { lines.push(`${key}: bloque ${type} detectado, contenido ilegible`); }
      }
      if (type === 'iCCP' && keyEnd > 0) lines.push(`Perfil de color: ${latin.decode(bytes.subarray(0, keyEnd))}`);
      if (type === 'tIME' && length === 7) {
        const timestamp = [view.getUint16(pos + 8), ...bytes.slice(2)].map(value => String(value).padStart(2, '0'));
        lines.push(`Modificación PNG (UTC): ${timestamp.slice(0, 3).join('-')} ${timestamp.slice(3).join(':')}`);
      }
      // EXIF-js recibe EXIF en un segmento JPEG APP1; PNG guarda el mismo TIFF en eXIf.
      if (type === 'eXIf' && length <= 65527) {
        budget.remaining -= length;
        if (budget.remaining < 0) break;
        const app1 = new Uint8Array(length + 14);
        app1.set([255, 216, 255, 225, (length + 8) >> 8, (length + 8) & 255, 69, 120, 105, 102, 0, 0]);
        app1.set(bytes, 12);
        app1.set([255, 217], length + 12);
        readExif(app1.buffer);
      }
      if (type === 'IEND') break;
      pos += length + 12;
    }
  }
  return lines;
}
// Chromium builds a styled error document for malformed XML via DOMParser.
// Read only the XMP fields we display, without creating a DOM or expanding declared entities.
function readXmpFields(xml) {
  const fields = new Set(['creator', 'CreatorTool', 'Producer', 'CreateDate', 'ModifyDate', 'title']);
  const localName = name => name.split(':').at(-1);
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decode = value => value.replace(/&(?:#x([\da-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));|&/g, (entity, hex, decimal, name) => {
    if (name) return entities[name];
    const point = hex ? parseInt(hex, 16) : Number(decimal);
    if (!(point === 9 || point === 10 || point === 13 || (point >= 32 && point <= 0xd7ff) ||
          (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff))) {
      throw new Error('Entidad XML no válida');
    }
    return String.fromCodePoint(point);
  });
  const tokens = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  const attributes = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  const values = new Map();
  const description = new Map();
  const stack = [];
  let seenRoot = false;

  for (let offset = 0; offset < xml.length;) {
    tokens.lastIndex = offset;
    const token = tokens.exec(xml);
    if (!token) return null;
    offset = tokens.lastIndex;
    const [, cdata, close, open, attrs, selfClosing, text] = token;

    if (open) {
      if (!stack.length) {
        if (seenRoot) return null;
        seenRoot = true;
      }
      const field = localName(open);
      const names = new Set();
      for (const [, name, , doubleQuoted, singleQuoted] of attrs.matchAll(attributes)) {
        if (names.has(name)) return null;
        names.add(name);
        const value = decode(doubleQuoted ?? singleQuoted);
        const attrField = localName(name);
        if (field === 'Description' && fields.has(attrField) && !description.has(attrField)) {
          description.set(attrField, value);
        }
      }
      if (!selfClosing) {
        const capture = fields.has(field) && !values.has(field) ? [] : null;
        stack.push({ name: open, field, capture, destination: capture ?? stack.at(-1)?.destination });
      }
    } else if (close) {
      const node = stack.pop();
      if (node?.name !== close) return null;
      if (node.capture) values.set(node.field, node.capture.join('').trim());
    } else if (cdata !== undefined || text !== undefined) {
      if (!stack.length) {
        if (cdata !== undefined || text.trim()) return null;
      } else {
        const value = cdata ?? decode(text);
        stack.at(-1).destination?.push(value);
      }
    }
  }
  if (!seenRoot || stack.length) return null;
  return [...fields].flatMap(field => {
    const value = values.get(field) || description.get(field);
    return value ? [`XMP ${field}: ${value}`] : [];
  });
}

async function pdfMetadata(pdf) {
  const read = [
    ['Título', 'getTitle'], ['Autor', 'getAuthor'], ['Asunto', 'getSubject'], ['Palabras clave', 'getKeywords'],
    ['Software creador', 'getCreator'], ['Productor', 'getProducer'],
    ['Creación', 'getCreationDate'], ['Modificación', 'getModificationDate']
  ];
  const lines = read.flatMap(([label, method]) => {
    try {
      const value = pdf[method]();
      return value ? [`${label}: ${value instanceof Date ? value.toISOString() : value}`] : [];
    } catch { return [`${label}: campo no legible`]; }
  });
  const { PDFName, PDFDict, PDFRawStream } = PDFLib;
  const keys = ['Metadata', 'PieceInfo'];
  const dicts = [...pdf.context.enumerateIndirectObjects()].flatMap(([, obj]) =>
    obj instanceof PDFDict ? [obj] : obj.dict instanceof PDFDict ? [obj.dict] : []);
  for (const key of keys) {
    const count = dicts.filter(dict => dict.has(PDFName.of(key))).length;
    if (count) lines.push(`${key}: ${count} bloque(s) adicionales detectados`);
  }
  const budget = { remaining: 2 * MIB };
  for (const dict of dicts) {
    if (budget.remaining < 0) break;
    try {
      const stream = dict.lookup(PDFName.of('Metadata'));
      if (!(stream instanceof PDFRawStream)) continue;
      const filter = stream.dict.lookup(PDFName.of('Filter'));
      const params = stream.dict.lookup(PDFName.of('DecodeParms'));
      if ((filter && filter.toString() !== '/FlateDecode') || params) {
        lines.push('XMP: codificación fuera del alcance de la vista previa.');
        continue;
      }
      const bytes = await boundedBytes(stream.getContents(), Boolean(filter), budget);
      const fields = readXmpFields(new TextDecoder().decode(bytes));
      if (fields) lines.push(...fields);
      else lines.push('XMP: bloque detectado, contenido ilegible.');
    } catch {
      lines.push('XMP: bloque detectado, contenido ilegible.');
    }
  }
  return lines;
}
function stripPdfMetadata(pdf) {
  const { PDFName, PDFDict, PDFArray, PDFRef } = PDFLib;
  const removedKeys = ['Metadata', 'PieceInfo', 'LastModified', 'EmbeddedFiles', 'AF', 'EF'];
  // Se conserva la estructura del documento y se purgan los objetos desconectados del catálogo.
  const visited = new Set();
  function visit(obj) {
    if (!obj || visited.has(obj)) return;
    visited.add(obj);
    if (obj instanceof PDFRef) return visit(pdf.context.lookup(obj));
    if (obj.dict instanceof PDFDict) visit(obj.dict);
    if (obj instanceof PDFDict) {
      removedKeys.forEach(key => obj.delete(PDFName.of(key)));
      obj.values().forEach(visit);
    } else if (obj instanceof PDFArray) obj.asArray().forEach(visit);
  }
  delete pdf.context.trailerInfo.Info;
  visit(pdf.context.trailerInfo.Root);
  for (const [ref] of pdf.context.enumerateIndirectObjects()) {
    if (!visited.has(ref)) pdf.context.delete(ref);
  }
}

function sheetData(sheet, remainingCells) {
  if (!sheet['!ref']) return { headers: [], rows: [], cells: 0 };
  const { s, e } = XLSX.utils.decode_range(sheet['!ref']);
  const cells = (e.r - s.r + 1) * (e.c - s.c + 1);
  if (!Number.isSafeInteger(cells) || cells < 1 || cells > remainingCells || e.c - s.c >= 256) {
    throw new Error('El libro excede el máximo de 300 000 celdas o 256 columnas por hoja.');
  }
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: false });
  const columns = matrix.reduce((max, row) => Math.max(max, row.length), 0);
  const headers = Array.from({ length: columns }, (_, i) => String(matrix[0][i] || `Columna ${i + 1}`));
  return { headers, rows: matrix.slice(1), cells };
}

// Analizador MIME de texto: no renderiza mensajes, no abre enlaces y no descarga adjuntos.
function decodeQuotedPrintable(value) {
  const joined = value.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < joined.length; i++) {
    if (joined[i] === '=' && /^[0-9a-f]{2}$/i.test(joined.slice(i + 1, i + 3))) { bytes.push(parseInt(joined.slice(i + 1, i + 3), 16)); i += 2; }
    else { for (const byte of new TextEncoder().encode(joined[i])) bytes.push(byte); }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
function decodeEmailBodies(text) {
  const results = [text];
  // Se inspeccionan partes text/*; binarios y adjuntos no se procesan.
  const parts = text.split(/^--[^\r\n]+\r?$/m);
  for (const part of parts) {
    const separator = /\r?\n\r?\n/.exec(part);
    if (!separator) continue;
    const header = part.slice(0, separator.index).replace(/\r?\n[\t ]+/g, ' ');
    if (/content-disposition:\s*attachment/i.test(header) || /content-type:\s*(?!text\/|multipart\/)[\w-]+\//i.test(header)) continue;
    const body = part.slice(separator.index + separator[0].length);
    try {
      if (/content-transfer-encoding:\s*base64/i.test(header)) results.push(new TextDecoder().decode(Uint8Array.from(atob(body.replace(/\s/g, '')), c => c.charCodeAt(0))));
      else if (/content-transfer-encoding:\s*quoted-printable/i.test(header)) results.push(decodeQuotedPrintable(body));
    } catch { /* Parte malformada: el texto original sigue disponible para inspección. */ }
  }
  return results.join('\n');
}
function decodeEntities(text) {
  // No se usa innerHTML ni DOMParser: incluso un mensaje hostil permanece como texto inerte.
  return text.replace(/&#(x[0-9a-f]+|\d+);?/gi, (match, code) => {
    const point = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  }).replace(/&(?:amp|quot|apos|lt|gt|colon|sol);/gi, token => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&colon;': ':', '&sol;': '/' })[token.toLowerCase()]);
}
function mailboxDomain(value) {
  const match = /@([a-z0-9.-]+\.[a-z]{2,})/i.exec(value);
  return match ? match[1].toLowerCase().replace(/\.$/, '') : '';
}
function analyzeEmail(text) {
  const separator = /\r?\n\r?\n/.exec(text);
  const headerText = (separator ? text.slice(0, separator.index) : text).replace(/\r?\n[\t ]+/g, ' ');
  const headers = Object.create(null);
  headerText.split(/\r?\n/).forEach(line => {
    const match = /^([\w-]+):\s*(.*)$/.exec(line);
    if (match) (headers[match[1].toLowerCase()] ||= []).push(match[2]);
  });
  const received = headers.received || [];
  const auth = headers['authentication-results'] || [];
  const from = (headers.from || []).join(' | ');
  const returnPath = (headers['return-path'] || []).join(' | ');
  const notes = [];
  notes.push(`From: ${from || 'No encontrado'}`, `Return-Path: ${returnPath || 'No encontrado'}`);
  const fromDomain = mailboxDomain(from);
  const returnDomain = mailboxDomain(returnPath);
  notes.push(fromDomain && returnDomain ? fromDomain === returnDomain ? 'Dominios From y Return-Path coinciden.' : 'ALERTA: From y Return-Path usan dominios distintos. Puede ser legítimo por reenvíos o proveedores; verifica alineación DMARC.' : 'Comparación de remitentes no concluyente: faltan direcciones legibles.');
  notes.push('', 'AUTENTICACIÓN DECLARADA (no verificada)');
  for (const method of ['spf', 'dkim', 'dmarc']) {
    const statuses = [...auth.join('\n').matchAll(new RegExp(`\\b${method}\\s*=\\s*([a-z_-]+)`, 'gi'))].map(match => match[1].toLowerCase());
    notes.push(`${method.toUpperCase()}: ${statuses.length ? statuses.join(', ') : 'Sin resultado declarado'}`);
  }
  auth.forEach((value, i) => notes.push(`Authentication-Results ${i + 1}: ${value}`));
  notes.push('', `RUTA RECEIVED (${received.length} saltos; lectura cronológica desde el último encabezado)`);
  if (!received.length) notes.push('No se encontraron cabeceras Received.');
  [...received].reverse().forEach((hop, i) => notes.push(`${i + 1}. ${hop}`));
  const decoded = decodeEntities(decodeEmailBodies(text));
  const candidates = new Map();
  const remember = (url, hidden = false, mismatch = false) => {
    const clean = url.replace(/[.,;!?)\]}]+$/, '');
    if (!candidates.has(clean)) candidates.set(clean, { hidden: false, mismatch: false });
    const item = candidates.get(clean); item.hidden ||= hidden; item.mismatch ||= mismatch;
  };
  for (const anchor of decoded.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    const target = anchor[1] || anchor[2] || anchor[3] || '';
    const label = anchor[4].replace(/<[^>]*>/g, '').trim();
    const visibleUrl = label.match(/https?:\/\/[^\s<>"']+/i);
    let mismatch = false;
    try { if (visibleUrl) mismatch = new URL(target).hostname !== new URL(visibleUrl[0]).hostname; } catch { /* Se etiqueta el esquema debajo. */ }
    remember(target, !label.includes(target), mismatch);
  }
  for (const match of decoded.matchAll(/(?:https?:\/\/|www\.)[^\s<>"'`\u0000-\u001f]+/gi)) remember(match[0]);
  notes.push('', `ENLACES ÚNICOS (${candidates.size})`);
  if (!candidates.size) notes.push('No se encontraron URLs legibles.');
  for (const [raw, item] of candidates) {
    const flags = [];
    try {
      const url = new URL(raw.startsWith('www.') ? `https://${raw}` : raw);
      if (!['https:', 'http:'].includes(url.protocol)) flags.push(`esquema de riesgo o no web (${url.protocol})`);
      if (url.protocol === 'http:') flags.push('HTTP sin cifrado');
      if (/(^|\.)(bit\.ly|t\.co|tinyurl\.com|goo\.gl|ow\.ly|is\.gd|buff\.ly|cutt\.ly|rebrand\.ly|shorturl\.at)$/.test(url.hostname)) flags.push('acortador: destino final desconocido');
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) || url.hostname.includes(':')) flags.push('destino con IP literal');
      if (url.hostname.includes('xn--')) flags.push('dominio internacionalizado: revisar posible homógrafo');
      if (url.username || url.password) flags.push('credenciales embebidas o engaño con @');
      if (url.hostname.split('.').length > 5) flags.push('muchos subdominios');
    } catch { flags.push('URL relativa, malformada o esquema no reconocido'); }
    if (item.hidden) flags.push('destino oculto tras texto HTML');
    if (item.mismatch) flags.push('ALERTA: dominio visible distinto del destino');
    notes.push(`${flags.length ? '[REVISAR]' : '[SIN SEÑALES HEURÍSTICAS]'} ${raw}`, `  ${flags.join('; ') || 'Esto no garantiza que el enlace sea seguro.'}`);
  }
  notes.push('', 'Límites: no se expanden acortadores, no se comprueba reputación y no se abren adjuntos. MIME/HTML se inspecciona como texto; codificaciones o estructuras inusuales pueden ocultar enlaces. Los encabezados pueden ser falsificados.');
  return { kind: 'Correo / cabeceras', notes, count: candidates.size };
}
function validIp(candidate) {
  if (candidate.includes(':')) {
    try { return new URL(`http://[${candidate}]/`).hostname.length > 0; } catch { return false; }
  }
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(candidate) && candidate.split('.').every(part => Number(part) <= 255);
}
function analyzeLog(text) {
  const groups = new Map();
  let matches = 0;
  let unattributed = 0;
  for (const line of text.split(/\r?\n/)) {
    const kinds = [...line.matchAll(/\b(401|403|404)\b|failed\s+password/gi)].map(match => match[1] || 'failed password');
    if (!kinds.length) continue;
    matches++;
    const preferred = /\bfrom\s+(\[?[a-f0-9:.]+\]?)/i.exec(line);
    const candidates = preferred ? [preferred[1].replace(/^\[|\]$/g, '')] : (line.match(/(?<![\w:])(?:\d{1,3}\.){3}\d{1,3}(?![\w:])|(?<![\w:])(?:[a-f0-9]{0,4}:){2,}[a-f0-9:.]*(?![\w:])/gi) || []);
    const ip = candidates.find(validIp);
    if (!ip) { unattributed++; continue; }
    const item = groups.get(ip) || { ip, count: 0, codes: {}, samples: [] };
    item.count++;
    new Set(kinds).forEach(kind => { item.codes[kind] = (item.codes[kind] || 0) + 1; });
    if (item.samples.length < 2) item.samples.push(line);
    groups.set(ip, item);
  }
  const sorted = [...groups.values()].sort((a, b) => b.count - a.count);
  const notes = [`${matches} líneas con señales de error · ${groups.size} IP de origen candidatas · ${unattributed} líneas sin IP atribuible.`, 'Repetición = 3 o más líneas marcadas por IP; sin ventana temporal. Un error no prueba un ataque.', 'La extracción prioriza «from IP» y luego la primera IP válida. Verifica proxies, NAT y formato del log antes de atribuir actividad.', 'Los códigos se detectan como tokens: valida su posición según el formato de tu log para descartar falsos positivos.', ''];
  sorted.forEach(item => {
    notes.push(`${item.count >= 3 ? '[REPETIDO]' : '[REVISAR]'} ${item.ip} — ${item.count} eventos`, `  ${Object.entries(item.codes).map(([code, count]) => `${code}: ${count}`).join(' | ')}`);
    item.samples.forEach(sample => notes.push(`  Muestra: ${sample}`));
  });
  if (!matches) notes.push('Sin coincidencias para 401, 403, 404 o failed password. Esto no garantiza ausencia de incidentes.');
  notes.push('', 'Acciones: correlaciona tiempos y rutas, confirma el origen real y revisa alertas, rate limiting y controles de acceso antes de bloquear una IP.');
  return { kind: 'Log de seguridad', notes, count: matches };
}

const libraries = {
  XLSX: ['https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT'],
  PDFLib: ['https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js', 'sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI'],
  EXIF: ['https://cdn.jsdelivr.net/npm/exif-js@2.3.0/exif.min.js', 'sha384-yqKeVZUr8fkF/I96V/5ux1kEisGhis8cBjJzYx7whhOT8MmCs4CsSyDEFEswxUE2']
};
async function loadLibrary(name) {
  const [url, integrity] = libraries[name];
  const response = await fetch(url, { integrity, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('No se pudo cargar la biblioteca de este formato.');
  const source = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'text/javascript' }));
  try { importScripts(source); } finally { URL.revokeObjectURL(source); }
  if (!self[name]) throw new Error('No se pudo iniciar la biblioteca de este formato.');
}

async function checkWorkbookZip(buffer) {
  const view = new DataView(buffer);
  const read16 = offset => view.getUint16(offset, true);
  const read32 = offset => view.getUint32(offset, true);
  let end = view.byteLength - 22;
  const minimum = Math.max(0, end - 65535);
  while (end >= minimum && (read32(end) !== 0x06054b50 || end + 22 + read16(end + 20) !== view.byteLength)) end--;
  const invalid = () => new Error('El XLSX no es un ZIP compatible o supera el presupuesto de 48 MiB descomprimidos.');
  if (end < minimum || read16(end + 4) || read16(end + 6)) throw invalid();
  const count = read16(end + 10);
  const directory = read32(end + 16);
  if (!count || count > 1024 || read16(end + 8) !== count || directory + read32(end + 12) !== end) throw invalid();
  const budget = { remaining: 48 * MIB };
  const ranges = [];
  let pos = directory;
  for (let entry = 0; entry < count; entry++) {
    if (pos + 46 > end || read32(pos) !== 0x02014b50) throw invalid();
    const length = read32(pos + 20);
    const size = read32(pos + 24);
    const offset = read32(pos + 42);
    const flags = read16(pos + 8);
    const method = read16(pos + 10);
    const nameLength = read16(pos + 28);
    const next = pos + 46 + nameLength + read16(pos + 30) + read16(pos + 32);
    if (next > end || offset + 30 > directory || flags & 1 || ![0, 8].includes(method) ||
        size > budget.remaining || read32(offset) !== 0x04034b50 ||
        read16(offset + 6) !== flags || read16(offset + 8) !== method || read16(offset + 26) !== nameLength) throw invalid();
    const start = offset + 30 + nameLength + read16(offset + 28);
    if (start + length > directory ||
        (!(flags & 8) && (read32(offset + 18) !== length || read32(offset + 22) !== size))) throw invalid();
    const names = new Uint8Array(buffer, pos + 46, nameLength);
    if (names.some((byte, index) => byte !== view.getUint8(offset + 30 + index))) throw invalid();
    ranges.push([offset, start + length]);
    if (method === 0) {
      if (length !== size) throw invalid();
      budget.remaining -= size;
    } else {
      const actual = await boundedBytes(new Uint8Array(buffer, start, length), true, budget, size, 'deflate-raw', false);
      if (actual !== size) throw invalid();
    }
    pos = next;
  }
  ranges.sort(([a], [b]) => a - b);
  if (pos !== end || ranges.some(([start], i) => i > 0 && start < ranges[i - 1][1])) throw invalid();
}

async function exportWorkbook(sheets, format, mode) {
  await loadLibrary('XLSX');
  importScripts('anonymization.js?v=bounded-files');
  let count = 0;
  const workbook = XLSX.utils.book_new();
  // Exporta como texto las celdas que una hoja de cálculo podría interpretar como fórmulas.
  const csvSafe = value => /^[\s\u0000-\u001f]*[=+\-@]/.test(String(value)) || /^[\t\r\n]/.test(String(value)) ? `'${value}` : String(value);
  for (const [index, { headers, rows }] of sheets.entries()) {
    const clean = protectedRows(rows.length, rows, headers, mode).rows;
    count += clean.length;
    const matrix = [headers, ...clean];
    if (format === 'csv') {
      const sheet = XLSX.utils.aoa_to_sheet(matrix.map(row => row.map(csvSafe)));
      return { blob: new Blob(['\uFEFF', XLSX.utils.sheet_to_csv(sheet)], { type: 'text/csv;charset=utf-8' }), count };
    }
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(matrix), sheets.length === 1 ? 'Datos protegidos' : `Hoja ${index + 1}`);
  }
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return { blob: new Blob([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], { type }), count };
}

async function readWorkbook(file) {
  const buffer = await file.arrayBuffer();
  const xlsx = /\.xlsx$/i.test(file.name);
  if (xlsx) await checkWorkbookZip(buffer);
  else if (new Uint8Array(buffer).includes(0) && ![0xff, 0xfe].includes(new Uint8Array(buffer)[0])) {
    throw new Error('El CSV debe contener texto y no un archivo binario.');
  } else {
    const prefix = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4));
    if (prefix[0] === 0x50 && prefix[1] === 0x4b && prefix[2] === 0x03 && prefix[3] === 0x04) {
      throw new Error('Usa la extensión XLSX para abrir una hoja de cálculo comprimida.');
    }
  }
  await loadLibrary('XLSX');
  const workbook = XLSX.read(buffer, { type: 'array', raw: true, cellFormula: false, cellHTML: false, cellText: true });
  if (!workbook.SheetNames.length || workbook.SheetNames.length > 32) throw new Error('El libro debe tener entre 1 y 32 hojas.');
  let remaining = 300000;
  let textBudget = 16 * MIB;
  return workbook.SheetNames.map(name => {
    const { headers, rows, cells } = sheetData(workbook.Sheets[name], remaining);
    remaining -= cells;
    for (const row of [headers, ...rows]) {
      for (const value of row) {
        const length = String(value).length;
        if (length > 128 * 1024) throw new Error('Una celda excede el máximo de 131 072 caracteres.');
        textBudget -= length;
      }
      if (textBudget < 0) throw new Error('El libro contiene demasiado texto para procesarlo.');
    }
    return { name, headers, rows };
  });
}

function checkImageSize(buffer, kind) {
  const view = new DataView(buffer);
  let width, height;
  if (kind === 'png' && view.byteLength >= 24) {
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else {
    for (let offset = 2; offset + 4 <= view.byteLength;) {
      if (view.getUint8(offset++) !== 255) break;
      while (offset < view.byteLength && view.getUint8(offset) === 255) offset++;
      if (offset + 3 > view.byteLength) break;
      const marker = view.getUint8(offset++);
      if (marker === 0xda || marker === 0xd9) break;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > view.byteLength) break;
      if (size >= 8 && [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        height = view.getUint16(offset + 3);
        width = view.getUint16(offset + 5);
        break;
      }
      offset += size;
    }
  }
  if (!width || !height || width * height > 24000000) throw new Error('La imagen debe tener dimensiones válidas y un máximo de 24 megapíxeles.');
}

async function processMetadata(file, clean) {
  const buffer = await file.arrayBuffer();
  const prefix = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));
  const kind = new TextDecoder().decode(prefix.subarray(0, 5)) === '%PDF-' ? 'pdf'
    : prefix.join(',').startsWith('255,216,255') ? 'jpeg'
    : prefix.join(',') === '137,80,78,71,13,10,26,10' ? 'png' : '';
  if (!kind) throw new Error('Selecciona un archivo JPG, PNG o PDF válido.');
  if (kind === 'pdf') {
    await loadLibrary('PDFLib');
    const pdf = await PDFLib.PDFDocument.load(buffer, { updateMetadata: false });
    if (!clean) return { lines: await pdfMetadata(pdf) };
    stripPdfMetadata(pdf);
    return { blob: new Blob([await pdf.save({ updateFieldAppearances: false })], { type: 'application/pdf' }), kind };
  }
  checkImageSize(buffer, kind);
  if (!clean) await loadLibrary('EXIF');
  const image = await createImageBitmap(file);
  try {
    if (!clean) return { lines: [`Dimensiones: ${image.width} × ${image.height}`, ...await imageMetadata(buffer, kind)] };
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    return { blob: await canvas.convertToBlob({ type: `image/${kind}`, quality: .95 }), kind };
  } finally { image.close(); }
}

self.onmessage = async ({ data: { action, file, text, type, pro, sheets, format, mode } }) => {
  try {
    const limit = { workbook: 8, inspect: 16, clean: 16, readText: 4 }[action];
    if (limit && (!file?.size || file.size > limit * MIB)) throw new Error(`Selecciona un archivo de hasta ${limit} MiB.`);
    let value;
    switch (action) {
      case 'workbook': value = await readWorkbook(file); break;
      case 'export': value = await exportWorkbook(sheets, format, mode); break;
      case 'inspect': value = await processMetadata(file, false); break;
      case 'clean': value = await processMetadata(file, true); break;
      case 'readText': value = await file.text(); break;
      case 'analyze': {
        if (text.length > 4 * MIB) throw new Error('El texto supera el límite de análisis.');
        const allLines = text.split(/\r?\n/);
        const lines = pro ? allLines : allLines.slice(0, 100);
        const selected = lines.join('\n');
        const email = type === 'email' || (type === 'auto' && /^(?:Received|From|Return-Path|Authentication-Results|MIME-Version):/im.test(selected));
        const report = email ? analyzeEmail(selected) : analyzeLog(selected);
        const notes = report.notes.join('\n');
        value = {
          ...report,
          notes: notes.length <= MIB ? report.notes : [notes.slice(0, MIB), 'Salida abreviada por el límite de tamaño del reporte.'],
          analyzedLines: lines.length,
          totalLines: allLines.length,
          truncated: lines.length < allLines.length
        };
        break;
      }
      default: throw new Error('Operación local desconocida.');
    }
    self.postMessage({ value });
  } catch (error) { self.postMessage({ error: error.message }); }
};
