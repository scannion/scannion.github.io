/* Anonimización, evaluación web y triaje local. */
function anonymizationMode() {
  return state.pro ? document.querySelector('input[name="anonMode"]:checked').value : 'mask';
}
function renderPreview() {
  const { rows, counts } = protectedRows(20, state.rows, state.headers, anonymizationMode());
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
  $('xlsxDownload').disabled = !state.rows.length && !(state.pro && state.sheets?.size > 1);
}
function selectSheet() {
  try {
    const { headers, rows } = state.sheets.get($('sheetSelect').value);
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
  const token = ++state.dataToken;
  $('cancelData').onclick?.();
  $('csvDownload').disabled = $('xlsxDownload').disabled = true;
  state.rows = [];
  state.sheets = null;
  $('sheetControls').hidden = true;
  $('dataPreview').replaceChildren(element('div', 'Leyendo archivo en memoria…', 'empty-state'));
  $('dataSummary').textContent = 'Procesando archivo…';
  try {
    if (!file.size || file.size > 8 * 1024 * 1024) throw new Error('Selecciona un CSV o XLSX de hasta 8 MiB.');
    const sheets = await runLocalFileTask('cancelData', { action: 'workbook', file });
    if (token !== state.dataToken) return;
    state.sheets = new Map(sheets.map(({ name, headers, rows }) => [name, { headers, rows }]));
    state.fileName = file.name;
    $('sheetSelect').replaceChildren(...sheets.map(({ name }) => {
      const option = element('option', name); option.value = name; return option;
    }));
    $('sheetControls').hidden = sheets.length < 2;
    $('fileInfo').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB · ${sheets.length} hoja(s). La exportación reconstruye los datos sin fórmulas, macros ni metadatos del original.`;
    selectSheet();
  } catch (error) {
    if (token !== state.dataToken) return;
    state.sheets = null;
    $('dataSummary').textContent = 'No se pudo abrir el archivo.';
    $('dataPreview').replaceChildren(element('div', 'Comprueba que sea un CSV o XLSX válido y que haya memoria disponible.', 'empty-state'));
    notify(error.message, true);
  }
}
$('dataFile').addEventListener('change', event => { loadData(event.target.files[0]); event.target.value = ''; });
$('sheetSelect').addEventListener('change', selectSheet);
document.querySelectorAll('[name="anonMode"]').forEach(input => input.addEventListener('change', () => { if (state.sheets) renderPreview(); }));
['dragenter', 'dragover'].forEach(name => $('dataDrop').addEventListener(name, event => { event.preventDefault(); $('dataDrop').classList.add('dragging'); }));
['dragleave', 'drop'].forEach(name => $('dataDrop').addEventListener(name, event => { event.preventDefault(); $('dataDrop').classList.remove('dragging'); }));
$('dataDrop').addEventListener('drop', event => loadData(event.dataTransfer.files[0]));
async function exportData(format) {
  const pro = state.pro;
  const allSheets = pro && format === 'xlsx' && state.sheets?.size > 1;
  if (!state.rows.length && !allSheets) return;
  const token = state.dataToken;
  const sheets = allSheets ? [...state.sheets.values()] : [{
    headers: state.headers, rows: pro ? state.rows : state.rows.slice(0, 20)
  }];
  const base = state.fileName.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'datos';
  $('csvDownload').disabled = $('xlsxDownload').disabled = true;
  try {
    const { blob, count } = await runLocalFileTask('cancelData', { action: 'export', sheets, format, mode: anonymizationMode() });
    if (token !== state.dataToken || (pro && !requirePro())) return;
    download(blob, `${base}_protegido${pro ? '' : '_20_filas'}.${format}`);
    notify(`${count} filas protegidas exportadas. Revisa el archivo antes de compartirlo.`);
  } catch (error) {
    if (token === state.dataToken) notify(error.message, true);
  } finally {
    if (token === state.dataToken && state.sheets) renderPreview();
  }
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
function fetchAuditHeaders(domain) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('https-audit.worker.js?v=isolated-https');
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error('La consulta HTTPS tardó demasiado. Pega las cabeceras desde DevTools.'));
    }, 12000);
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(new Map(data.values));
    };
    worker.onerror = event => {
      event.preventDefault();
      clearTimeout(timer);
      worker.terminate();
      reject(new Error('No se pudo iniciar la consulta HTTPS. Pega las cabeceras desde DevTools.'));
    };
    worker.postMessage(domain);
  });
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
      headers = await fetchAuditHeaders(domain);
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

function invalidateIncident() { state.incident = null; $('incidentDownload').disabled = true; }
function cancelIncidentTask() {
  ++state.localToken;
  $('cancelLocal').onclick?.();
  invalidateIncident();
}
$('localText').addEventListener('input', () => { cancelIncidentTask(); $('localFileInfo').textContent = ''; });
$('analysisType').addEventListener('change', cancelIncidentTask);
$('localFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (!/\.(eml|txt|log)$/i.test(file.name)) return notify('Selecciona un .eml, .txt o .log.', true);
  cancelIncidentTask();
  const token = state.localToken;
  try {
    if (!file.size || file.size > 4 * 1024 * 1024) throw new Error('Selecciona un archivo de correo o log de hasta 4 MiB.');
    const text = await runLocalFileTask('cancelLocal', { action: 'readText', file });
    if (token !== state.localToken) return;
    $('localText').value = text;
    $('localFileInfo').textContent = `${file.name} · ${(file.size / 1024).toFixed(1)} KB · cargado en memoria.`;
    $('analysisType').value = /\.eml$/i.test(file.name) ? 'email' : 'auto';
    notify('Archivo cargado. Pulsa Analizar contenido.');
  } catch (error) { if (token === state.localToken) notify(error.message, true); }
});
$('clearLocal').addEventListener('click', () => {
  cancelIncidentTask();
  $('localText').value = '';
  $('localFileInfo').textContent = '';
  $('localResults').replaceChildren(element('div', 'Contenido eliminado de la herramienta.', 'empty-state'));
});
$('analyzeLocal').addEventListener('click', async () => {
  cancelIncidentTask();
  const token = state.localToken;
  const text = $('localText').value;
  if (!text.trim()) return notify('Pega contenido o abre un archivo primero.', true);
  try {
    const report = await runLocalFileTask('cancelLocal', { action: 'analyze', text, type: $('analysisType').value, pro: state.pro });
    if (token !== state.localToken) return;
    state.incident = { ...report, date: new Date().toISOString() };
    const target = $('localResults');
    target.replaceChildren(element('h3', report.kind), element('p', `${report.analyzedLines} de ${report.totalLines} líneas analizadas.`, 'muted'));
    if (report.truncated) target.append(element('p', 'Límite gratuito: solo se analizaron las primeras 100 líneas. El resto del archivo, incluidos cuerpos o partes MIME posteriores, no fue inspeccionado.', 'report-note'));
    target.append(element('pre', report.notes.join('\n'), 'report-lines'));
    $('incidentDownload').disabled = false;
    notify('Análisis local terminado.');
  } catch (error) { if (token === state.localToken) notify(error.message, true); }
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
  cancelIncidentTask();
  $('localResults').replaceChildren(element('div', 'El reporte de incidentes aparecerá aquí.', 'empty-state'));
  if (state.sheets) renderPreview();
});
