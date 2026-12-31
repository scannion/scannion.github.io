'use strict';

self.onmessage = async ({ data: domain }) => {
  try {
    const hostnamePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
    if (typeof domain !== 'string' || domain.length > 253 || !hostnamePattern.test(domain)) {
      throw new Error('Introduce un dominio público válido.');
    }
    const response = await fetch(`https://${domain}/`, {
      method: 'HEAD', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`El servidor devolvió HTTP ${response.status}. Pega las cabeceras desde DevTools.`);
    const names = ['strict-transport-security', 'content-security-policy', 'x-frame-options'];
    self.postMessage({ values: names.map(name => [name, response.headers.get(name)]) });
  } catch (error) {
    self.postMessage({
      error: error instanceof TypeError || error.name === 'TimeoutError'
        ? 'El navegador no pudo leer la respuesta HTTPS (CORS, TLS, redirección o red). Pega las cabeceras desde DevTools para auditarlas.'
        : error.message
    });
  }
};
