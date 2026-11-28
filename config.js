// Fill these in from your Supabase project: Settings > API.
// The "anon public" key is MEANT to be public/committed — it can't do
// anything by itself because Row Level Security (schema.sql) locks every
// row to its signed-in owner. Never put the "service_role" key here.
window.SUPABASE_CONFIG = {
  url: "https://YOUR-PROJECT-REF.supabase.co",
  anonKey: "YOUR-ANON-PUBLIC-KEY",
};
