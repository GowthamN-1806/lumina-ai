import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

const missingVars: string[] = [];

if (!supabaseUrl) {
  missingVars.push("VITE_SUPABASE_URL");
}

if (!supabaseAnonKey) {
  missingVars.push("VITE_SUPABASE_ANON_KEY");
}

if (missingVars.length > 0) {
  throw new Error(
    `Missing Supabase environment variable(s): ${missingVars.join(", ")}. ` +
      "Please configure them in your .env file (or Vercel Environment Variables) and restart the dev server."
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
