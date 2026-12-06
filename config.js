// Konfiguration. Udfyldes når Supabase og Homey kobles på.
window.DASHBOARD_CONFIG = {
  supabaseUrl: 'https://vydqkefzithnugprzreo.supabase.co',
  // Offentlig (publishable) nøgle. Sikkerheden ligger i login + RLS/allowed_users.
  supabaseAnonKey: 'sb_publishable_ubP8EKZk5cqaVYPHC4970Q_oTpKVAor',
  // Homey Pro sættes op på selve skærmen under ⚙️ og gemmes kun i browseren.
  // Læg ALDRIG API-nøgler i denne fil: repoet er offentligt.
  homeyPollSeconds: 10,
};
