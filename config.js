// Konfiguration. Udfyldes når Supabase og Homey kobles på.
window.DASHBOARD_CONFIG = {
  supabaseUrl: '',      // fx https://xxxx.supabase.co
  supabaseAnonKey: '',  // publishable/anon key (må gerne ligge i klienten)
  // Homey Pro sættes op på selve skærmen under ⚙️ og gemmes kun i browseren.
  // Læg ALDRIG API-nøgler i denne fil: repoet er offentligt.
  homeyPollSeconds: 10,
};
