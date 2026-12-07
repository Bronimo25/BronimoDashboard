// Homey Pro API, lokalt eller via Homeys cloud (connect.athom.com). Adresse, Homey-ID og API-nøgle gemmes i Supabase Vault (se app.js) med en lokal kopi i localStorage,
// aldrig i repoet. Se https://support.homey.app/hc/en-us/articles/8178797067292
(() => {
  'use strict';
  const KEY = 'bronimo.homey.v1';

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
  }
  function save(cfg) { localStorage.setItem(KEY, JSON.stringify(cfg)); }
  function clear() { localStorage.removeItem(KEY); }

  // "192.168.1.50" -> "https://192-168-1-50.homey.homeylocal.com". En fuld URL bruges som den er.
  function baseUrl(address) {
    const a = String(address || '').trim().replace(/\/+$/, '');
    if (!a) return '';
    if (/^https?:\/\//i.test(a)) return a;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) return `https://${a.replace(/\./g, '-')}.homey.homeylocal.com`;
    return `https://${a}`;
  }

  // Homeys cloud-relæ: "5f1a…" (Homey-ID / cloud ID) -> "https://5f1a….connect.athom.com". En fuld URL bruges som den er.
  function cloudUrl(cloudId) {
    const a = String(cloudId || '').trim().replace(/\/+$/, '');
    if (!a) return '';
    if (/^https?:\/\//i.test(a)) return a;
    if (/^[a-z0-9]+$/i.test(a)) return `https://${a}.connect.athom.com`;
    return `https://${a}`;
  }

  // Lokal forbindelse først, Homeys cloud som reserve (fx på mobilen hjemmefra).
  // Den rute, der sidst virkede, prøves først. Kører vi via cloud, prøves lokalt igen hvert 2. minut.
  let route = null; // 'local' | 'cloud' | null
  let preferred = 'local';
  let localRetryAt = 0;
  const LOCAL_RETRY_MS = 2 * 60 * 1000;

  class AuthError extends Error {}

  async function attempt(base, cfg, path, opts, timeoutMs, where) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(base + path, {
        ...opts,
        signal: ctrl.signal,
        headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
      });
    } catch (e) {
      const err = new Error(where === 'cloud'
        ? 'Kunne ikke nå Homey via cloud. Tjek Homey-ID, og at Homey er online.'
        : e.name === 'AbortError'
          ? 'Homey svarer ikke. Er skærmen på samme netværk som Homey?'
          : 'Kunne ikke nå Homey. Tjek IP-adressen, og at skærmen er på samme netværk.');
      err.network = true;
      throw err;
    } finally { clearTimeout(timer); }
    if (res.status === 401 || res.status === 403) throw new AuthError('API-nøglen blev afvist. Tjek at den har adgang til enheder.');
    if (!res.ok) throw new Error(`Homey svarede med fejl ${res.status}${where === 'cloud' ? ' (via cloud)' : ''}.`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async function request(cfg, path, opts = {}) {
    const local = baseUrl(cfg.address);
    const cloud = cloudUrl(cfg.cloudId);
    let order = [];
    if (local) order.push('local');
    if (cloud) order.push('cloud');
    if (!order.length) throw new Error('Homey er ikke sat op.');
    // Spring lokal over et stykke tid, når vi lige har måttet bruge cloud (sparer ventetid på mobilen).
    if (order.length === 2 && preferred === 'cloud' && Date.now() < localRetryAt) order = ['cloud', 'local'];
    let lastErr;
    for (const where of order) {
      const base = where === 'local' ? local : cloud;
      // Lokalt får kort tid, når der er en reserve: uden for hjemmet hænger kaldet ellers længe.
      const timeout = where === 'local' && cloud ? 3500 : where === 'cloud' ? 12000 : 8000;
      try {
        const data = await attempt(base, cfg, path, opts, timeout, where);
        if (route !== where) { route = where; window.dispatchEvent(new CustomEvent('homey-route', { detail: where })); }
        preferred = where;
        if (where === 'cloud') localRetryAt = Date.now() + LOCAL_RETRY_MS;
        return data;
      } catch (e) {
        lastErr = e;
        // En afvist nøgle eller en fejl fra selve Homey bliver ikke bedre af den anden vej; kun netværksfejl prøves igen.
        if (!e.network) throw e;
      }
    }
    route = null;
    if (order.length === 2) throw new Error('Kunne ikke nå Homey, hverken lokalt eller via cloud.');
    throw lastErr;
  }

  // Den rute, sidste vellykkede kald gik ad: 'local', 'cloud' eller null.
  const currentRoute = () => route;
  const resetRoute = () => { route = null; preferred = 'local'; localRetryAt = 0; };

  // Prøv at læse Homey-ID'et (cloud ID) fra Homey selv. Lykkes kun lokalt og hvis Homey oplyser det.
  async function detectCloudId(cfg) {
    if (!cfg.address) return '';
    try {
      const info = await attempt(baseUrl(cfg.address), cfg, '/api/manager/system/', {}, 5000, 'local');
      const id = info && (info.cloudId || info.homeyId);
      return typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id) ? id : '';
    } catch { return ''; }
  }

  const getDevices = (cfg) => request(cfg, '/api/manager/devices/device/');
  const getZones = (cfg) => request(cfg, '/api/manager/zones/zone/').catch(() => ({}));
  const setCapability = (cfg, deviceId, capability, value) =>
    request(cfg, `/api/manager/devices/device/${encodeURIComponent(deviceId)}/capability/${encodeURIComponent(capability)}`,
      { method: 'PUT', body: JSON.stringify({ value }) });

  // Historik (Insights) for en enheds capability, fx temperatur eller strøm de sidste 24 timer.
  // Kræver at API-nøglen må læse Insights; ellers fejler kaldet, og popuppen viser bare ingen graf.
  const getInsights = (cfg, deviceId, capability, resolution = 'last24Hours') =>
    request(cfg, `/api/manager/insights/log/homey:device:${encodeURIComponent(deviceId)}/${encodeURIComponent(capability)}/entry?resolution=${resolution}`);

  window.Homey = { load, save, clear, baseUrl, cloudUrl, currentRoute, resetRoute, detectCloudId, getDevices, getZones, setCapability, getInsights };
})();
