/* Scannion: los documentos solo viven en memoria. No se ejecuta HTML ni fórmulas importadas. */
'use strict';
const $ = (id) => document.getElementById(id);
const PRO_API_URL = document.querySelector('meta[name="scannion-pro-api"]').content.replace(/\/$/, '');
let proSession;
let proTimer;
try {
    localStorage.removeItem('scannion.pro.activation.v2');
} catch { /* Las activaciones antiguas se ignoran aunque el almacenamiento esté bloqueado. */ }
const state = {
    pro: false,
    workbook: null,
    rows: [],
    headers: [],
    fileName: '',
    scan: null,
    incident: null,
    dataToken: 0,
    localToken: 0,
};
let notificationTimer;
function notify(message, error = false) {
    const box = $('notification');
    box.textContent = message;
    box.classList.toggle('error', error);
    box.hidden = false;
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => {
        box.hidden = true;
    }, 7000);
}
function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function hasLibrary(name) {
    if (window[name]) return true;
    notify(
        `No se pudo cargar ${name}. Comprueba tu conexión al CDN y vuelve a cargar la página.`,
        true
    );
    return false;
}
function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = filename;
    // A detached link keeps the filename out of page analytics and DOM snapshots.
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function openLicense() {
    $('licenseMessage').textContent = '';
    if (!$('licenseDialog').open) $('licenseDialog').showModal();
}
function requirePro() {
    if (state.pro && proSession?.expiresAt > Date.now()) return true;
    if (state.pro) endPro();
    openLicense();
    return false;
}
function updatePlan() {
    $('planBadge').textContent = state.pro ? 'PRO ACTIVO' : 'PLAN GRATUITO';
    $('licenseOpen').textContent = state.pro ? 'Gestionar Licencia Pro' : 'Activar Licencia Pro';
    $('licenseRemove').hidden = !state.pro;
    $('licenseRelease').hidden = !state.pro || !proSession?.browserBound;
    $('licenseValidity').hidden = !state.pro || !Number.isFinite(proSession?.licenseExpiresAt);
    if (!$('licenseValidity').hidden) {
        const expiry = new Date(proSession.licenseExpiresAt).toLocaleString('es-EC');
        $('licenseValidity').textContent = `Vigencia de esta licencia: hasta el ${expiry} (hora local).`;
    }
    $('buyLicense').hidden = state.pro || !$('buyLicense').hasAttribute('href');
    document.dispatchEvent(new Event('scannion:plan'));
}

function gumroadUrl(metaName) {
    try {
        const url = new URL(document.querySelector(`meta[name="${metaName}"]`).content);
        if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
            (url.hostname === 'gumroad.com' || url.hostname.endsWith('.gumroad.com')) &&
            /^\/l\/[^/]+/.test(url.pathname)) return url.href;
    } catch { /* El producto todavía no tiene un enlace de compra configurado. */ }
}

const purchaseUrl = gumroadUrl('scannion-pro-purchase');
if (purchaseUrl) {
    $('buyLicense').href = purchaseUrl;
    $('buyLicense').hidden = false;
}
for (const [plan, suffix] of [['pro30', '30'], ['pro6', '6']]) {
    const url = gumroadUrl(`scannion-pro-purchase-${plan}`);
    if (!url) continue;
    const link = $(`buyPro${suffix}`);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.hidden = false;
    $(`${plan}Pending`).hidden = true;
    $(`licensePlan${suffix}`).disabled = $(`licensePlan${suffix}`).hidden = false;
    $('licensePlanChoice').hidden = false;
}
if (!$('licensePlanChoice').hidden) {
    $('buyLicense').href = '#proPlans';
    $('buyLicense').removeAttribute('target');
    $('buyLicense').textContent = 'Ver planes Pro (desde $9)';
    $('buyLicense').hidden = false;
}

function registeredBrowserToken() {
    const key = 'scannion.pro.browser.v1';
    try {
        let token = localStorage.getItem(key);
        if (!/^[a-f0-9]{64}$/.test(token || '')) {
            token = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
            localStorage.setItem(key, token);
        }
        return token;
    } catch {
        throw new Error('Permite el almacenamiento local para vincular la licencia con este navegador.');
    }
}

$('licenseOpen').addEventListener('click', openLicense);
$('licenseClose').addEventListener('click', () => $('licenseDialog').close());

async function callPro(path, { body, authenticated = false, method = 'GET' } = {}) {
    if (!PRO_API_URL) throw new Error('El servicio Pro aún no está conectado.');
    const headers = new Headers();
    if (body) headers.set('Content-Type', 'application/json');
    if (authenticated && proSession) headers.set('Authorization', `Bearer ${proSession.token}`);
    let response;
    try {
        response = await fetch(PRO_API_URL + path, {
            method, headers, body: body ? JSON.stringify(body) : undefined,
            credentials: 'omit', cache: 'no-store', redirect: 'error',
            signal: AbortSignal.timeout(14000),
        });
    } catch {
        throw new Error('No se pudo conectar con el servicio Pro.');
    }
    if (response.status === 204) return;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        if (response.status === 401 && authenticated) endPro();
        throw new Error(data?.error || 'El servicio Pro no está disponible.');
    }
    if (!data) throw new Error('Respuesta Pro no válida.');
    return data;
}

function endPro() {
    clearTimeout(proTimer);
    proSession = undefined;
    state.pro = false;
    updatePlan();
}

$('licenseForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type=submit]');
    if (button.disabled) return;
    button.disabled = $('licenseRemove').disabled = $('licenseRelease').disabled = true;
    const input = $('licenseKey');
    const license = input.value.trim();
    input.value = '';
    $('licenseMessage').textContent = 'Verificando licencia…';
    try {
        const plan = $('licensePlan').value;
        const body = { license, plan };
        if (plan !== 'legacy') body.browserToken = registeredBrowserToken();
        const result = await callPro('/v1/activate', { method: 'POST', body });
        if (!/^[a-f0-9]{64}$/.test(result.token || '') || !Number.isFinite(result.expiresAt) ||
            result.expiresAt <= Date.now() || result.expiresAt - Date.now() > 9 * 60 * 60 * 1000) {
            throw new Error('No se recibió una sesión válida.');
        }
        clearTimeout(proTimer);
        proSession = result;
        proTimer = setTimeout(() => { endPro(); notify('Tu sesión Pro venció. Vuelve a activar la licencia.'); }, result.expiresAt - Date.now());
        state.pro = true;
        updatePlan();
        $('licenseDialog').close();
        notify('Licencia Pro activada para esta sesión.');
    } catch (error) {
        $('licenseMessage').textContent = error.message;
    } finally {
        button.disabled = $('licenseRemove').disabled = $('licenseRelease').disabled = false;
    }
});

$('licenseRemove').addEventListener('click', async () => {
    $('licenseRemove').disabled = $('licenseRelease').disabled = true;
    try {
        await callPro('/v1/logout', { method: 'POST', authenticated: true });
        notify('Sesión Pro cerrada.');
    } catch {
        notify('La sesión se cerró en este navegador. No se pudo confirmar el cierre en el servidor.');
    } finally {
        endPro();
        $('licenseRemove').disabled = $('licenseRelease').disabled = false;
        $('licenseDialog').close();
    }
});

$('licenseRelease').addEventListener('click', async () => {
    if (!proSession?.browserBound || !window.confirm('¿Liberar este navegador? Se cerrará la sesión y podrás activar el plan en otro navegador.')) return;
    $('licenseRemove').disabled = $('licenseRelease').disabled = true;
    try {
        await callPro('/v1/browser/release', { method: 'POST', authenticated: true });
        endPro();
        $('licenseDialog').close();
        notify('Navegador liberado. Ya puedes usar tu clave en otro navegador.');
    } catch (error) {
        $('licenseMessage').textContent = error.message;
    } finally {
        $('licenseRemove').disabled = $('licenseRelease').disabled = false;
    }
});

async function pdfFingerprint(blob) {
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

$('receiptVerifyForm').addEventListener('submit', async event => {
    event.preventDefault();
    const result = $('receiptVerifyStatus');
    const code = $('receiptCode').value.trim().toLowerCase();
    const file = $('receiptPdf').files[0];
    if (!/^[a-f0-9]{32}$/.test(code) || !file || file.size > 25 * 1024 * 1024) {
        result.textContent = 'Usa un código de 32 caracteres hexadecimales y un PDF de hasta 25 MB.';
        return;
    }
    const button = $('receiptVerifyButton');
    button.disabled = true;
    result.textContent = 'Verificando…';
    try {
        const receipt = await callPro(`/v1/receipts/${code}`);
        if (!/^[a-f0-9]{64}$/.test(receipt.sha256 || '') || !Number.isFinite(receipt.issuedAt)) {
            throw new Error('La constancia devuelta no es válida.');
        }
        const matches = await pdfFingerprint(file) === receipt.sha256;
        result.textContent = matches
            ? `El PDF coincide con la constancia emitida el ${new Date(receipt.issuedAt).toLocaleString('es-EC')}.`
            : 'El PDF no coincide con esta constancia.';
    } catch (error) {
        result.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});
const tabs = [...document.querySelectorAll('[role="tab"]')];
function selectTab(tab) {
    tabs.forEach((item) => {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', String(active));
        item.tabIndex = active ? 0 : -1;
        $(item.getAttribute('aria-controls')).hidden = !active;
    });
}
tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
        let next;
        if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
        if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = tabs.length - 1;
        if (next !== undefined) {
            event.preventDefault();
            selectTab(tabs[next]);
            tabs[next].focus();
        }
    });
});

// Exportación PDF compartida. Solo se escribe texto, sin enlaces activos ni HTML.
function buildPdf(title, sections) {
    if (!hasLibrary('jspdf')) return;
    try {
        const pdf = new window.jspdf.jsPDF();
        let y;
        const header = () => {
            pdf.setFillColor(13, 26, 38);
            pdf.rect(0, 0, 210, 30, 'F');
            pdf.setTextColor(83, 229, 187);
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(20);
            pdf.text('Scannion', 18, 20);
            pdf.setTextColor(39, 54, 70);
            y = 43;
        };
        const write = (text, size, style) => {
            const clean = String(text)
                .replace(/→/g, ' > ')
                .replace(/[–—]/g, '-')
                .replace(/[^\x20-\x7e\u00a0-\u00ff\n]/g, '?');
            pdf.setFont('helvetica', style);
            pdf.setFontSize(size);
            for (const line of pdf.splitTextToSize(clean, 174)) {
                if (y > 273) {
                    pdf.addPage();
                    header();
                    pdf.setFont('helvetica', style);
                    pdf.setFontSize(size);
                }
                pdf.text(line, 18, y);
                y += size * 0.5;
            }
            y += 4;
        };
        header();
        write(title, 18, 'bold');
        for (const section of sections) {
            if (section.title) write(section.title, 12, 'bold');
            write(section.text, 10, 'normal');
        }
        for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
            pdf.setPage(page);
            pdf.setFontSize(8);
            pdf.text(`Scannion | ${page}/${pdf.getNumberOfPages()}`, 18, 287);
        }
        return pdf;
    } catch {
        notify('No se pudo generar el PDF en este navegador.', true);
    }
}

function savePdf(filename, title, sections) {
    buildPdf(title, sections)?.save(filename);
}

$('openReceipts').addEventListener('click', () => {
    selectTab($('tab-web'));
    $('reportReceipts').open = true;
    $('receiptCode').focus();
});

$('frameworkLink').addEventListener('click', () => {
    const tab = $('tab-framework');
    selectTab(tab);
    tab.focus();
});

// The Clarity tag is loaded only after an explicit choice to enable analytics.
(() => {
    const button = $('analyticsToggle');
    const status = $('analyticsStatus');
    const key = 'scannion.analytics.v1';
    let enabled = false;
    let saved = false;

    function startClarity() {
        enabled = true;
        button.textContent = 'Desactivar analítica';
        status.textContent = 'Cargando Microsoft Clarity…';
        window.clarity = window.clarity || function () {
            (window.clarity.q = window.clarity.q || []).push(arguments);
        };
        window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
        const tag = document.createElement('script');
        tag.async = true;
        tag.src = 'https://www.clarity.ms/tag/100rdzy0ljz?ref=bwt';
        function onScriptEvent(event) {
            const script = event.target;
            const isSdk = script instanceof HTMLScriptElement &&
                script.src.startsWith('https://scripts.clarity.ms/');
            if (!isSdk && !(script === tag && event.type === 'error')) return;
            document.removeEventListener('load', onScriptEvent, true);
            document.removeEventListener('error', onScriptEvent, true);
            if (event.type === 'load') {
                status.textContent = 'Analítica activada.';
                return;
            }
            script.remove();
            tag.remove();
            delete window.clarity;
            enabled = false;
            try {
                if (saved) localStorage.removeItem(key);
                saved = false;
            } catch { /* La preferencia seguirá guardada si el navegador bloquea su eliminación. */ }
            button.textContent = 'Reintentar analítica';
            status.textContent = 'Clarity no se pudo cargar. El navegador, una extensión o la red pueden bloquearlo. Puedes seguir usando Scannion.';
        }
        document.addEventListener('load', onScriptEvent, true);
        document.addEventListener('error', onScriptEvent, true);
        document.head.append(tag);
    }

    try {
        saved = localStorage.getItem(key) === 'enabled';
        if (saved) startClarity();
    } catch { /* Sin almacenamiento, la preferencia se limita a la página actual. */ }

    button.disabled = false;
    button.addEventListener('click', () => {
        if (enabled) {
            try {
                if (saved) localStorage.removeItem(key);
            } catch {
                status.textContent = 'No se pudo borrar la preferencia. Cierra esta página para terminar la sesión.';
                return;
            }
            window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
            location.reload();
            return;
        }
        try {
            localStorage.setItem(key, 'enabled');
            saved = true;
        } catch { /* Solo esta página. */ }
        startClarity();
    });
})();
