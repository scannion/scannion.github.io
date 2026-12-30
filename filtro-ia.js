/* The source, response and replacement map stay in this document's memory. */
'use strict';

const promptSource = document.getElementById('promptSource');
const promptProtected = document.getElementById('promptProtected');
const promptResponse = document.getElementById('promptResponse');
const promptRestored = document.getElementById('promptRestored');
const prepareStatus = document.getElementById('promptPrepareStatus');
const copyStatus = document.getElementById('promptCopyStatus');
const restoreStatus = document.getElementById('promptRestoreStatus');
const copyButton = document.getElementById('promptCopy');
const restoreButton = document.getElementById('promptRestore');
let marked = [];
let correspondence = new Map();

const patterns = [
    ['CORREO', /(?<![A-Z0-9.!#$%&'*+/=?^\x60{|}~-])[A-Z0-9.!#$%&'*+/=?^\x60{|}~-]{1,64}@[A-Z0-9](?:[A-Z0-9.-]{0,249}[A-Z0-9])?\.[A-Z]{2,63}(?![A-Z0-9-])/gi],
    ['TELEFONO', /(?<![\w+])(?:\+593[ \t().-]{0,6}(?:\(0\)[ \t.-]{0,6})?|0)(?:9(?:[ \t().-]{0,6}\d){8}|[2-7](?:[ \t().-]{0,6}\d){7})(?!\d)/g],
    ['IDENTIFICADOR', /(?<![\w])(?:\d{13}|\d{10})(?![\w])/g],
    ['MONTO', /(?:\bUSD[ \t]*|\$[ \t]*)\d+(?:[.,]\d+)*(?!\d)|\b\d+(?:[.,]\d+)*[ \t]+(?:USD|dólares)\b/gi],
];
const labelPattern = /\[SC_[A-F0-9]{16}_[A-Z]+_\d+\]/g;

function mergedRanges(text, manualRanges) {
    const ranges = [...manualRanges];
    for (const [type, pattern] of patterns) {
        for (const match of text.matchAll(pattern)) {
            ranges.push({ start: match.index, end: match.index + match[0].length, type });
        }
    }
    ranges.sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [];
    for (const current of ranges) {
        const previous = merged[merged.length - 1];
        if (previous && current.start < previous.end) {
            if (current.type === 'MANUAL' || current.end > previous.end) previous.type = 'DATO';
            previous.end = Math.max(previous.end, current.end);
        } else {
            merged.push({ ...current });
        }
    }
    return merged;
}

function protectPrompt(text, manualRanges) {
    // A fresh namespace prevents labels from an earlier draft matching the current map.
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(8)), value =>
        value.toString(16).padStart(2, '0')).join('').toUpperCase();
    const ranges = mergedRanges(text, manualRanges);
    const byValue = new Map();
    const labels = new Map();
    const chunks = [];
    let cursor = 0;
    for (const { start, end, type } of ranges) {
        const original = text.slice(start, end);
        let label = byValue.get(original);
        if (!label) {
            label = `[SC_${nonce}_${type}_${labels.size + 1}]`;
            byValue.set(original, label);
            labels.set(label, original);
        }
        chunks.push(text.slice(cursor, start), label);
        cursor = end;
    }
    chunks.push(text.slice(cursor));
    return { protectedText: chunks.join(''), labels, count: ranges.length };
}

function invalidatePreview() {
    promptProtected.value = '';
    copyButton.disabled = true;
    copyStatus.textContent = '';
}

promptSource.addEventListener('input', () => {
    marked = [];
    invalidatePreview();
    prepareStatus.textContent = 'El texto cambió. Revisa las selecciones manuales y genera etiquetas de nuevo.';
});
document.getElementById('promptMark').addEventListener('click', () => {
    const start = promptSource.selectionStart;
    const end = promptSource.selectionEnd;
    const source = promptSource.value;
    const selection = source.slice(start, end);
    if (!selection.trim()) {
        prepareStatus.textContent = 'Selecciona primero el fragmento que quieres proteger.';
        promptSource.focus();
        return;
    }
    const seen = new Set(marked.map(range => `${range.start}:${range.end}`));
    for (let index = source.indexOf(selection); index !== -1; index = source.indexOf(selection, index + selection.length)) {
        const finish = index + selection.length;
        if (!seen.has(`${index}:${finish}`)) {
            marked.push({ start: index, end: finish, type: 'MANUAL' });
        }
    }
    invalidatePreview();
    prepareStatus.textContent = `Selecciones manuales: ${marked.length}. Genera las etiquetas para ver el resultado.`;
});

document.getElementById('promptPrepare').addEventListener('click', () => {
    if (!promptSource.value.trim()) {
        prepareStatus.textContent = 'Pega el texto que quieres proteger.';
        return;
    }
    const result = protectPrompt(promptSource.value, marked);
    correspondence = result.labels;
    promptRestored.value = '';
    restoreStatus.textContent = '';
    restoreButton.disabled = !correspondence.size;
    if (!result.count) {
        invalidatePreview();
        prepareStatus.textContent = 'Sin coincidencias automáticas. Marca los fragmentos sensibles antes de copiar.';
        return;
    }
    promptProtected.value = result.protectedText;
    copyButton.disabled = false;
    prepareStatus.textContent = `Fragmentos sustituidos: ${result.count}. Revisa el texto antes de copiarlo.`;
});

copyButton.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(promptProtected.value);
        copyStatus.textContent = 'Texto protegido copiado al portapapeles.';
    } catch {
        promptProtected.focus();
        promptProtected.select();
        copyStatus.textContent = 'Texto seleccionado. Pulsa Ctrl+C o usa «Copiar» en tu dispositivo.';
    }
});

promptResponse.addEventListener('input', () => {
    promptRestored.value = '';
    restoreStatus.textContent = '';
});
restoreButton.addEventListener('click', () => {
    if (!promptResponse.value.trim()) {
        restoreStatus.textContent = 'Pega primero la respuesta de la IA.';
        return;
    }
    let restored = 0;
    promptRestored.value = promptResponse.value.replace(labelPattern, label => {
        if (!correspondence.has(label)) return label;
        restored++;
        return correspondence.get(label);
    });
    restoreStatus.textContent = restored
        ? `Etiquetas restauradas: ${restored}. Las etiquetas desconocidas quedan intactas.`
        : 'No se reconoció ninguna etiqueta de esta sesión. Comprueba si la IA modificó las etiquetas.';
});

function clearDraft() {
    correspondence.clear();
    marked = [];
    promptSource.value = promptResponse.value = promptRestored.value = '';
    invalidatePreview();
    restoreButton.disabled = true;
    restoreStatus.textContent = '';
    prepareStatus.textContent = '';
}
document.getElementById('promptClear').addEventListener('click', () => {
    clearDraft();
    restoreStatus.textContent = 'Sesión borrada.';
});
window.addEventListener('pagehide', clearDraft);
