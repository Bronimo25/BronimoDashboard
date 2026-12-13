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

  async function accept(session) {
    if (!session) { overlay.hidden = false; document.body.classList.add('locked'); return; }
    const { data: allowed, error } = await sb.rpc('is_allowed_user');
    if (error || allowed !== true) {
      await sb.auth.signOut({ scope: 'local' });
      overlay.hidden = false;
      document.body.classList.add('locked');
      msg(error ? 'Kunne ikke tjekke adgang. Prøv igen.' : 'Den konto har ikke adgang til dashboardet.');
      return;
    }
    const { data: name } = await sb.rpc('my_display_name');
    const first = !current;
    current = { user: session.user, displayName: name || session.user.email };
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

  sb.auth.getSession().then(({ data }) => accept(data.session));
  sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') { current = null; overlay.hidden = false; document.body.classList.add('locked'); } });
})();
