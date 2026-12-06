// Homey Pro lokal API. Adresse og API-nøgle gemmes i Supabase Vault (se app.js) med en lokal kopi i localStorage,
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

  async function request(cfg, path, opts = {}) {
    const url = baseUrl(cfg.address) + path;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    let res;
    try {
      res = await fetch(url, {
        ...opts,
        signal: ctrl.signal,
        headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
      });
    } catch (e) {
      throw new Error(e.name === 'AbortError'
        ? 'Homey svarer ikke. Er skærmen på samme netværk som Homey?'
        : 'Kunne ikke nå Homey. Tjek IP-adressen, og at skærmen er på samme netværk.');
    } finally { clearTimeout(timer); }
    if (res.status === 401 || res.status === 403) throw new Error('API-nøglen blev afvist. Tjek at den har adgang til enheder.');
    if (!res.ok) throw new Error(`Homey svarede med fejl ${res.status}.`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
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

  window.Homey = { load, save, clear, baseUrl, getDevices, getZones, setCapability, getInsights };
})();
