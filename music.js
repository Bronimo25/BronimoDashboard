// Underfanen 🎵 Musik på Smarthome (Runes ønske 13. dec): Sonos via Homey-appen "Sonos" (cloud).
// Nu spiller med cover, play/pause/skip, lydstyrke pr. rum, gruppering og jeres Sonos-favoritter/playlister.
// Søgning i Apple Music kan hverken Sonos' API eller Homey, så den går gennem Pi-tjenesten sonos-search
// (pi/sonos-search), som starter musikken lokalt på Sonos. Køkkenskærmen taler direkte med den (http://localhost:8768);
// telefoner og pc'er (også hjemmefra) søger selv i Apple Musics katalog (iTunes Search API) og beder Pi'en om at spille
// via Supabase (nøglen sonos_request i unifi_data, kun allowed_users; svaret kommer i sonos_result).
(() => {
  'use strict';
  const { $, esc, LOCALE } = window.Dash;
  const card = $('.card-home');
  const pane = $('#musicPane');
  if (!card || !pane || !window.Homey || !window.Homey.runDeviceAction) return; // ældre index.html/homey.js i cachen

  const PI = 'http://localhost:8768';
  const GROUP_KEY = 'bronimo.music.group';
  const TAB_KEY = 'bronimo.music.tab';
  const cfg = () => (window.Dash.homeyCfg ? window.Dash.homeyCfg() : null);
  const connected = () => !!(window.Dash.homeyDevices && window.Dash.homeyDevices());
  const capOf = (d, k) => (d.capabilitiesObj || {})[k];
  const val = (d, k) => { const c = capOf(d, k); return c ? c.value : undefined; };
  const isSonos = (d) => /com\.sonos/.test(String(d.driverId || d.driverUri || '')) || (capOf(d, 'sonos_group') && capOf(d, 'speaker_playing'));

  let shown = false;
  const live = {}; // id -> nyeste udgave af enheden (hentes oftere end resten af Homey, mens fanen er åben)
  let polledAt = 0;
  let favs = null; let lists = null; let listsAt = 0;
  let tab = localStorage.getItem(TAB_KEY) || 'fav';
  let selected = localStorage.getItem(GROUP_KEY) || '';
  let busy = '';
  let msg = '';
  let pi = { ok: null, at: 0 };
  const lastFav = {}; // gruppe-leder -> { name, image, at } som reserve-cover
  const art = new Map(); // nøgle -> url (blob eller https)
  const artColor = new Map(); // url -> [r,g,b]

  /* ---------- Eksempeldata, når Homey ikke er sat op ---------- */
  const DEMO = [
    { id: 'demo-alrum', name: 'Alrum', capabilitiesObj: { speaker_playing: { value: true }, speaker_track: { value: 'Stargazing' }, speaker_artist: { value: 'Kygo, Justin Jesso' }, speaker_album: { value: 'Golden Hour' }, speaker_duration: { value: 236 }, speaker_position: { value: 88 }, volume_set: { value: 0.28 }, volume_mute: { value: false }, speaker_shuffle: { value: true }, speaker_repeat: { value: 'none' }, sonos_group: { value: 'Alrum + 1' } } },
    { id: 'demo-stort', name: 'Stort Bad', capabilitiesObj: { speaker_playing: { value: true }, speaker_track: { value: 'Stargazing' }, speaker_artist: { value: 'Kygo, Justin Jesso' }, volume_set: { value: 0.36 }, volume_mute: { value: false }, sonos_group: { value: 'Alrum + 1' } } },
    { id: 'demo-lille', name: 'Lille Bad', capabilitiesObj: { speaker_playing: { value: false }, volume_set: { value: 0.11 }, volume_mute: { value: false }, sonos_group: { value: 'Lille Bad' } } },
    { id: 'demo-roam', name: 'Sonos Roam', capabilitiesObj: { speaker_playing: { value: false }, volume_set: { value: 0.33 }, volume_mute: { value: false }, sonos_group: { value: null }, measure_battery: { value: 100 } } },
  ];
  const DEMO_FAVS = ["Kygo's Sunset Sounds", 'Chill House', 'Børnemusik', 'Akustiske hits', 'Crooners and Christmas', 'Pure Spa', 'NOVA', 'Minisjang Musik', '2025']
    .map((name, i) => ({ id: String(i), name, description: i === 6 ? 'Radio' : 'Apple Music' }));

  const speakers = () => {
    const all = connected() ? Object.values(window.Dash.homeyDevices()).filter(isSonos) : DEMO;
    return all.map((d) => live[d.id] && live[d.id].at > (polledAt - 60000) ? live[d.id].d : d)
      .sort((a, b) => a.name.localeCompare(b.name, LOCALE));
  };

  // Grupper ud fra sonos_group (gruppens navn i Sonos). Uden gruppe (fx Roam i dvale) står højttaleren alene.
  function groups() {
    const map = new Map();
    for (const d of speakers()) {
      const g = val(d, 'sonos_group') || `solo:${d.id}`;
      if (!map.has(g)) map.set(g, []);
      map.get(g).push(d);
    }
    return [...map.entries()].map(([key, members]) => {
      // Lederen er den, hvis navn står først i gruppenavnet ("Alrum + 1"), ellers den der har et nummer på.
      const name = String(key).startsWith('solo:') ? '' : String(key);
      const leader = members.find((m) => name && name.startsWith(m.name)) || members.find((m) => val(m, 'speaker_track')) || members[0];
      return { key, members, leader, playing: members.some((m) => val(m, 'speaker_playing')) };
    });
  }
  const groupOf = (id) => groups().find((g) => g.members.some((m) => m.id === id));
  function current() {
    const gs = groups();
    return gs.find((g) => g.members.some((m) => m.id === selected)) || gs.find((g) => g.playing) || gs[0] || null;
  }

  /* ---------- Hjælpere ---------- */
  const ICON = {
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4.2" height="14" rx="1.3" fill="currentColor"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.3" fill="currentColor"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M5 6.2v11.6a.9.9 0 0 0 1.4.75L14.6 13a1.2 1.2 0 0 0 0-2L6.4 5.45A.9.9 0 0 0 5 6.2z" fill="currentColor"/><rect x="16.2" y="5" width="2.8" height="14" rx="1.2" fill="currentColor"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M19 6.2v11.6a.9.9 0 0 1-1.4.75L9.4 13a1.2 1.2 0 0 1 0-2l8.2-5.55A.9.9 0 0 1 19 6.2z" fill="currentColor"/><rect x="5" y="5" width="2.8" height="14" rx="1.2" fill="currentColor"/></svg>',
    shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg>',
    repeat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>',
    vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>',
    mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="m22 9-6 6M16 9l6 6"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  };
  const roomIcon = (name) => {
    const n = name.toLowerCase();
    if (/bad|toilet/.test(n)) return '🛁';
    if (/alrum|stue|living/.test(n)) return '🛋️';
    if (/køkken|kitchen/.test(n)) return '🍳';
    if (/sove|bed/.test(n)) return '🛏️';
    if (/roam|move|bærbar/.test(n)) return '🎒';
    if (/kontor|office/.test(n)) return '💻';
    if (/have|terrasse|udendørs|pool/.test(n)) return '🌿';
    if (/værelse|filippa|william/.test(n)) return '🧸';
    return '🔊';
  };
  const pct = (v) => Math.round((Number(v) || 0) * 100);
  const secs = (v) => { const n = Number(v) || 0; return n > 20000 ? n / 1000 : n; }; // nogle versioner melder ms
  const mmss = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const PALETTE = [['#f6c27a', '#e4574a', '#5b1c6b'], ['#9ad0c2', '#2f7d6d', '#123c3a'], ['#a7c7ff', '#5b6cff', '#1f2370'], ['#ffd86b', '#ff8a3d', '#8a2c0f'], ['#ff6fb1', '#6b2bd9', '#24104d'], ['#d8c3a5', '#8e6c4a', '#3b2a1b'], ['#4ec9e8', '#0b6c8a', '#053743']];
  const pal = (s) => PALETTE[hash(s) % PALETTE.length];
  const tileBg = (name) => { const p = pal(name); return `linear-gradient(135deg, ${p[0]}, ${p[1]} 55%, ${p[2]})`; };

  /* ---------- Cover ---------- */
  // Homey gemmer albumcoveret som et billede på enheden (images[].imageObj.url = /api/image/<id>).
  function coverPath(d) {
    const imgs = Array.isArray(d.images) ? d.images : Object.values(d.images || {});
    const im = imgs.find((i) => i && /album/i.test(i.id || '')) || imgs[0];
    const o = im && (im.imageObj || im);
    return o && o.url ? { url: o.url, key: `${o.url}|${o.lastUpdated || ''}|${val(d, 'speaker_track') || ''}` } : null;
  }
  const loadingArt = new Set();
  function coverFor(g) {
    const d = g.leader;
    const p = connected() ? coverPath(d) : null;
    if (p) {
      if (art.has(p.key)) return art.get(p.key);
      if (!loadingArt.has(p.key)) {
        loadingArt.add(p.key);
        window.Homey.getImage(cfg(), p.url).then((u) => { art.set(p.key, u || ''); loadingArt.delete(p.key); paint(); });
      }
    }
    // Reserve: iTunes-cover ud fra nummer og kunstner (via Pi'en), ellers den favorit, vi selv startede.
    const t = val(d, 'speaker_track'); const a = val(d, 'speaker_artist');
    if (t) {
      const k = `it|${t}|${a || ''}`;
      if (art.has(k)) { if (art.get(k)) return art.get(k); } else if (!loadingArt.has(k)) {
        loadingArt.add(k);
        itunesSearch(`${t} ${a || ''}`.trim(), 'song', 1)
          .then((r) => { const hit = r && r[0]; art.set(k, hit ? hit.artwork : ''); })
          .catch(() => art.set(k, '')).finally(() => { loadingArt.delete(k); paint(); });
      }
    }
    const lf = lastFav[d.id];
    if (lf && lf.image && Date.now() - lf.at < 6 * 3600000) return lf.image;
    return '';
  }
  // Baggrundsfarven i "Nu spiller" tages fra coveret (gennemsnit af et lille udsnit).
  function colorOf(url) {
    if (!url) return null;
    if (artColor.has(url)) return artColor.get(url);
    artColor.set(url, null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 12;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 12, 12);
        const px = x.getImageData(0, 0, 12, 12).data; let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
        artColor.set(url, [r / n, g / n, b / n].map(Math.round)); paint();
      } catch { /* billedet må ikke læses (CORS) */ }
    };
    img.src = url;
    return null;
  }
  // Gruppens farve i rum-listen tages fra coveret (gjort mættet nok til at kunne ses på hvidt)
  function accent([r, g, b]) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx - mn < 40) return '#e4574a'; // gråt cover: brug standardfarven
    const k = 200 / Math.max(mx, 1);
    return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
  }
  const shade = ([r, g, b], f) => `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;

  /* ---------- Pi-tjenesten (søgning) ---------- */
  async function piGet(path, opts) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
    try {
      const r = await fetch(PI + path, { ...opts, signal: ctrl.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Pi'en svarede ${r.status}`);
      return j;
    } finally { clearTimeout(t); }
  }
  // Apple Musics katalog direkte fra browseren (iTunes Search API med JSONP, ingen konto). Samme felter som Pi-tjenesten.
  let jsonpN = 0;
  function jsonp(path, params) {
    return new Promise((resolve, reject) => {
      const cb = `__muIt${Date.now()}${jsonpN++}`;
      const el = document.createElement('script');
      const done = (fn, v) => { delete window[cb]; el.remove(); clearTimeout(t); fn(v); };
      const t = setTimeout(() => done(reject, new Error('Apple Music svarer ikke')), 8000);
      window[cb] = (data) => done(resolve, data);
      el.onerror = () => done(reject, new Error('Apple Music svarer ikke'));
      el.src = `https://itunes.apple.com/${path}?${new URLSearchParams({ ...params, country: 'DK', callback: cb })}`;
      document.head.appendChild(el);
    });
  }
  const big = (u) => String(u || '').replace('100x100bb', '400x400bb');
  const albumOf = (r) => ({ kind: 'album', id: String(r.collectionId), name: r.collectionName || '', artist: r.artistName || '', artwork: big(r.artworkUrl100), year: (r.releaseDate || '').slice(0, 4) });
  async function itunesSearch(q, type = 'song', limit = 30) {
    const entity = { song: 'song', album: 'album', artist: 'musicArtist' }[type] || 'song';
    const d = await jsonp('search', { term: q, media: 'music', entity, limit });
    return (d.results || []).map((r) => {
      if (entity === 'song' && r.wrapperType === 'track') return { kind: 'song', id: String(r.trackId), name: r.trackName || '', artist: r.artistName || '', album: r.collectionName || '', albumId: String(r.collectionId || ''), artwork: big(r.artworkUrl100) };
      if (entity === 'album' && r.wrapperType === 'collection') return albumOf(r);
      if (entity === 'musicArtist' && r.wrapperType === 'artist') return { kind: 'artist', id: String(r.artistId), name: r.artistName || '', artist: r.primaryGenreName || '' };
      return null;
    }).filter(Boolean);
  }
  async function itunesArtist(id) {
    const d = await jsonp('lookup', { id, entity: 'album', limit: 50 });
    return (d.results || []).filter((r) => r.wrapperType === 'collection').map(albumOf).sort((a, b) => b.year.localeCompare(a.year));
  }
  // Afspilning fra telefon/pc: bed Pi'en om det via Supabase og vent på svaret (højst 15 sek.)
  async function relayPlay(req) {
    const sb = window.sb; if (!sb) throw new Error('Ikke logget ind');
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { error } = await sb.from('unifi_data').upsert({ key: 'sonos_request', data: { ...req, id_item: req.id, id, at: Date.now() } });
    if (error) throw new Error('Kunne ikke sende til Pi\'en');
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const { data } = await sb.from('unifi_data').select('data').eq('key', 'sonos_result').maybeSingle();
      const res = data && data.data;
      if (res && res.id === id) { if (res.ok) return res; throw new Error(res.error || 'Sonos afviste det'); }
    }
    throw new Error('Pi\'en svarede ikke. Kører sonos-search, og er den opdateret?');
  }
  async function checkPi() {
    if (Date.now() - pi.at < (pi.ok ? 5 * 60000 : 60000)) return;
    pi.at = Date.now();
    const was = pi.ok;
    try { await piGet('/health'); pi.ok = true; } catch { pi.ok = false; }
    if (was !== pi.ok) paint();
  }

  /* ---------- Data fra Homey ---------- */
  async function poll() {
    if (!connected()) return;
    const c = cfg();
    const ids = speakers().map((d) => d.id);
    const res = await Promise.all(ids.map((id) => window.Homey.getDevice(c, id).catch(() => null)));
    polledAt = Date.now();
    res.forEach((d) => { if (d) live[d.id] = { d, at: polledAt }; });
  }
  async function loadLists(force) {
    if (!force && favs && Date.now() - listsAt < 30 * 60000) return;
    listsAt = Date.now();
    if (!connected()) { favs = DEMO_FAVS; lists = []; return; }
    const d = speakers()[0]; if (!d) return;
    const c = cfg();
    const [f, l] = await Promise.all([
      window.Homey.deviceAutocomplete(c, d.id, 'cloud_play_sonos_favorite', 'favorite').catch(() => null),
      window.Homey.deviceAutocomplete(c, d.id, 'cloud_play_sonos_playlist', 'playlist').catch(() => null),
    ]);
    if (f) favs = f.sort((a, b) => a.name.localeCompare(b.name, LOCALE));
    if (l) lists = l.sort((a, b) => a.name.localeCompare(b.name, LOCALE));
    if (!f && !favs) favs = [];
    if (!l && !lists) lists = [];
  }

  /* ---------- Handlinger ---------- */
  function patch(d, cap, value) {
    const o = live[d.id] ? live[d.id].d : d;
    if (o.capabilitiesObj && o.capabilitiesObj[cap]) o.capabilitiesObj[cap].value = value;
    else if (o.capabilitiesObj) o.capabilitiesObj[cap] = { value };
    live[d.id] = { d: o, at: Date.now() };
  }
  async function act(label, fn, after = 1200) {
    busy = label; msg = ''; paint();
    try { if (connected()) await fn(); } catch (e) { msg = e.message || 'Det lykkedes ikke'; }
    busy = ''; paint();
    if (connected()) setTimeout(() => poll().then(paint), after);
  }
  const setCap = (d, cap, v) => { patch(d, cap, v); return window.Homey.setCapability(cfg(), d.id, cap, v); };
  const card_ = (d, id, args) => window.Homey.runDeviceAction(cfg(), d.id, id, args);

  function togglePlay(g) {
    const next = !g.playing;
    g.members.forEach((m) => patch(m, 'speaker_playing', next));
    act('play', () => setCap(g.leader, 'speaker_playing', next));
  }
  function skip(g, dir) { act(dir, () => setCap(g.leader, dir === 'next' ? 'speaker_next' : 'speaker_prev', true), 800); }
  function setShuffle(g) { const v = !val(g.leader, 'speaker_shuffle'); act('shuffle', () => setCap(g.leader, 'speaker_shuffle', v)); }
  function setRepeat(g) {
    const order = ['none', 'playlist', 'track'];
    const v = order[(order.indexOf(val(g.leader, 'speaker_repeat') || 'none') + 1) % 3];
    act('repeat', () => setCap(g.leader, 'speaker_repeat', v));
  }
  // Gruppens lydstyrke: alle rum flyttes lige meget (som i Sonos-appen).
  function setGroupVolume(g, target) {
    const avg = g.members.reduce((s, m) => s + (Number(val(m, 'volume_set')) || 0), 0) / g.members.length;
    const delta = target - avg;
    g.members.forEach((m) => patch(m, 'volume_set', Math.min(1, Math.max(0, (Number(val(m, 'volume_set')) || 0) + delta))));
    act('vol', () => (g.members.length > 1
      ? card_(g.leader, 'set_group_volume', { volume: Math.max(1, Math.round(target * 100)) })
        .catch(() => Promise.all(g.members.map((m) => window.Homey.setCapability(cfg(), m.id, 'volume_set', val(m, 'volume_set')))))
      : window.Homey.setCapability(cfg(), g.leader.id, 'volume_set', target)), 2500);
  }
  function setVolume(d, v) { act('vol', () => setCap(d, 'volume_set', v), 2500); }
  function toggleMute(d) { act('mute', () => setCap(d, 'volume_mute', !val(d, 'volume_mute'))); }

  // Flueben på et rum: med i den valgte gruppe eller ud af den.
  async function joinValue(d, g) {
    const opts = await window.Homey.deviceAutocomplete(cfg(), d.id, 'cloud_join_household_player', 'player');
    const want = g.leader.name.toLowerCase();
    return opts.find((o) => String(o.name).toLowerCase() === want) || opts.find((o) => String(o.name).toLowerCase().startsWith(want));
  }
  function toggleMember(d) {
    const g = current(); if (!g) return;
    if (g.members.some((m) => m.id === d.id)) {
      if (g.members.length === 1) return;
      act('group', async () => {
        await card_(d, 'cloud_leave_current_group', {});
        if (d.id === g.leader.id) { const other = g.members.find((m) => m.id !== d.id); selected = other.id; localStorage.setItem(GROUP_KEY, selected); }
      }, 2500);
    } else {
      act('group', async () => {
        const player = await joinValue(d, g);
        if (!player) throw new Error(`Fandt ikke ${g.leader.name} som gruppe i Sonos`);
        await card_(d, 'cloud_join_household_player', { player });
      }, 2500);
    }
  }
  function joinAll() {
    const g = current(); if (!g) return;
    const out = speakers().filter((d) => !g.members.some((m) => m.id === d.id));
    act('group', async () => {
      for (const d of out) { const player = await joinValue(d, g); if (player) await card_(d, 'cloud_join_household_player', { player }); }
    }, 3000);
  }
  function pauseAll() {
    const gs = groups().filter((g) => g.playing);
    gs.forEach((g) => g.members.forEach((m) => patch(m, 'speaker_playing', false)));
    act('pauseall', () => Promise.all(gs.map((g) => window.Homey.setCapability(cfg(), g.leader.id, 'speaker_playing', false))));
  }
  function muteAll() {
    const all = speakers(); const on = !all.every((d) => val(d, 'volume_mute'));
    all.forEach((d) => patch(d, 'volume_mute', on));
    act('muteall', () => Promise.all(all.map((d) => window.Homey.setCapability(cfg(), d.id, 'volume_mute', on))));
  }
  function playItem(kind, item) {
    const g = current(); if (!g) return;
    lastFav[g.leader.id] = { name: item.name, image: item.image || '', at: Date.now() };
    if (!connected()) { g.members.forEach((m) => { patch(m, 'speaker_playing', true); patch(m, 'speaker_track', item.name); patch(m, 'speaker_artist', item.description || ''); }); paint(); return; }
    act(`fav:${item.id}`, () => (kind === 'list'
      ? card_(g.leader, 'cloud_play_sonos_playlist', { playlist: item })
      : card_(g.leader, 'cloud_play_sonos_favorite', { favorite: item })), 1500);
  }

  /* ---------- Tegning ---------- */
  function progress(g) {
    const d = g.leader;
    const dur = secs(val(d, 'speaker_duration'));
    let pos = secs(val(d, 'speaker_position'));
    if (g.playing && live[d.id]) pos += (Date.now() - live[d.id].at) / 1000;
    if (dur) pos = Math.min(pos, dur);
    return { dur, pos };
  }
  function npHtml(g) {
    const d = g.leader;
    const track = val(d, 'speaker_track');
    const artist = val(d, 'speaker_artist');
    const album = val(d, 'speaker_album');
    const cover = coverFor(g);
    const col = colorOf(cover) || null;
    const bg = col ? `radial-gradient(circle at 30% 30%, ${shade(col, 1.15)}, ${shade(col, .62)} 55%, ${shade(col, .22)})` : 'radial-gradient(circle at 30% 30%, #e46a4a, #7a1f3d 55%, #1b1030)';
    pane.style.setProperty('--mu-acc', col ? accent(col) : '#e4574a');
    const { dur, pos } = progress(g);
    const names = g.members.map((m) => m.name).join(' + ');
    const avg = g.members.reduce((s, m) => s + (Number(val(m, 'volume_set')) || 0), 0) / g.members.length;
    const shuffle = val(d, 'speaker_shuffle'); const rep = val(d, 'speaker_repeat');
    return `<div class="mu-np${g.playing ? ' playing' : ''}" style="--np-bg:${bg}">
      <div class="mu-np-bg"${cover ? ` style="background-image:url('${esc(cover)}')"` : ''}></div>
      <div class="mu-np-lbl">${g.playing ? '<span class="mu-eq"><i></i><i></i><i></i></span> Spiller nu' : 'På pause'} · ${esc(names)}</div>
      <div class="mu-cover"${cover ? '' : ' style="background:linear-gradient(135deg, #f6c27a, #e4574a 45%, #5b1c6b)"'}>${cover ? `<img src="${esc(cover)}" alt="">` : track ? `<b class="mu-cover-txt">${esc(album || track)}</b>` : `<span class="mu-cover-note">${ICON.note}</span>`}</div>
      <div class="mu-title">${esc(track || (g.playing ? 'Ukendt nummer' : 'Intet spiller'))}</div>
      <div class="mu-artist">${esc([artist, album].filter(Boolean).join(' · ') || (track ? '' : 'Vælg en favorit til højre'))}</div>
      ${dur ? `<div class="mu-prog"><i style="width:${Math.min(100, (pos / dur) * 100)}%"></i></div><div class="mu-times"><span>${mmss(pos)}</span><span>${mmss(dur)}</span></div>` : '<div class="mu-prog-gap"></div>'}
      <div class="mu-ctl">
        <button type="button" class="mu-sm${shuffle ? ' on' : ''}" data-mu="shuffle" aria-label="Bland">${ICON.shuffle}</button>
        <button type="button" data-mu="prev" aria-label="Forrige">${ICON.prev}</button>
        <button type="button" class="mu-play" data-mu="play" aria-label="${g.playing ? 'Pause' : 'Afspil'}">${g.playing ? ICON.pause : ICON.play}</button>
        <button type="button" data-mu="next" aria-label="Næste">${ICON.next}</button>
        <button type="button" class="mu-sm${rep && rep !== 'none' ? ' on' : ''}" data-mu="repeat" aria-label="Gentag">${ICON.repeat}${rep === 'track' ? '<b>1</b>' : ''}</button>
      </div>
      <div class="mu-gvol">${ICON.vol}<input type="range" min="0" max="100" value="${pct(avg)}" style="--v:${pct(avg)}%" data-mu-gvol aria-label="Gruppens lydstyrke"><small>${pct(avg)}</small></div>
      <div class="mu-hint">${g.members.length > 1 ? 'Gruppens lydstyrke · hvert rum kan justeres for sig' : 'Lydstyrke'}</div>
    </div>`;
  }
  function roomsHtml(g) {
    const all = speakers();
    const out = all.filter((d) => !g || !g.members.some((m) => m.id === d.id));
    return `<div class="mu-col mu-rooms">
      <h3>Rum ${g && out.length ? '<button type="button" class="mu-link" data-mu="joinall">＋ Saml alle</button>' : ''}</h3>
      ${all.map((d) => {
        const inG = g && g.members.some((m) => m.id === d.id);
        const dg = groupOf(d.id);
        const playing = val(d, 'speaker_playing');
        const track = val(d, 'speaker_track');
        let sub = playing ? `▶ ${esc(track || 'Spiller')}${val(d, 'speaker_artist') ? ` · ${esc(val(d, 'speaker_artist'))}` : ''}` : 'Stille';
        if (dg && dg.members.length > 1 && dg.leader.id !== d.id) sub = `${playing ? '▶ ' : ''}Med ${esc(dg.leader.name)}`;
        const bat = val(d, 'measure_battery');
        if (bat != null) sub += ` · 🔋 ${Math.round(bat)} %`;
        const muted = val(d, 'volume_mute');
        return `<div class="mu-room${inG ? ' in' : ''}${playing ? ' playing' : ''}" data-room="${esc(d.id)}">
          <div class="mu-rtop">
            <button type="button" class="mu-rsel" data-mu="select" data-id="${esc(d.id)}"><span class="mu-rico">${roomIcon(d.name)}</span>
              <span class="mu-rtxt"><span class="mu-rname">${esc(d.name)}</span><span class="mu-rsub">${sub}</span></span></button>
            <button type="button" class="mu-chk" data-mu="member" data-id="${esc(d.id)}" aria-label="${inG ? 'Tag ud af gruppen' : 'Tilføj til gruppen'}">${inG ? '✓' : ''}</button>
          </div>
          <div class="mu-rvol"><button type="button" class="mu-mute${muted ? ' on' : ''}" data-mu="mute" data-id="${esc(d.id)}" aria-label="Slå lyd fra/til">${muted ? ICON.mute : ICON.vol}</button>
            <input type="range" min="0" max="100" value="${pct(val(d, 'volume_set'))}" style="--v:${pct(val(d, 'volume_set'))}%" data-mu-vol="${esc(d.id)}" aria-label="Lydstyrke ${esc(d.name)}"><small>${pct(val(d, 'volume_set'))}</small></div>
        </div>`;
      }).join('')}
      <div class="mu-all">
        <button type="button" class="pill-btn" data-mu="pauseall"${groups().some((x) => x.playing) ? '' : ' disabled'}>${ICON.pause} Pause alle</button>
        <button type="button" class="pill-btn" data-mu="muteall">${speakers().every((d) => val(d, 'volume_mute')) ? `${ICON.vol} Slå alle til` : `${ICON.mute} Slå alle fra`}</button>
      </div>
    </div>`;
  }
  function libHtml() {
    const items = tab === 'list' ? lists : favs;
    const tiles = items == null ? '<div class="mu-empty">Henter …</div>'
      : !items.length ? `<div class="mu-empty">${tab === 'list' ? 'Ingen Sonos-playlister. Gem en kø som playliste i Sonos-appen.' : 'Ingen favoritter. Tilføj dem med ♡ i Sonos-appen.'}</div>`
        : `<div class="mu-tiles">${items.map((it) => `<button type="button" class="mu-tile${busy === `fav:${it.id}` ? ' busy' : ''}" data-mu="fav" data-id="${esc(it.id)}">
            <span class="mu-art" style="${it.image ? `background-image:url('${esc(it.image)}')` : `background:${tileBg(it.name)}`}">${it.image ? '' : `<b>${esc(it.name)}</b>`}<span class="mu-tplay">${ICON.play}</span></span>
            <span class="mu-tname">${esc(it.name)}</span><span class="mu-tdesc">${esc(it.description || (tab === 'list' ? 'Sonos-playliste' : ''))}</span></button>`).join('')}</div>`;
    return `<div class="mu-col mu-lib">
      <button type="button" class="mu-search" data-mu="search">${ICON.search}<span>Søg i Apple Music …</span><small>sang · album · kunstner</small></button>
      <div class="mu-tabs"><button type="button" class="${tab === 'fav' ? 'on' : ''}" data-mu-tab="fav">⭐ Favoritter</button><button type="button" class="${tab === 'list' ? 'on' : ''}" data-mu-tab="list">📃 Playlister</button></div>
      ${tiles}
    </div>`;
  }

  let painted = '';
  let dragging = false;
  function paint() {
    if (!shown || dragging) return;
    const g = current();
    if (connected() && !speakers().length) {
      pane.innerHTML = '<div class="mu-empty mu-none">Fandt ingen Sonos-højttalere i Homey. Installér Homey-appen "Sonos" og log ind med jeres Sonos-konto.</div>';
      return;
    }
    const html = `<div class="mu-grid">${g ? npHtml(g) : '<div class="mu-np"></div>'}${roomsHtml(g)}${libHtml()}</div>${msg ? `<div class="mu-msg">${esc(msg)}</div>` : ''}${connected() ? '' : '<div class="placeholder-note">Eksempeldata · forbind Homey Pro under ⚙️</div>'}`;
    if (html === painted) return;
    painted = html;
    const scroll = pane.querySelector('.mu-lib') ? pane.querySelector('.mu-lib').scrollTop : 0;
    pane.innerHTML = html;
    if (pane.querySelector('.mu-lib')) pane.querySelector('.mu-lib').scrollTop = scroll;
  }

  /* ---------- Tryk ---------- */
  const byId = (id) => speakers().find((d) => d.id === id);
  pane.addEventListener('click', (e) => {
    const t = e.target.closest('[data-mu-tab]');
    if (t) { tab = t.dataset.muTab; localStorage.setItem(TAB_KEY, tab); paint(); return; }
    const b = e.target.closest('[data-mu]'); if (!b) return;
    const g = current();
    const d = b.dataset.id ? byId(b.dataset.id) : null;
    switch (b.dataset.mu) {
      case 'play': if (g) togglePlay(g); break;
      case 'next': case 'prev': if (g) skip(g, b.dataset.mu); break;
      case 'shuffle': if (g) setShuffle(g); break;
      case 'repeat': if (g) setRepeat(g); break;
      case 'select': if (d) { selected = d.id; localStorage.setItem(GROUP_KEY, selected); paint(); } break;
      case 'member': if (d) toggleMember(d); break;
      case 'mute': if (d) toggleMute(d); break;
      case 'joinall': joinAll(); break;
      case 'pauseall': pauseAll(); break;
      case 'muteall': muteAll(); break;
      case 'search': openSearch(); break;
      case 'fav': {
        const it = ((tab === 'list' ? lists : favs) || []).find((x) => String(x.id) === b.dataset.id);
        if (it) playItem(tab, it);
        break;
      }
      default:
    }
  });
  // Skydere: tegn ikke forfra mens fingeren er på, send først når den slippes
  pane.addEventListener('input', (e) => {
    const r = e.target.closest('input[type=range]'); if (!r) return;
    dragging = true;
    const s = r.parentElement.querySelector('small'); if (s) s.textContent = r.value;
    r.style.setProperty('--v', `${r.value}%`);
  });
  pane.addEventListener('change', (e) => {
    const r = e.target.closest('input[type=range]'); if (!r) return;
    dragging = false;
    const v = Number(r.value) / 100;
    if (r.dataset.muGvol != null) { const g = current(); if (g) setGroupVolume(g, v); return; }
    const d = byId(r.dataset.muVol); if (d) setVolume(d, v);
  });
  pane.addEventListener('pointerup', () => { if (dragging) setTimeout(() => { dragging = false; }, 400); });

  /* ---------- Søgning (Pi-tjenesten) ---------- */
  let dlg = null; let sType = 'song'; let sQ = ''; let sRes = null; let sMsg = ''; let sTimer = 0; let sPick = null;
  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'settings mu-sdlg';
    dlg.innerHTML = `<div class="settings-inner">
      <div class="card-head"><h2>🔍 Søg i Apple Music</h2><span class="mu-sroom" id="muSRoom"></span><button type="button" class="pill-btn" data-ms="close">Luk</button></div>
      <div class="mu-sbar"><input type="text" id="muSQ" placeholder="Sang, album eller kunstner" autocomplete="off" spellcheck="false">
        <div class="seg"><button type="button" class="seg-btn" data-ms-type="song">Sange</button><button type="button" class="seg-btn" data-ms-type="album">Album</button><button type="button" class="seg-btn" data-ms-type="artist">Kunstnere</button></div></div>
      <div class="mu-sres" id="muSRes"></div>
    </div>`;
    document.body.appendChild(dlg);
    const q = dlg.querySelector('#muSQ');
    q.addEventListener('input', () => { sQ = q.value; clearTimeout(sTimer); sTimer = setTimeout(runSearch, 450); });
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) { dlg.close(); return; }
      const ty = e.target.closest('[data-ms-type]');
      if (ty) { sType = ty.dataset.msType; sPick = null; drawSearch(); runSearch(); return; }
      const b = e.target.closest('[data-ms]'); if (!b) return;
      const act_ = b.dataset.ms;
      if (act_ === 'close') { dlg.close(); return; }
      const item = sRes && sRes.find((x) => String(x.id) === b.dataset.id);
      if (act_ === 'pick' && item) {
        if (item.kind === 'artist') { sType = 'album'; q.value = sQ = item.name; sPick = null; drawSearch(); runSearch(item.id); return; }
        sPick = sPick === item.id ? null : item.id; drawSearch(); return;
      }
      if (['now', 'next', 'queue'].includes(act_) && item) piPlay(item, act_);
    });
    return dlg;
  }
  function drawSearch() {
    const g = current();
    dlg.querySelector('#muSRoom').textContent = g ? `Spiller i ${g.members.map((m) => m.name).join(' + ')}` : '';
    dlg.querySelectorAll('[data-ms-type]').forEach((b) => b.classList.toggle('active', b.dataset.msType === sType));
    const box = dlg.querySelector('#muSRes');
    if (sMsg) { box.innerHTML = `<div class="mu-empty">${esc(sMsg)}</div>`; return; }
    if (!sRes) { box.innerHTML = '<div class="mu-empty">Skriv for at søge i hele Apple Music.</div>'; return; }
    if (!sRes.length) { box.innerHTML = '<div class="mu-empty">Ingen resultater.</div>'; return; }
    box.innerHTML = sRes.map((r) => `<div class="mu-hit${sPick === r.id ? ' open' : ''}">
      <button type="button" class="mu-hit-main" data-ms="pick" data-id="${esc(r.id)}">
        <span class="mu-hit-art${r.kind === 'artist' ? ' round' : ''}" style="${r.artwork ? `background-image:url('${esc(r.artwork)}')` : `background:${tileBg(r.name)}`}"></span>
        <span class="mu-hit-txt"><b>${esc(r.name)}</b><small>${esc([r.kind === 'album' ? 'Album' : r.kind === 'artist' ? 'Kunstner' : '', r.artist, r.album, r.year].filter(Boolean).join(' · '))}</small></span>
        ${r.kind === 'artist' ? '<span class="mu-hit-go">›</span>' : ''}
      </button>
      ${sPick === r.id ? `<div class="mu-hit-acts">
        <button type="button" class="pill-btn ib-go" data-ms="now" data-id="${esc(r.id)}">${ICON.play} Afspil nu</button>
        <button type="button" class="pill-btn" data-ms="next" data-id="${esc(r.id)}">Spil som næste</button>
        <button type="button" class="pill-btn" data-ms="queue" data-id="${esc(r.id)}">Føj til kø</button></div>` : ''}
    </div>`).join('');
  }
  let sSeq = 0;
  async function runSearch(artistId) {
    const q = sQ.trim();
    if (!q && !artistId) { sRes = null; sMsg = ''; drawSearch(); return; }
    const seq = ++sSeq;
    try {
      const r = pi.ok
        ? await piGet(artistId ? `/artist?id=${encodeURIComponent(artistId)}` : `/search?type=${sType}&q=${encodeURIComponent(q)}`)
        : { results: artistId ? await itunesArtist(artistId) : await itunesSearch(q, sType) };
      if (seq !== sSeq) return;
      sRes = r.results || []; sMsg = '';
    } catch (e) { if (seq !== sSeq) return; sRes = null; sMsg = `Søgningen svarer ikke: ${e.message}`; }
    drawSearch();
  }
  async function piPlay(item, mode) {
    const g = current(); if (!g) return;
    const box = dlg.querySelector('.mu-hit.open .mu-hit-acts');
    if (box) box.innerHTML = '<span class="mu-wait">Starter …</span>';
    try {
      const req = { room: g.leader.name, kind: item.kind, id: item.id, title: item.name, albumId: item.albumId || '', mode };
      if (pi.ok) await piGet('/play', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(req) });
      else await relayPlay(req);
      if (item.artwork) lastFav[g.leader.id] = { name: item.name, image: item.artwork, at: Date.now() };
      if (mode === 'now') { dlg.close(); setTimeout(() => poll().then(paint), 1500); }
      else { if (box) box.innerHTML = `<span class="mu-wait">✓ ${mode === 'next' ? 'Spiller som næste' : 'Lagt i køen'}</span>`; setTimeout(() => { sPick = null; drawSearch(); }, 1400); }
    } catch (e) {
      if (box) box.innerHTML = `<span class="mu-wait err">${esc(e.message)}</span>`;
    }
  }
  function openSearch() {
    ensureDialog(); sPick = null; drawSearch();
    dlg.showModal();
    const q = dlg.querySelector('#muSQ'); q.value = sQ; setTimeout(() => q.focus(), 50);
  }

  /* ---------- Opdatering ---------- */
  let timer = 0;
  async function loop() {
    clearTimeout(timer);
    if (!shown || document.hidden) return;
    await Promise.all([poll().catch(() => {}), loadLists().catch(() => {}), checkPi()]);
    paint();
    timer = setTimeout(loop, 4000);
  }
  // Fremdriftslinjen tæller selv videre mellem opdateringerne
  setInterval(() => {
    if (!shown || document.hidden) return;
    const g = current(); if (!g || !g.playing) return;
    const { dur, pos } = progress(g);
    const bar = pane.querySelector('.mu-prog i'); const t = pane.querySelector('.mu-times span');
    if (bar && dur) bar.style.width = `${Math.min(100, (pos / dur) * 100)}%`;
    if (t) t.textContent = mmss(pos);
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && shown) loop(); });
  window.addEventListener('homey-updated', () => { if (shown) { if (!favs) loadLists().then(paint); paint(); } });

  window.Music = {
    visible(on) {
      shown = !!on && $('main.grid').dataset.tab === 'smarthome';
      if (shown) { painted = ''; paint(); loop(); } else clearTimeout(timer);
    },
  };
  if (card.dataset.sub === 'music') window.Music.visible(true);
})();
