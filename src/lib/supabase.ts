import { createClient } from "@supabase/supabase-js";

const rawSupabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

const missingVars: string[] = [];

if (!rawSupabaseUrl) {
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

let parsedUrl: URL;
try {
  parsedUrl = new URL(rawSupabaseUrl);
} catch {
  throw new Error(
    "Invalid VITE_SUPABASE_URL. Expected a valid project base URL like https://PROJECT_REF.supabase.co."
  );
}

if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
  throw new Error(
    "Invalid VITE_SUPABASE_URL protocol. Expected https://PROJECT_REF.supabase.co."
  );
}

if (parsedUrl.pathname !== "/" || parsedUrl.search || parsedUrl.hash) {
  throw new Error(
    "Invalid VITE_SUPABASE_URL path. Provide only the Supabase project base URL " +
      "(https://PROJECT_REF.supabase.co) without /rest/v1, /auth/v1, or query/hash suffixes."
  );
}

if (supabaseAnonKey.startsWith("sb_secret_")) {
  throw new Error(
    "Refusing to initialize Supabase client with a secret key. " +
      "Use the publishable/anon key (VITE_SUPABASE_ANON_KEY) in the browser."
  );
}

const supabaseUrl = parsedUrl.origin;

// Capture password recovery indicators synchronously BEFORE createClient() processes/clears URL tokens.
const initialSearch = typeof window !== "undefined" ? window.location.search : "";
const initialHash = typeof window !== "undefined" ? window.location.hash : "";

export const RECOVERY_STORAGE_KEY = "lumina_pending_recovery";

export const initialUrlIndicatesRecovery =
  initialSearch.includes("type=recovery") ||
  initialHash.includes("type=recovery") ||
  initialHash.includes("reset-password");

if (typeof window !== "undefined" && initialUrlIndicatesRecovery) {
  try {
    sessionStorage.setItem(RECOVERY_STORAGE_KEY, "1");
  } catch {
    // Ignore storage errors
  }
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
