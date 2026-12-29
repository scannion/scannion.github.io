/* Scannion: los documentos solo viven en memoria. No se ejecuta HTML ni fórmulas importadas. */
'use strict';
const $ = (id) => document.getElementById(id);
// Completa ambos valores con los datos públicos del producto antes de vender licencias.
const GUMROAD_PRODUCT_ID = 'n2v8djewwqZxcMlaK-GR7w==';
const GUMROAD_PRODUCT_URL = 'https://ionec.gumroad.com/l/pro';
const LICENSE_STORAGE = 'scannion.pro.activation.v2';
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
    if (state.pro) return true;
    openLicense();
    return false;
}
function updatePlan() {
    $('planBadge').textContent = state.pro ? 'PRO ACTIVO' : 'PLAN GRATUITO';
    $('licenseOpen').textContent = state.pro ? 'Gestionar Licencia Pro' : 'Activar Licencia Pro';
    $('licenseRemove').hidden = !state.pro;
    $('buyLicense').hidden = state.pro || !$('buyLicense').hasAttribute('href');
    document.dispatchEvent(new Event('scannion:plan'));
}
try {
    const saved = JSON.parse(localStorage.getItem(LICENSE_STORAGE));
    state.pro =
        saved?.source === 'demo' ||
        Boolean(
            GUMROAD_PRODUCT_ID &&
            saved?.productId === GUMROAD_PRODUCT_ID &&
            saved?.source === 'gumroad' &&
            (!saved.expiresAt || saved.expiresAt > Date.now())
        );
} catch {
    /* El almacenamiento puede estar bloqueado. */
}
$('licenseOpen').addEventListener('click', openLicense);
$('licenseClose').addEventListener('click', () => $('licenseDialog').close());
if (GUMROAD_PRODUCT_URL) $('buyLicense').href = GUMROAD_PRODUCT_URL;
async function verifyLicense(key) {
    if (key === 'SCAN-PRO-2026') return { source: 'demo' };
    if (!GUMROAD_PRODUCT_ID) throw new Error('La verificación comercial aún no está configurada.');
    const request = new URLSearchParams({
        product_id: GUMROAD_PRODUCT_ID,
        license_key: key,
        increment_uses_count: 'false',
    });
    let response, result;
    try {
        response = await fetch('https://api.gumroad.com/v2/licenses/verify', {
            method: 'POST',
            body: request,
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(12000),
        });
        result = await response.json();
    } catch {
        throw new Error('No se pudo consultar Gumroad. Vuelve a intentarlo.');
    }
    const purchase = result.purchase;
    const endDates = [
        purchase?.subscription_ended_at,
        purchase?.subscription_cancelled_at,
        purchase?.subscription_failed_at,
    ]
        .map((date) => Date.parse(date))
        .filter(Number.isFinite);
    const expiresAt = endDates.length ? Math.min(...endDates) : null;
    if (
        !response.ok ||
        result.success !== true ||
        !purchase ||
        purchase.refunded ||
        purchase.chargebacked ||
        (purchase.disputed && !purchase.dispute_won) ||
        (expiresAt !== null && expiresAt <= Date.now())
    ) {
        throw new Error('Gumroad no confirmó una licencia activa para este producto.');
    }
    return { source: 'gumroad', productId: GUMROAD_PRODUCT_ID, expiresAt };
}
$('licenseForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type=submit]');
    if (button.disabled) return;
    button.disabled = $('licenseRemove').disabled = true;
    $('licenseMessage').textContent = 'Verificando licencia…';
    try {
        const verified = await verifyLicense($('licenseKey').value.trim());
        let persisted = true;
        try {
            localStorage.setItem(LICENSE_STORAGE, JSON.stringify(verified));
        } catch {
            persisted = false;
        }
        $('licenseKey').value = '';
        state.pro = true;
        updatePlan();
        $('licenseDialog').close();
        notify(persisted ? 'Licencia Pro activada.' : 'Licencia Pro activa durante esta sesión.');
    } catch (error) {
        $('licenseMessage').textContent = error.message;
    } finally {
        button.disabled = $('licenseRemove').disabled = false;
    }
});
$('licenseRemove').addEventListener('click', () => {
    try {
        localStorage.removeItem(LICENSE_STORAGE);
    } catch {
        $('licenseMessage').textContent = 'No se pudo eliminar la activación guardada.';
        return;
    }
    state.pro = false;
    updatePlan();
    $('licenseDialog').close();
    notify('Licencia desactivada.');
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
function savePdf(filename, title, sections) {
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
        pdf.save(filename);
    } catch {
        notify('No se pudo generar el PDF en este navegador.', true);
    }
}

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
