// Public settings only. The publishable key is designed to be shipped to browsers:
// it grants nothing on its own (the finance schema is not exposed, and every finance
// call is checked by the finance Edge Function against your login).
// Never put the service-role / secret key here.
window.FINANCE_CONFIG = {
  supabaseUrl: "https://mfoupurgeasrlxfxdymr.supabase.co",
  publishableKey: "sb_publishable_YXl8U1T7E-bf8IM7oShLYQ_Jetrc2q4",
  functionUrl: "https://mfoupurgeasrlxfxdymr.supabase.co/functions/v1/finance",
};
