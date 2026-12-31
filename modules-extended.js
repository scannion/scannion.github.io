/* Inspección de documentos, borradores legales, transparencia de certificados y claves locales. */
let metadataFile;
let metadataToken = 0;
let legalDraft;
$('metadataFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  const token = ++metadataToken;
  $('cancelMetadata').onclick?.();
  metadataFile = null;
  $('metadataClean').disabled = true;
  const output = $('metadataOutput');
  output.textContent = '';
  if (!file) return;
  try {
    if (file.size > 16 * 1024 * 1024 || !file.size) throw new Error('Selecciona un JPG, PNG o PDF de hasta 16 MiB.');
    const { lines } = await runLocalFileTask('cancelMetadata', { action: 'inspect', file });
    if (token !== metadataToken) return;
    metadataFile = file;
    output.textContent = [file.name, ...lines, ...(lines.length ? [] : ['Sin metadatos legibles en los campos inspeccionados.'])].join('\n');
    $('metadataClean').disabled = false;
  } catch (error) { if (token === metadataToken) output.textContent = error.message; }
});
$('metadataClean').addEventListener('click', async () => {
  if (!metadataFile || !requirePro()) return;
  const token = metadataToken;
  $('metadataClean').disabled = true;
  try {
    const { blob, kind } = await runLocalFileTask('cancelMetadata', { action: 'clean', file: metadataFile });
    if (token === metadataToken && requirePro()) download(blob, `Scannion_limpio.${kind === 'jpeg' ? 'jpg' : kind}`);
  } catch (error) {
    if (token === metadataToken) notify(error.message, true);
  } finally {
    if (token === metadataToken) $('metadataClean').disabled = false;
  }
});

function makeLegalDraft(data) {
  const value = key => String(data.get(key) || '').trim() || '[Completar antes de publicar]';
  const responsible = value('responsible'), contact = value('contact'), sector = value('sector');
  const categories = value('categories'), purposes = value('purposes'), basis = value('basis');
  const retention = value('retention'), recipients = value('recipients');
  const notice = [
    `Responsable: ${responsible}. Actividad: ${sector}. Domicilio, teléfono y correo: ${contact}.`,
    `Datos tratados: ${categories}. Finalidades: ${purposes}. Base de legitimación: ${basis}.`,
    `Conservación: ${retention}. Destinatarios o transferencias: ${recipients}.`,
    'Procedencia y base de datos: [indicar fuentes, si no se obtienen directamente, y existencia de la base].',
    'Transferencias: [identificar si son nacionales o internacionales, destinatarios, finalidad y garantías].',
    'Entrega de datos: [distinguir datos obligatorios y opcionales y explicar efectos de entregarlos, negarse o entregar datos inexactos].',
    `Derechos: puede solicitar acceso, rectificación y actualización, eliminación, oposición, suspensión y portabilidad cuando proceda. Puede retirar su consentimiento por ${contact}; el retiro no afecta tratamientos anteriores lícitos.`,
    `Solicitudes y reclamos: escriba a ${contact} o acuda a la Superintendencia de Protección de Datos Personales (www.spdp.gob.ec). [Completar canales y procedimiento].`,
    'Decisiones automatizadas y perfiles: [indicar si existen, sus consecuencias y cómo ejercer los derechos aplicables]. Delegado: [datos de contacto, cuando corresponda].',
    'Publicación: [fecha, versión y mecanismo para comunicar cambios].'
  ].join('\n\n');
  const consent = [
    `Yo, [nombre del titular o representante], declaro que ${responsible} me informó previamente sobre el tratamiento de ${categories}.`,
    `Autorizo de manera libre, específica, informada e inequívoca el tratamiento para: ${purposes}. [Añadir una selección independiente por cada finalidad opcional].`,
    `Destinatarios: ${recipients}. Conservación: ${retention}. Puedo retirar mi autorización o ejercer mis derechos por ${contact}.`,
    'Datos sensibles o de salud: [identificar categoría, finalidad, base y excepción aplicable; solicitar consentimiento explícito por separado cuando proceda].',
    'Firma o manifestación afirmativa: __________  Fecha: __________  Versión del aviso: __________'
  ].join('\n\n');
  const confidentiality = [
    `Acuerdo entre ${responsible} y [nombre de la persona empleada]. Se considera confidencial la información definida en [alcance], incluidos los datos personales a los que se acceda por razón de sus funciones.`,
    'Acceda solo a datos autorizados, use los canales asignados, proteja credenciales, evite copias no autorizadas y comunique de inmediato pérdidas, accesos o divulgaciones.',
    `Canal para incidentes: ${contact}. Al concluir la relación, devuelva los soportes y elimine copias conforme a las instrucciones y obligaciones de conservación.`,
    'Excepciones: información pública por causa lícita o divulgación exigida por ley. Vigencia, alcance posterior y consecuencias: [completar según el contrato y la normativa aplicable].',
    'Firma de las partes: __________  Fecha: __________'
  ].join('\n\n');
  return [{ title: 'Aviso de privacidad web', text: notice }, { title: 'Consentimiento informado', text: consent }, { title: 'Acuerdo de confidencialidad', text: confidentiality }];
}
$('legalForm').addEventListener('input', () => {
  legalDraft = null;
  $('legalOutput').textContent = '';
  $('legalText').disabled = $('legalPdf').disabled = true;
});
$('legalForm').addEventListener('submit', event => {
  event.preventDefault();
  legalDraft = makeLegalDraft(new FormData(event.currentTarget));
  renderLegal();
});
function renderLegal() {
  if (!legalDraft) return;
  $('legalOutput').textContent = (state.pro ? legalDraft : legalDraft.slice(0, 1))
    .map(section => `${section.title}\n\n${section.text}`).join('\n\n');
  $('legalText').disabled = $('legalPdf').disabled = false;
}
$('legalText').addEventListener('click', () => {
  if (!legalDraft || !requirePro()) return;
  download(new Blob([`BORRADORES PARA REVISIÓN\n\n${$('legalOutput').textContent}`], { type: 'text/plain;charset=utf-8' }), 'Scannion_LOPDP.txt');
});
$('legalPdf').addEventListener('click', () => {
  if (legalDraft && requirePro()) savePdf('Scannion_LOPDP.pdf', 'Borradores para revisión', legalDraft);
});

let ctInventory;
let ctToken = 0;
let ctFallbackUrl;
function ctEndpoint(domain) {
  return `https://crt.sh/?${new URLSearchParams({ q: `%.${domain}`, output: 'json' })}`;
}
function ctNames(entries, domain, now = Date.now()) {
  if (!Array.isArray(entries)) throw new Error('Se esperaba un arreglo JSON de crt.sh.');
  const all = new Set(), active = new Set();
  for (const record of entries) {
    // crt.sh devuelve las fechas sin zona. Su salida de certificados usa UTC.
    const utc = value => typeof value === 'string' ? Date.parse(value + (/Z$|[+-]\d\d:\d\d$/i.test(value) ? '' : 'Z')) : NaN;
    const notBefore = utc(record?.not_before), notAfter = utc(record?.not_after);
    for (const entry of String(record?.name_value || '').split(/\r?\n/)) {
      const host = entry.trim().toLowerCase().replace(/\.$/, '');
      if (!host.endsWith(`.${domain}`) || host.includes('*')) continue;
      try { if (parseDomain(host).domain !== host) continue; } catch { continue; }
      all.add(host);
      if (notBefore <= now && now < notAfter) active.add(host);
    }
  }
  return { domain, all: [...all].sort(), active: [...active].sort() };
}
function renderCt() {
  if (!ctInventory) return;
  const names = state.pro ? ctInventory.active : ctInventory.all.slice(0, 10);
  const summary = state.pro
    ? `${names.length} nombres únicos con un certificado vigente de ${ctInventory.all.length} observados.`
    : `${names.length} de ${ctInventory.all.length} nombres únicos observados (incluye registros históricos).`;
  $('ctOutput').textContent = [summary, ...names].join('\n');
  $('ctCsv').disabled = $('ctPdf').disabled = !names.length;
}
function resetCt() {
  ctInventory = null;
  $('ctCsv').disabled = $('ctPdf').disabled = true;
  $('ctOutput').textContent = '';
}
$('ctDomain').addEventListener('input', () => {
  ctToken++;
  resetCt();
  ctFallbackUrl = undefined;
  $('ctLink').hidden = true;
});
async function runCt(manual) {
  let domain;
  try { ({ domain } = parseDomain($('ctDomain').value)); } catch { notify('Introduce un dominio público válido.', true); return; }
  const token = ++ctToken;
  resetCt();
  const url = ctEndpoint(domain);
  ctFallbackUrl = url;
  $('ctLink').hidden = false;
  $('ctOutput').textContent = 'Procesando el inventario…';
  try {
    let entries;
    if (manual) entries = JSON.parse($('ctJson').value);
    else {
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Respuesta CT no disponible.');
      entries = await response.json();
    }
    if (token !== ctToken) return;
    ctInventory = ctNames(entries, domain);
    renderCt();
  } catch (error) {
    if (token !== ctToken) return;
    $('ctOutput').textContent = manual ? `JSON no válido: ${error.message}`
      : 'No se pudo leer crt.sh desde el navegador. Abre el enlace y pega el JSON de la consulta si el servicio responde.';
  }
}
// Keep the looked-up domain out of DOM links and analytics click URLs.
$('ctLink').addEventListener('click', () => {
  if (ctFallbackUrl) window.open(ctFallbackUrl, '_blank', 'noopener,noreferrer');
});
$('ctForm').addEventListener('submit', event => { event.preventDefault(); runCt(false); });
$('ctImport').addEventListener('click', () => runCt(true));
$('ctCsv').addEventListener('click', () => {
  if (!ctInventory || !requirePro()) return;
  download(new Blob([`subdominio\r\n${ctInventory.active.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' }), 'Scannion_subdominios.csv');
});
$('ctPdf').addEventListener('click', () => {
  if (ctInventory && requirePro()) savePdf('Scannion_subdominios.pdf', 'Inventario de certificados públicos', [
    { title: ctInventory.domain, text: ctInventory.active.join('\n') }
  ]);
});

// Selección uniforme por descarte: la entropía describe el generador, no una clave elegida a mano.
const passwordAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&*?';
const spanishWords = 'abrazo acero acorde agua aire aldea alerta alga altura amapola ancla arena aroma arroz atlas aurora aviso azul balcón bambú barco barro bosque brasa brisa brote burbuja caballo cacao caja calma camino campo canela canto capa casa cascada cedro cielo cifra cima ciruela claro clave cobre colina cometa coral costa cristal cuaderno cueva dado dardo delfín delta desierto dibujo disco duna eco espuma estrella faro fibra fiesta flor fondo forma fresco fruta fuego fuente gato gota grano gruta guardia guía haba hielo hoja huella humo isla jardín jarra juego kiwi lago lana lápiz laurel leche leña libro lima lino lirio lluvia lobo luna luz mapa mar marco marea martillo masa melón mesa metal miel mirlo mochila molino monte mora motor muelle muro naranja nido nieve nogal norte nube nudo oasis obra océano ola olivo onda orilla oro oso oveja palmera pan papel parque paso pausa perla perro pino pista piedra playa pluma polvo prado puente puerto pulso punto queso rama rana rayo red reloj remo reno ritmo roca rosa rueda ruta sal sauce sello selva senda sierra signo silbo sobre sol sombra sonido sur tabla tallo tarde taza tecla tela tiempo tigre tinta torre trigo trueno tulipán valle vapor vela verde verano verso viento vino vista volcán yate yema yuca zorro'.split(' ');
function randomIndex(size) {
  const draw = new Uint32Array(1);
  const bound = 2 ** 32 - (2 ** 32 % size);
  do { crypto.getRandomValues(draw); } while (draw[0] >= bound);
  return draw[0] % size;
}
function generateSecrets(mode, length, count) {
  const pool = mode === 'phrase' ? spanishWords : passwordAlphabet;
  return {
    bits: length * Math.log2(pool.length),
    values: Array.from({ length: count }, () =>
      Array.from({ length }, () => pool[randomIndex(pool.length)]).join(mode === 'phrase' ? '-' : ''))
  };
}
function estimateTime(bits, attempts = 1e10) {
  const seconds = 2 ** (bits - 1) / attempts;
  const years = seconds / 31557600;
  if (years >= 1) return `${years.toExponential(1)} años`;
  if (seconds >= 3600) return `${(seconds / 3600).toPrecision(2)} horas`;
  return seconds < 1 ? 'menos de un segundo' : `${seconds.toPrecision(2)} segundos`;
}
let temporarySecrets = [];
function refreshPasswordMode() {
  const phrase = $('passwordMode').value === 'phrase';
  const length = $('passwordLength');
  length.min = phrase ? 5 : 12;
  length.max = phrase ? 16 : 128;
  length.value = phrase ? 8 : 20;
  $('passwordLengthLabel').textContent = phrase ? 'Cantidad de palabras' : 'Cantidad de caracteres';
}
$('passwordMode').addEventListener('change', refreshPasswordMode);
$('passwordForm').addEventListener('submit', event => {
  event.preventDefault();
  const { bits, values } = generateSecrets($('passwordMode').value, $('passwordLength').valueAsNumber, 1);
  $('passwordOutput').value = values[0];
  $('passwordEstimate').textContent = `${bits.toFixed(1)} bits de entropía teórica. A 10¹⁰ intentos por segundo, tiempo medio idealizado: ${estimateTime(bits)}. El tiempo real depende del sistema que proteja la clave.`;
});
$('passwordEvaluate').addEventListener('click', () => {
  const value = $('passwordCandidate').value;
  if (!value) { $('passwordReview').textContent = 'Ingresa una contraseña de ejemplo.'; return; }
  const length = [...value].length;
  const notes = [`${length} caracteres.`];
  if (length < 15) notes.push('Considera al menos 15 caracteres si será el único factor.');
  if (/(.)\1{2,}|1234|abcd|qwerty|password|contrase(?:ñ|n)a/i.test(value)) notes.push('Contiene repeticiones o patrones previsibles.');
  notes.push('No podemos inferir la entropía ni el tiempo de adivinación de una clave escrita aquí.');
  $('passwordReview').textContent = notes.join(' ');
  $('passwordCandidate').value = '';
});
$('passwordBulk').addEventListener('click', () => {
  if (!requirePro() || !$('bulkCount').reportValidity() || !$('passwordLength').reportValidity()) return;
  temporarySecrets = generateSecrets($('passwordMode').value, $('passwordLength').valueAsNumber, $('bulkCount').valueAsNumber).values;
  $('bulkStatus').textContent = `${temporarySecrets.length} claves temporales generadas en memoria.`;
  $('bulkCsv').disabled = false;
});
$('bulkCsv').addEventListener('click', () => {
  if (!temporarySecrets.length || !requirePro()) return;
  const csv = temporarySecrets.map((secret, i) => `cuenta-${i + 1},${secret}`).join('\r\n');
  download(new Blob([`cuenta,clave_temporal\r\n${csv}\r\n`], { type: 'text/csv;charset=utf-8' }), 'Scannion_claves_temporales.csv');
  clearBulk();
});
function clearBulk() {
  temporarySecrets = [];
  $('bulkStatus').textContent = '';
  $('bulkCsv').disabled = true;
}
$('bulkCount').addEventListener('input', clearBulk);
$('passwordMode').addEventListener('change', clearBulk);
$('passwordLength').addEventListener('input', clearBulk);
// Self-assessment of operational controls. No identities or external lookups are required.
const identityControls = [
  ['identityFactor', 'Verificación basada en datos estáticos', 'Alta', 'Seguridad / Operaciones', 'Usa un factor adicional adecuado al riesgo. Una cédula, la fecha de nacimiento o datos familiares por sí solos no acreditan identidad.'],
  ['identityChannel', 'Sin confirmación por un canal independiente', 'Alta', 'Atención al cliente / Operaciones', 'Confirma solicitudes sensibles por un canal de contacto verificado con anterioridad. Evita usar únicamente el canal indicado en la propia solicitud.'],
  ['identityRecovery', 'Recuperación de cuentas sin comprobación adicional', 'Alta', 'Seguridad / Atención al cliente', 'Exige una comprobación adicional en los cambios del canal de recuperación y avisa al contacto previamente registrado.'],
  ['identityApproval', 'Sin doble aprobación de cambios o pagos de alto riesgo', 'Alta', 'Finanzas / Operaciones', 'Separa la solicitud y la aprobación. Confirma por un canal independiente los cambios de cuenta bancaria antes de ejecutar un pago.'],
  ['identityMinimal', 'Recolección o conservación de datos por revisar', 'Media', 'Privacidad / Responsable del proceso', 'Identifica qué datos son necesarios y define un plazo de conservación y un procedimiento de eliminación.'],
  ['identityIncident', 'Sin un procedimiento documentado para atender suplantaciones', 'Media', 'Seguridad / Responsable del proceso', 'Define quién recibe alertas, qué evidencia se conserva y cuándo se escala un caso. Ensaya el procedimiento con un caso ficticio.'],
];
let identityReport;
$('identityForm').addEventListener('input', () => {
  identityReport = undefined;
  $('identityPdf').disabled = true;
  $('identityStatus').textContent = 'Las respuestas cambiaron. Vuelve a evaluar los controles.';
  $('identityFindings').replaceChildren();
});
$('identityForm').addEventListener('submit', event => {
  event.preventDefault();
  const answers = new FormData(event.currentTarget);
  const findings = identityControls.flatMap(([key, title, priority, owner, action]) => {
    const answer = answers.get(key);
    return answer === 'yes' ? [] : [{ title, priority, owner, action, uncertain: answer !== 'no' }];
  });
  const absent = findings.filter(item => !item.uncertain).length;
  const summary = `${answers.get('area')}. Controles ausentes: ${absent}. Por verificar: ${findings.length - absent}.`;
  identityReport = { summary, findings };
  $('identityStatus').textContent = summary;
  $('identityFindings').replaceChildren(...findings.map(item => {
    const block = element('div', undefined, 'finding');
    const status = item.uncertain ? 'Por verificar' : `Prioridad ${item.priority.toLowerCase()}`;
    block.append(element('strong', `${status} · ${item.title}`),
      element('p', item.uncertain ? `Verifica si el control existe. Si falta: ${item.action}` : item.action));
    return block;
  }));
  $('identityPdf').disabled = false;
});
$('identityPdf').addEventListener('click', () => {
  if (!identityReport || !requirePro()) return;
  const sections = [{ text: `${identityReport.summary} Autoevaluación orientativa. Los hallazgos se basan en las respuestas del usuario.` }];
  for (const item of identityReport.findings) {
    const priority = item.uncertain ? 'Por verificar' : `Prioridad ${item.priority.toLowerCase()}`;
    const action = item.uncertain ? `Comprueba si el control existe. Si falta: ${item.action}` : item.action;
    sections.push({ title: `${priority} - ${item.title}`, text: `${action}\nResponsable sugerido: ${item.owner}.\nEvidencia: documenta la verificación o el cambio aplicado.` });
  }
  savePdf('Scannion_plan_antisuplantacion.pdf', 'Plan de acción contra suplantación', sections);
});

document.addEventListener('scannion:plan', () => {
  renderLegal();
  renderCt();
  if (!state.pro) clearBulk();
});
refreshPasswordMode();
updatePlan();
