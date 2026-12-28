import { createClient, SupabaseClient, User } from "@supabase/supabase-js";

// Set in .env.local and baked in at build time. The publishable key is safe to
// ship: row-level security limits every user to their own rows.
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;

export const teamSync = import.meta.env.VITE_TEAM_SYNC === "true";
export const syncConfigured = !!(url && key);

export const supabase: SupabaseClient | null = syncConfigured
  ? createClient(url!, key!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "tally-auth" },
    })
  : null;

/** The signed-in user from the stored session (works offline). */
export async function currentUser(): Promise<User | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

/** Emails a one-time code. The team build only signs in existing accounts. */
export async function sendCode(email: string): Promise<void> {
  const { error } = await supabase!.auth.signInWithOtp({ email, options: { shouldCreateUser: !teamSync } });
  if (error) throw error;
}

export async function verifyCode(email: string, token: string): Promise<User> {
  const { data, error } = await supabase!.auth.verifyOtp({ email, token, type: "email" });
  if (error) throw error;
  if (!data.user) throw new Error("Sign-in failed");
  return data.user;
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut({ scope: "local" });
}
