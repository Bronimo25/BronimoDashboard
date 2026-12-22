// Login-side foran hele dashboardet. Bruger samme Supabase-login som familiens andre apps;
// kun e-mails i allowed_users får adgang. Sessionen huskes i browseren og fornyes automatisk.
(() => {
  'use strict';
  const { $ } = window.Dash;
  const cfg = window.DASHBOARD_CONFIG || {};
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'bronimo.home.auth', experimental: { passkey: true } },
  });
  window.sb = sb;

  const listeners = [];
  let current = null; // { user, displayName }
  window.Auth = {
    onReady(fn) { listeners.push(fn); if (current) fn(current); },
    get user() { return current; },
    async signOut() { await sb.auth.signOut({ scope: 'local' }); location.reload(); },
  };

  const overlay = $('#login');
  const msg = (t) => { $('#loginMsg').textContent = t || ''; };

  // Uden internet vises dashboardet med det, der er gemt på skærmen (kalenderen, Homey på hjemmenettet), hvis kontoen
  // sidst var godkendt her. Intet hentes fra Supabase, før adgangen er bekræftet; så starter resten af sig selv.
  const OK_KEY = 'bronimo.home.ok';
  const known = (id) => { try { const k = localStorage.getItem(OK_KEY); return !!k && (!id || k === id); } catch { return false; } };
  const remember = (id) => { try { if (id) localStorage.setItem(OK_KEY, id); else localStorage.removeItem(OK_KEY); } catch { /* fuld */ } };
  function offline(on) {
    let el = $('#offline');
    if (on && !el) {
      el = document.createElement('div');
      el.id = 'offline'; el.className = 'offline'; el.setAttribute('role', 'status');
      el.textContent = '📡 Ingen forbindelse · viser gemte aftaler';
      document.body.appendChild(el);
    }
    if (el) el.hidden = !on;
    if (on) { overlay.hidden = true; document.body.classList.remove('locked'); }
  }

  // Ingen forbindelse ved opstart (fx Pi'en er klar før nettet): prøv igen efter 5, 10, 20 … højst 60 sekunder
  let retryTimer = null; let retries = 0;
  function retryLater(id) {
    if (known(id)) offline(true);
    else {
      overlay.hidden = false;
      document.body.classList.add('locked');
      msg('Ingen forbindelse. Prøver igen om lidt…');
    }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(resume, Math.min(60, 5 * 2 ** retries) * 1000);
    retries += 1;
  }
  async function resume() {
    if (current) return;
    // Et udløbet login prøves fornyet i op til et halvt minut uden net: vent ikke så længe med en tom skærm
    const slow = setTimeout(() => { if (!current && known()) offline(true); }, 4000);
    const { data, error } = await sb.auth.getSession().catch((e) => ({ data: { session: null }, error: e }));
    clearTimeout(slow);
    // Er tokenet udløbet, og kan det ikke fornyes uden net, ligger loginet stadig gemt
    if (!data.session && error && error.name === 'AuthRetryableFetchError') { retryLater(); return; }
    accept(data.session);
  }
  window.addEventListener('online', () => { if (retries && !current) resume(); });

  async function accept(session) {
    if (!session) { offline(false); remember(null); overlay.hidden = false; document.body.classList.add('locked'); return; }
    clearTimeout(retryTimer);
    const { data: allowed, error } = await sb.rpc('is_allowed_user');
    if (error) { retryLater(session.user.id); return; } // net- eller serverfejl siger intet om adgangen: behold login
    retries = 0;
    offline(false);
    remember(allowed === true ? session.user.id : null);
    if (allowed !== true) {
      await sb.auth.signOut({ scope: 'local' });
      overlay.hidden = false;
      document.body.classList.add('locked');
      msg('Den konto har ikke adgang til dashboardet.');
      return;
    }
    const { data: name } = await sb.rpc('my_display_name');
    const first = !current;
    current = { user: session.user, displayName: name || session.user.email };
    msg('');
    overlay.hidden = true;
    document.body.classList.remove('locked');
    if (first) listeners.forEach((fn) => fn(current));
    if (first && window.BronimoPasskey) window.BronimoPasskey.offer(sb);
    if (first && window.BronimoSettings) window.BronimoSettings.init(sb); // temaet følger brugeren på tværs af apps
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg('Logger ind…');
    const { data, error } = await sb.auth.signInWithPassword({
      email: $('#loginEmail').value.trim(), password: $('#loginPassword').value,
    });
    if (error) { msg('Forkert e-mail eller adgangskode.'); return; }
    $('#loginPassword').value = '';
    msg('');
    accept(data.session);
  });

  if (window.BronimoPasskey) {
    window.BronimoPasskey.attachLogin(sb, { after: $('#loginForm button[type=submit]'), msg, onSession: accept });
  }

  resume();
  sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') { clearTimeout(retryTimer); retries = 0; current = null; offline(false); remember(null); overlay.hidden = false; document.body.classList.add('locked'); } });
})();
