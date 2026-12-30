// The Clarity tag is loaded only after an explicit choice to enable analytics.
(() => {
    const button = document.getElementById('analyticsToggle');
    const status = document.getElementById('analyticsStatus');
    const key = 'scannion.analytics.info.v1';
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
