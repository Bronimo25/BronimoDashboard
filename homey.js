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
  // Nyere Homey-firmware vil have det fulde log-id (homey:device:<id>:<capability>) efter ejeren; ældre kun capability. Prøv nyt format først.
  const getInsights = (cfg, deviceId, capability, resolution = 'last24Hours') => {
    const owner = `homey:device:${encodeURIComponent(deviceId)}`, cap = encodeURIComponent(capability);
    const q = `/entry?resolution=${resolution}`;
    // Effekt (measure_power) logges af Homey som "energy_power".
    const ids = capability === 'measure_power' ? ['energy_power', cap] : [cap];
    const paths = [...ids.map((id) => `${owner}/${owner}:${id}`), `${owner}/${cap}`];
    return paths.reduce((p, path) => p.catch(() => request(cfg, `/api/manager/insights/log/${path}${q}`)), Promise.reject(new Error()));
  };

  // Vilkårlig Insights-log, fx Homeys vejr (owner 'homey:manager:weather', id 'homey:manager:weather:temperature') eller CPU-temperatur.
  const getLog = (cfg, ownerUri, logId, resolution = 'last24Hours') =>
    request(cfg, `/api/manager/insights/log/${ownerUri}/${logId}/entry?resolution=${resolution}`);

  // Homey Energi: dagsrapport med forbrug i kWh for hele dagen og pr. time, inkl. anslået forbrug fra enheder
  // uden egen måling (watt angivet i enhedens indstillinger). date = 'YYYY-MM-DD' (lokal dato).
  const getEnergyDay = (cfg, date) => request(cfg, `/api/manager/energy/report/day?date=${encodeURIComponent(date)}`);
  // Andre Homey Energi-kald, fx 'report/month?yearMonth=2026-12', 'price/electricity/dynamic?date=2026-12-10'
  // og 'price/electricity/dynamic/user-costs' (brugerens tillægsformel).
  const getEnergy = (cfg, path) => request(cfg, `/api/manager/energy/${path}`);

  // Kør et "Så"-kort fra en Homey-app direkte (uden at lave et flow), fx Roborock Cloud-appens "Rengør rum med en bestemt konfiguration".
  // Kortets præcise id varierer mellem Homey-versioner, så vi slår det op i listen over kort én gang. Kræver at API-nøglen har adgang til Flows.
  let actionCards = null;
  const pathPart = (s) => String(s).replace(/[^\w:.\-]/g, encodeURIComponent);
  async function runAppAction(cfg, appId, cardId, args) {
    const appUri = `homey:app:${appId}`;
    let uri = appUri;
    let id = `${appUri}:${cardId}`;
    try {
      if (!actionCards) actionCards = Object.values(await request(cfg, '/api/manager/flow/flowcardaction/') || {});
      const card = actionCards.find((c) => c && (c.id === id || ((c.uri === appUri || c.ownerUri === appUri) && (c.id === cardId || String(c.id).endsWith(`:${cardId}`)))));
      if (card) { uri = card.uri || card.ownerUri || appUri; id = card.id; }
    } catch (e) {
      if (e instanceof AuthError) { const err = new Error('API-nøglen må ikke køre Flow-kort. Lav en ny nøgle i Homey med adgang til Flows, og sæt den ind under ⚙️ Indstillinger.'); err.flowDenied = true; throw err; }
      // Ellers prøver vi bare med det forventede id.
    }
    try {
      return await request(cfg, `/api/manager/flow/flowcardaction/${pathPart(uri)}/${pathPart(id)}/run`, { method: 'POST', body: JSON.stringify({ args }) });
    } catch (e) {
      if (e instanceof AuthError) { const err = new Error('API-nøglen må ikke køre Flow-kort. Lav en ny nøgle i Homey med adgang til Flows, og sæt den ind under ⚙️ Indstillinger.'); err.flowDenied = true; throw err; }
      if (/fejl 404/.test(e.message)) { actionCards = null; const err = new Error(`Fandt ikke kortet "${cardId}" i Homey. Er appen opdateret?`); err.flowDenied = true; throw err; }
      throw e;
    }
  }

  // Kør et "Så"-kort på en bestemt enhed, fx Sonos-appens "Afspil en Sonos-favorit" (homey:device:<id>:cloud_play_sonos_favorite).
  // Nyere Homey vil have det fulde kort-id, ældre kun det korte; prøv begge.
  const devCard = (deviceId, cardId) => { const uri = `homey:device:${deviceId}`; return { uri, ids: [`${uri}:${cardId}`, cardId] }; };
  async function runDeviceAction(cfg, deviceId, cardId, args = {}) {
    const { uri, ids } = devCard(deviceId, cardId);
    let last;
    for (const id of ids) {
      try { return await request(cfg, `/api/manager/flow/flowcardaction/${pathPart(uri)}/${pathPart(id)}/run`, { method: 'POST', body: JSON.stringify({ args }) }); }
      catch (e) {
        if (e instanceof AuthError) throw new Error('API-nøglen må ikke køre Flow-kort. Lav en ny nøgle i Homey med adgang til Flows.');
        last = e; if (!/fejl 404/.test(e.message)) throw e;
      }
    }
    throw last;
  }
  // Værdierne i et autocomplete-felt på et enhedskort, fx Sonos-favoritterne (navn, beskrivelse, billede).
  async function deviceAutocomplete(cfg, deviceId, cardId, name, query = '') {
    const { uri, ids } = devCard(deviceId, cardId);
    let last;
    for (const id of ids) {
      try {
        const r = await request(cfg, `/api/manager/flow/flowcardaction/${pathPart(uri)}/${pathPart(id)}/autocomplete?name=${encodeURIComponent(name)}&query=${encodeURIComponent(query)}`);
        return Array.isArray(r) ? r : Object.values(r || {});
      } catch (e) { last = e; if (!/fejl 404/.test(e.message)) throw e; }
    }
    throw last;
  }
  // Et billede fra Homey (fx albumcover, /api/image/<id>) som blob-URL, hentet med nøglen.
  async function getImage(cfg, path) {
    if (/^https?:/i.test(path)) return path;
    const bases = [baseUrl(cfg.address), cloudUrl(cfg.cloudId)].filter(Boolean);
    if (route === 'cloud') bases.reverse();
    for (const b of bases) {
      try {
        const res = await fetch(b + path, { headers: { Authorization: `Bearer ${cfg.token}` } });
        if (res.ok) return URL.createObjectURL(await res.blob());
      } catch { /* prøv næste */ }
    }
    return '';
  }
  const getDevice = (cfg, id) => request(cfg, `/api/manager/devices/device/${encodeURIComponent(id)}`);

  // Rå kald til Homeys API (bruges af stemmeassistenten til flows).
  const api = (cfg, path, opts) => request(cfg, path, opts);

  window.Homey = { api, load, save, clear, baseUrl, cloudUrl, currentRoute, resetRoute, detectCloudId, getDevices, getZones, setCapability, getInsights, getLog, getEnergyDay, getEnergy, runAppAction, runDeviceAction, deviceAutocomplete, getImage, getDevice };
})();
