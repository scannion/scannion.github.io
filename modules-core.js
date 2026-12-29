/* Anonimización, evaluación web y triaje local. */
// Validación de identificadores ecuatorianos: módulo 10 para cédula y módulo 11 para RUC institucional.
function validCedula(value) {
  if (!/^\d{10}$/.test(value)) return false;
  const province = Number(value.slice(0, 2));
  if (!((province >= 1 && province <= 24) || province === 30) || Number(value[2]) > 5) return false;
  const sum = [...value.slice(0, 9)].reduce((total, digit, i) => {
    const n = Number(digit) * (i % 2 ? 1 : 2);
    return total + (n > 9 ? n - 9 : n);
  }, 0);
  return (10 - sum % 10) % 10 === Number(value[9]);
}
function validRuc(value) {
  if (!/^\d{13}$/.test(value)) return false;
  const province = Number(value.slice(0, 2));
  if (province < 1 || province > 24) return false;
  const third = Number(value[2]);
  if (third < 6) return validCedula(value.slice(0, 10)) && Number(value.slice(10)) > 0;
  const weights = third === 6 ? [3, 2, 7, 6, 5, 4, 3, 2] : third === 9 ? [4, 3, 2, 7, 6, 5, 4, 3, 2] : null;
  if (!weights) return false;
  const remainder = weights.reduce((total, weight, i) => total + Number(value[i]) * weight, 0) % 11;
  const check = remainder === 0 ? 0 : 11 - remainder;
  return check < 10 && check === Number(value[weights.length]) && Number(value.slice(weights.length + 1)) > 0;
}
function normalizedHeader(header) {
  return String(header).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
}
function isNameColumn(header) {
  return /(?:^|_)(?:nombres?|apellidos?|cliente|razon_social)(?:_|$)/.test(normalizedHeader(header));
}
function isIdentityColumn(header) {
  return /(?:^|_)(?:cedula|ruc|identificacion)(?:_|$)/.test(normalizedHeader(header));
}
function maskIdentity(value) { return value.slice(0, 3) + '*'.repeat(Math.max(4, value.length - 6)) + value.slice(-3); }
function anonymizeCell(value, header, rowIndex, mode, counts) {
  const text = String(value ?? '');
  if (!text.trim()) return text;
  const fake = mode === 'fake';
  if (isNameColumn(header)) {
    counts.nombres++;
    return fake ? `Persona de prueba ${String(rowIndex + 1).padStart(5, '0')}` : '[NOMBRE PROTEGIDO]';
  }
  const replacement = (type, matched, masked) => {
    counts[type]++;
    if (!fake) return masked;
    const id = String(rowIndex + 1).padStart(5, '0');
    if (type === 'correos') return `persona${id}@example.invalid`;
    if (type === 'telefonos') return `TEL-PRUEBA-${id}`;
    return `${type === 'ruc' ? 'RUC' : 'ID'}-PRUEBA-${id}`;
  };
  // Los tokens de identidad ficticios no son documentos válidos ni números contactables.
  let result = text.replace(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\.[A-Z]{2,}/gi, email => {
    const [user, domain] = email.split('@');
    return replacement('correos', email, `${user.slice(0, Math.min(2, Math.max(0, user.length - 1)))}***@${domain}`);
  });
  result = result.replace(/(?<!\w)\d{13}(?!\w)/g, ruc => {
    // Se protege también un candidato RUC inválido: un error de captura no debe filtrar el identificador.
    if (!validRuc(ruc)) counts.candidatos++;
    return replacement('ruc', ruc, maskIdentity(ruc));
  });
  result = result.replace(/(?<!\w)\d{10}(?!\w)/g, id => {
    if (!validCedula(id) && !isIdentityColumn(header)) return id;
    if (!validCedula(id)) counts.candidatos++;
    return replacement('cedulas', id, maskIdentity(id));
  });
  result = result.replace(/(?<![\w+])(?:\+593[\s().-]*(?:\(0\)[\s.-]*)?|0)(?:9(?:[\s().-]*\d){8}|[2-7](?:[\s().-]*\d){7})(?!\d)/g, phone => replacement('telefonos', phone, `${phone.replace(/\D/g, '').slice(0, 3)}*****${phone.replace(/\D/g, '').slice(-2)}`));
  return result;
}
function protectedRows(limit, source = state.rows, headers = state.headers) {
  const counts = { cedulas: 0, ruc: 0, correos: 0, telefonos: 0, nombres: 0, candidatos: 0 };
  const mode = state.pro ? document.querySelector('input[name="anonMode"]:checked').value : 'mask';
  const rows = source.slice(0, limit).map((row, i) => headers.map((header, j) => anonymizeCell(row[j], header, i, mode, counts)));
  return { rows, counts };
}
function renderPreview() {
  const { rows, counts } = protectedRows(20);
  const table = element('table');
  const caption = element('caption', 'Primeras 20 filas protegidas de la hoja seleccionada', 'sr-only');
  const head = element('thead');
  const tr = element('tr');
  state.headers.forEach(header => { const th = element('th', header); th.scope = 'col'; tr.append(th); });
  head.append(tr);
  const body = element('tbody');
  rows.forEach(row => { const line = element('tr'); row.forEach(cell => line.append(element('td', cell))); body.append(line); });
  table.append(caption, head, body);
  $('dataPreview').replaceChildren(table);
  const total = counts.cedulas + counts.ruc + counts.correos + counts.telefonos + counts.nombres;
  $('dataSummary').textContent = `${state.rows.length.toLocaleString('es-EC')} filas en la hoja · ${rows.length} en vista previa · ${total} detecciones: ${counts.cedulas} cédulas, ${counts.ruc} RUC, ${counts.correos} correos, ${counts.telefonos} teléfonos, ${counts.nombres} nombres. ${counts.candidatos ? `${counts.candidatos} identificadores candidatos protegidos sin validación válida.` : ''}`;
  $('csvDownload').disabled = !state.rows.length;
  $('xlsxDownload').disabled = !state.rows.length && !(state.pro && state.workbook?.SheetNames.length > 1);
}
function sheetData(sheet) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: false });
  const columns = matrix.reduce((max, row) => Math.max(max, row.length), 0);
  const headers = Array.from({ length: columns }, (_, i) => String(matrix[0][i] || `Columna ${i + 1}`));
  return { headers, rows: matrix.slice(1) };
}
function selectSheet() {
  try {
    const { headers, rows } = sheetData(state.workbook.Sheets[$('sheetSelect').value]);
    state.headers = headers;
    state.rows = rows;
    renderPreview();
  } catch (error) {
    state.rows = [];
    $('csvDownload').disabled = $('xlsxDownload').disabled = true;
    $('dataPreview').replaceChildren(element('div', 'No hay una hoja válida seleccionada.', 'empty-state'));
    $('dataSummary').textContent = 'Sin datos para exportar.';
    notify(error.message || 'No se pudo leer la hoja.', true);
  }
}
async function loadData(file) {
  if (!file) return;
  if (!/\.(csv|xlsx)$/i.test(file.name)) return notify('Selecciona un archivo .csv o .xlsx.', true);
  if (!hasLibrary('XLSX')) return;
  const token = ++state.dataToken;
  $('csvDownload').disabled = $('xlsxDownload').disabled = true;
  state.rows = [];
  state.workbook = null;
  $('sheetControls').hidden = true;
  $('dataPreview').replaceChildren(element('div', 'Leyendo archivo en memoria…', 'empty-state'));
  $('dataSummary').textContent = 'Procesando archivo…';
  try {
    const buffer = await file.arrayBuffer();
    if (token !== state.dataToken) return;
    // raw:true conserva ceros iniciales del CSV; raw:false en la extracción conserva el formato visible del XLSX.
    state.workbook = XLSX.read(buffer, { type: 'array', raw: true, cellFormula: false, cellHTML: false, cellText: true });
    if (!state.workbook.SheetNames.length) throw new Error('No se encontraron hojas.');
    state.fileName = file.name;
    $('sheetSelect').replaceChildren(...state.workbook.SheetNames.map(name => {
      const option = element('option', name); option.value = name; return option;
    }));
    $('sheetControls').hidden = state.workbook.SheetNames.length < 2;
    $('fileInfo').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB · ${state.workbook.SheetNames.length} hoja(s). La exportación reconstruye los datos sin fórmulas, macros ni metadatos del original.`;
    selectSheet();
  } catch {
    state.workbook = null;
    $('dataSummary').textContent = 'No se pudo abrir el archivo.';
    $('dataPreview').replaceChildren(element('div', 'Comprueba que sea un CSV o XLSX válido y que haya memoria disponible.', 'empty-state'));
    notify('Archivo ilegible, dañado, protegido o demasiado grande para la memoria disponible.', true);
  }
}
$('dataFile').addEventListener('change', event => { loadData(event.target.files[0]); event.target.value = ''; });
$('sheetSelect').addEventListener('change', selectSheet);
document.querySelectorAll('[name="anonMode"]').forEach(input => input.addEventListener('change', () => { if (state.workbook) renderPreview(); }));
['dragenter', 'dragover'].forEach(name => $('dataDrop').addEventListener(name, event => { event.preventDefault(); $('dataDrop').classList.add('dragging'); }));
['dragleave', 'drop'].forEach(name => $('dataDrop').addEventListener(name, event => { event.preventDefault(); $('dataDrop').classList.remove('dragging'); }));
$('dataDrop').addEventListener('drop', event => loadData(event.dataTransfer.files[0]));
function exportData(format) {
  const allSheets = state.pro && format === 'xlsx' && state.workbook?.SheetNames.length > 1;
  if ((!state.rows.length && !allSheets) || !hasLibrary('XLSX')) return;
  try {
    const { rows } = protectedRows(state.pro ? state.rows.length : 20);
    let exported = rows.length;
    // Neutralización de fórmulas CSV, incluso tras espacios y caracteres de control.
    const csvSafe = value => /^[\s\u0000-\u001f]*[=+\-@]/.test(String(value)) || /^[\t\r\n]/.test(String(value)) ? `'${value}` : String(value);
    const matrix = [state.headers, ...rows];
    const output = XLSX.utils.aoa_to_sheet(format === 'csv' ? matrix.map(row => row.map(csvSafe)) : matrix);
    const base = state.fileName.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'datos';
    const name = `${base}_protegido${state.pro ? '' : '_20_filas'}.${format}`;
    if (format === 'csv') download(new Blob(['\uFEFF', XLSX.utils.sheet_to_csv(output)], { type: 'text/csv;charset=utf-8' }), name);
    else {
      const workbook = XLSX.utils.book_new();
      if (allSheets) {
        exported = 0;
        state.workbook.SheetNames.forEach((name, i) => {
          const { headers, rows: source } = sheetData(state.workbook.Sheets[name]);
          const clean = protectedRows(source.length, source, headers).rows;
          exported += clean.length;
          XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers, ...clean]), `Hoja ${i + 1}`);
        });
      } else XLSX.utils.book_append_sheet(workbook, output, 'Datos protegidos');
      download(new Blob([XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name);
    }
    notify(`${exported} filas protegidas exportadas. Revisa el archivo antes de compartirlo.`);
  } catch { notify('No se pudo exportar. Comprueba la memoria disponible y la carga de SheetJS.', true); }
}
$('csvDownload').addEventListener('click', () => exportData('csv'));
$('xlsxDownload').addEventListener('click', () => exportData('xlsx'));

// Solo se consulta Google DNS, con timeout; nunca se solicita una URL arbitraria del usuario.
function parseDomain(input) {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) throw new Error('Introduce un dominio público válido, sin espacios.');
  const explicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  const url = new URL(explicitScheme ? raw : `https://${raw}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) throw new Error('Usa un dominio o URL HTTP/HTTPS sin credenciales ni puerto.');
  const domain = url.hostname.replace(/\.$/, '').toLowerCase();
  if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain)) throw new Error('Introduce un dominio público, por ejemplo ejemplo.com. No se admiten direcciones IP.');
  return { domain, protocol: url.protocol, explicitScheme };
}
async function dnsQuery(name, type) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`https://dns.google/resolve?${new URLSearchParams({ name, type })}`, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Respuesta HTTP no válida');
    const data = await response.json();
    if (![0, 3].includes(data.Status)) throw new Error('DNS no concluyente');
    return { ok: true, status: data.Status, records: (data.Answer || []).filter(record => record.type === (type === 'MX' ? 15 : 16)).map(record => String(record.data)) };
  } catch { return { ok: false, records: [] }; }
  finally { clearTimeout(timeout); }
}
function txtValue(value) { return value.replace(/"\s*"/g, '').replace(/^"|"$/g, ''); }
function evaluateDns(parsed, txt, mx, dmarc) {
  const findings = [];
  let risk = 0;
  let unknown = 0;
  const add = (title, status, detail, recommendation, points = 0) => { findings.push({ title, status, detail, recommendation }); risk += points; };
  if (txt.ok && mx.ok && txt.status === 3 && mx.status === 3) {
    unknown++;
    add('Existencia del dominio', 'bad', 'DNS devuelve NXDOMAIN: no se encontró el dominio consultado.', 'Comprueba la escritura del dominio. No se asigna un puntaje final a un dominio inexistente.');
  }
  const spfRecords = txt.records.map(txtValue).filter(value => /^v=spf1(?:\s|$)/i.test(value));
  if (!txt.ok) { unknown++; add('SPF', 'info', 'Consulta DNS no disponible. No se puede determinar si existe SPF.', 'Reintenta la consulta y revisa el registro TXT de tu dominio.'); }
  else if (!spfRecords.length) add('SPF', 'bad', 'No se encontró un registro SPF.', 'Publica un único registro SPF que autorice solo a tus proveedores de correo.', 40);
  else if (spfRecords.length > 1) add('SPF', 'bad', 'Se encontraron varios registros SPF; esto produce errores de evaluación.', 'Consolida la política en un único registro SPF.', 40);
  else if (/(?:^|\s)\+?all(?:\s|$)/i.test(spfRecords[0])) add('SPF', 'bad', spfRecords[0], 'El mecanismo +all autoriza cualquier origen. Corrige la política con tu proveedor.', 40);
  else if (/(?:^|\s)-all(?:\s|$)/i.test(spfRecords[0])) add('SPF', 'good', spfRecords[0], 'Mantén actualizados los emisores. No se evalúan includes, sintaxis completa ni límites de consultas.');
  else add('SPF', 'warn', spfRecords[0], 'Revisa la política de cierre (~all, ?all o ausente) y los remitentes autorizados.', 20);
  const policies = dmarc.records.map(txtValue).filter(value => /^v=DMARC1(?:\s*;|$)/i.test(value));
  if (!dmarc.ok) { unknown++; add('DMARC', 'info', 'No se pudo consultar _dmarc.', 'Reintenta la consulta y revisa el TXT de _dmarc.'); }
  else if (policies.length !== 1) add('DMARC', 'bad', policies.length ? 'Existen múltiples políticas DMARC.' : 'No se encontró una política en el dominio exacto.', 'Publica un único TXT DMARC. Revisa también la política heredada del dominio organizacional; esta herramienta no calcula herencia.', 40);
  else {
    const policy = /(?:^|;)\s*p\s*=\s*(reject|quarantine|none)\s*(?:;|$)/i.exec(policies[0]);
    const pct = /(?:^|;)\s*pct\s*=\s*(\d+)\s*(?:;|$)/i.exec(policies[0]);
    const enforced = policy && policy[1].toLowerCase() !== 'none';
    const partial = pct && Number(pct[1]) < 100;
    const invalidPct = pct && Number(pct[1]) > 100;
    add('DMARC', enforced && !partial && !invalidPct ? 'good' : 'warn', policies[0], enforced ? 'Revisa alineación SPF/DKIM, cobertura pct y reportes DMARC; la presencia no prueba su eficacia.' : 'Valida sintaxis y emisores antes de pasar gradualmente a quarantine o reject.', enforced && !partial && !invalidPct ? 0 : 20);
  }
  if (!mx.ok) { unknown++; add('MX', 'info', 'Consulta MX no disponible.', 'Verifica el enrutamiento del correo con tu proveedor.'); }
  else if (mx.records.some(record => /^0\s+\.$/.test(record))) add('MX', 'info', 'Null MX: el dominio declara que no recibe correo.', 'Confirma que esta decisión sea intencional.');
  else if (!mx.records.length) add('MX', 'warn', 'No se encontraron registros MX.', 'Confirma si el dominio debe recibir correo. La ausencia no prueba por sí sola una vulnerabilidad.');
  else add('MX', 'good', mx.records.join(' · '), 'Verifica que todos los servidores MX pertenezcan a proveedores autorizados.');
  const http = parsed.protocol === 'http:';
  add('Estructura HTTPS', http ? 'bad' : 'info', http ? 'La URL ingresada usa HTTP.' : parsed.explicitScheme ? 'La URL ingresada usa HTTPS; conexión y certificado no comprobados.' : 'Se asumió HTTPS para el dominio ingresado; soporte real no comprobado.', 'Comprueba certificado, TLS y redirección HTTP → HTTPS en el navegador.', http ? 20 : 0);
  add('HSTS · CSP · X-Frame-Options', 'info', 'La consulta DNS no incluye cabeceras HTTP. Usa la auditoría Pro con consulta HTTPS o con cabeceras pegadas.', 'En DevTools → Network revisa Strict-Transport-Security, Content-Security-Policy y frame-ancestors o X-Frame-Options. Ajusta las políticas a tu aplicación.');
  add('Aviso de privacidad LOPDP', 'info', 'No se inspeccionó el aviso ni las prácticas del sitio. Sin conclusión de cumplimiento.', 'Revisa todos los contenidos aplicables del artículo 12 LOPDP con tu responsable de protección de datos: entre ellos, identidad y contacto, finalidades y base jurídica, conservación, destinatarios/transferencias y ejercicio de derechos. Lista orientativa, no exhaustiva.');
  return { ...parsed, findings, risk: Math.min(100, risk), unknown, date: new Date().toISOString() };
}
function renderScan(report) {
  const target = $('scanResults');
  target.replaceChildren();
  const row = element('div', undefined, 'score-row');
  const score = element('div', report.unknown ? '—' : String(report.risk), 'score');
  score.append(element('small', report.unknown ? 'INCOMPLETO' : '/ 100 RIESGO'));
  const description = element('div');
  description.append(element('h3', report.domain), element('p', report.unknown ? 'Evaluación incompleta: no se asigna puntaje final por consultas DNS fallidas o dominio no encontrado.' : `${report.risk >= 60 ? 'Riesgo alto' : report.risk >= 20 ? 'Riesgo moderado' : 'Pocas señales detectadas'} en los controles evaluados.`), element('p', 'Mayor puntaje = mayor riesgo observado. SPF: hasta 40; DMARC: hasta 40; HTTP explícito: 20. Cabeceras, TLS real y cumplimiento quedan fuera del puntaje.', 'muted'));
  row.append(score, description);
  target.append(row);
  report.findings.forEach(item => {
    const block = element('div', undefined, 'finding');
    const title = element('div', undefined, 'finding-title');
    title.append(element('span', ({ good: 'DETECTADO', bad: 'ATENCIÓN', warn: 'REVISAR', info: 'INFORMATIVO' })[item.status], `state ${item.status}`), element('span', item.title));
    block.append(title, element('p', item.detail), element('p', item.recommendation));
    target.append(block);
  });
}
$('scanForm').addEventListener('submit', async event => {
  event.preventDefault();
  let parsed;
  try { parsed = parseDomain($('domainInput').value); } catch (error) { notify(error.message, true); return; }
  state.scan = null;
  $('pdfDownload').disabled = $('pdfAttest').disabled = true;
  $('scanButton').disabled = true;
  $('scanButton').textContent = 'Consultando DNS…';
  $('scanResults').setAttribute('aria-busy', 'true');
  $('scanResults').replaceChildren(element('div', 'Consultando TXT, MX y DMARC…', 'empty-state'));
  try {
    const [txt, mx, dmarc] = await Promise.all([dnsQuery(parsed.domain, 'TXT'), dnsQuery(parsed.domain, 'MX'), dnsQuery(`_dmarc.${parsed.domain}`, 'TXT')]);
    state.scan = evaluateDns(parsed, txt, mx, dmarc);
    renderScan(state.scan);
    $('pdfDownload').disabled = $('pdfAttest').disabled = false;
  } catch { notify('No se pudo completar la evaluación. Vuelve a intentarlo.', true); }
  finally {
    $('scanButton').disabled = false;
    $('scanButton').textContent = 'Analizar dominio ↗';
    $('scanResults').removeAttribute('aria-busy');
  }
});
function executiveReport() {
  const { domain, date, unknown, risk, findings } = state.scan;
  const summary = unknown ? 'Puntaje DNS no disponible.' : `Puntaje de riesgo: ${risk}/100 (SPF, DMARC y esquema HTTP).`;
  const sections = [{ text: `${domain} | ${date} UTC\n${summary}` },
    ...findings.map(item => ({ title: item.title, text: `${item.detail}\n${item.recommendation}` }))];
  if (headerAudit?.domain === domain) sections.push({ title: 'Auditoría de cabeceras', text: headerAudit.text });
  return { filename: `Scannion_${domain}.pdf`, sections };
}

$('pdfDownload').addEventListener('click', () => {
  if (!state.scan || !requirePro()) return;
  const { filename, sections } = executiveReport();
  savePdf(filename, 'Informe ejecutivo de seguridad', sections);
});

$('pdfAttest').addEventListener('click', async () => {
  if (!state.scan || !requirePro()) return;
  const button = $('pdfAttest');
  const status = $('receiptIssueStatus');
  button.disabled = true;
  status.textContent = 'Emitiendo constancia…';
  try {
    const { filename, sections } = executiveReport();
    const pdf = buildPdf('Informe ejecutivo de seguridad', sections);
    if (!pdf) throw new Error('No se pudo preparar el PDF.');
    const file = pdf.output('blob');
    const receipt = await callPro('/v1/receipts', {
      method: 'POST', authenticated: true, body: { sha256: await pdfFingerprint(file) }
    });
    if (!/^[a-f0-9]{32}$/.test(receipt.id || '')) throw new Error('No se recibió un código válido.');
    download(file, filename);
    status.textContent = `Constancia de ${filename}: ${receipt.id}. Guarda este código junto con el PDF descargado.`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = !state.scan;
  }
});

let headerAudit;
let headerAuditToken = 0;
function auditHeaders(values, source) {
  const checks = [
    ['Strict-Transport-Security', value => /(?:^|;)\s*max-age\s*=\s*[1-9]\d*\s*(?:;|$)/i.test(value), 'Configura max-age positivo en HTTPS. Evalúa includeSubDomains por separado.'],
    ['Content-Security-Policy', value => /(?:^|;)\s*(?:default-src|script-src)\s+[^;]+/i.test(value), 'Define orígenes explícitos y revisa scripts, objetos y base-uri. Una directiva por sí sola no certifica la política.'],
    ['X-Frame-Options', value => /^(DENY|SAMEORIGIN)$/i.test(value.trim()) || /(?:^|;)\s*frame-ancestors\s+(?![^;]*\*)[^;]+/i.test(values.get('Content-Security-Policy') || ''), 'Usa DENY o SAMEORIGIN, o define frame-ancestors en CSP.']
  ];
  return [source, ...checks.map(([name, check, advice]) => {
    const value = values.get(name) || '';
    return `${name}: ${check(value) ? 'configuración básica detectada' : value ? 'requiere revisión' : 'no disponible en la evidencia'}${value ? ` (${value})` : ''}. ${advice}`;
  })].join('\n\n');
}
async function runHeaderAudit(manual) {
  if (!requirePro()) return;
  let domain;
  try { ({ domain } = parseDomain($('domainInput').value)); }
  catch { notify('Introduce primero el dominio al que corresponden las cabeceras.', true); return; }
  const token = ++headerAuditToken;
  const result = $('headerResults');
  headerAudit = null;
  result.textContent = 'Revisando cabeceras…';
  try {
    let headers, source;
    if (manual) {
      const headersMap = new Map();
      for (const line of $('manualHeaders').value.split(/\r?\n/)) {
        const match = /^(strict-transport-security|content-security-policy|x-frame-options):\s*(.+)$/i.exec(line);
        if (match) headersMap.set(match[1].toLowerCase(), match[2]);
      }
      if (!headersMap.size) throw new Error('Pega al menos una cabecera recomendada con el formato Nombre: valor.');
      headers = { get: name => headersMap.get(name.toLowerCase()) };
      source = 'Origen: cabeceras pegadas por el usuario.';
    } else {
      const response = await fetch(`https://${domain}/`, { method: 'HEAD', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`El servidor devolvió HTTP ${response.status}. Pega las cabeceras desde DevTools.`);
      headers = response.headers;
      source = 'Origen: respuesta HTTPS HEAD. CORS puede ocultar cabeceras presentes en el servidor.';
    }
    if (token !== headerAuditToken) return;
    headerAudit = { domain, text: auditHeaders(headers, source) };
    result.textContent = headerAudit.text;
  } catch (error) {
    if (token === headerAuditToken) result.textContent = error instanceof TypeError || error.name === 'TimeoutError'
      ? 'El navegador no pudo leer la respuesta HTTPS (CORS, TLS, redirección o red). Pega las cabeceras desde DevTools para auditarlas.'
      : error.message;
  }
}
$('auditHeaders').addEventListener('click', () => runHeaderAudit(false));
$('parseHeaders').addEventListener('click', () => runHeaderAudit(true));
$('domainInput').addEventListener('input', () => { headerAuditToken++; headerAudit = null; $('headerResults').textContent = ''; });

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
function invalidateIncident() { state.incident = null; $('incidentDownload').disabled = true; }
$('localText').addEventListener('input', () => { ++state.localToken; invalidateIncident(); $('localFileInfo').textContent = ''; });
$('analysisType').addEventListener('change', invalidateIncident);
$('localFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (!/\.(eml|txt|log)$/i.test(file.name)) return notify('Selecciona un .eml, .txt o .log.', true);
  const token = ++state.localToken;
  invalidateIncident();
  try {
    const text = await file.text();
    if (token !== state.localToken) return;
    $('localText').value = text;
    $('localFileInfo').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB · cargado en memoria.`;
    $('analysisType').value = /\.eml$/i.test(file.name) ? 'email' : 'auto';
    notify('Archivo cargado. Pulsa Analizar contenido.');
  } catch { notify('No se pudo leer el archivo como texto. Comprueba el formato y la memoria disponible.', true); }
});
$('clearLocal').addEventListener('click', () => {
  ++state.localToken;
  $('localText').value = '';
  $('localFileInfo').textContent = '';
  invalidateIncident();
  $('localResults').replaceChildren(element('div', 'Contenido eliminado de la herramienta.', 'empty-state'));
});
$('analyzeLocal').addEventListener('click', () => {
  invalidateIncident();
  const source = $('localText').value;
  if (!source.trim()) return notify('Pega contenido o abre un archivo primero.', true);
  try {
    const allLines = source.split(/\r?\n/);
    const lines = state.pro ? allLines : allLines.slice(0, 100);
    const text = lines.join('\n');
    const type = $('analysisType').value;
    const email = type === 'email' || (type === 'auto' && /^(?:Received|From|Return-Path|Authentication-Results|MIME-Version):/im.test(text));
    const report = email ? analyzeEmail(text) : analyzeLog(text);
    state.incident = { ...report, date: new Date().toISOString(), analyzedLines: lines.length, totalLines: allLines.length, truncated: lines.length < allLines.length };
    const target = $('localResults');
    target.replaceChildren(element('h3', report.kind), element('p', `${lines.length} de ${allLines.length} líneas analizadas.`, 'muted'));
    if (state.incident.truncated) target.append(element('p', 'Límite gratuito: solo se analizaron las primeras 100 líneas. El resto del archivo, incluidos cuerpos o partes MIME posteriores, no fue inspeccionado.', 'report-note'));
    target.append(element('pre', report.notes.join('\n'), 'report-lines'));
    $('incidentDownload').disabled = false;
    notify('Análisis local terminado.');
  } catch { notify('No se pudo analizar el contenido. Comprueba el formato y la memoria disponible.', true); }
});
$('incidentDownload').addEventListener('click', () => {
  if (!state.incident || !requirePro()) return;
  const report = state.incident;
  savePdf(`Scannion_incidentes_${report.date.slice(0, 10)}.pdf`, 'Reporte técnico de incidentes', [
    { title: report.kind, text: `${report.date} UTC | ${report.analyzedLines}/${report.totalLines} líneas. Puede contener datos sensibles.` },
    { text: report.notes.join('\n') }
  ]);
});
document.addEventListener('scannion:plan', () => {
  $('dataLimit').textContent = state.pro
    ? 'Pro: CSV de la hoja seleccionada o XLSX con todas las hojas y filas.'
    : 'Gratis: primeras 20 filas de la hoja seleccionada.';
  $('fakeMode').disabled = !state.pro;
  if (!state.pro) {
    document.querySelector('input[value="mask"]').checked = true;
    headerAuditToken++;
    headerAudit = null;
    $('headerResults').textContent = '';
  }
  $('localLimit').textContent = state.pro ? 'Pro: todas las líneas disponibles en memoria.' : 'Gratis: primeras 100 líneas.';
  invalidateIncident();
  $('localResults').replaceChildren(element('div', 'El reporte de incidentes aparecerá aquí.', 'empty-state'));
  if (state.workbook) renderPreview();
});
