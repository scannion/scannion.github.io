'use strict';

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
function protectedRows(limit, source, headers, mode) {
  const counts = { cedulas: 0, ruc: 0, correos: 0, telefonos: 0, nombres: 0, candidatos: 0 };
  const rows = source.slice(0, limit).map((row, i) => headers.map((header, j) => anonymizeCell(row[j], header, i, mode, counts)));
  return { rows, counts };
}
