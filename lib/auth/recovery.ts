import type { SupabaseClient } from "@supabase/supabase-js";

// How long after a reset code is accepted the session may still set a new
// password without the code (covers a retry after a failed update).
const RECOVERY_WINDOW_SECONDS = 15 * 60;

/**
 * True when the current session belongs to `email` and came from a
 * password-recovery sign-in in the last few minutes. An ordinary signed-in
 * session doesn't qualify, so a borrowed or stolen session can't change the
 * password without the emailed code.
 */
export async function hasRecentRecoverySession(supabase: SupabaseClient, email: string): Promise<boolean> {
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return false;

  const { claims } = data;
  if (typeof claims.email !== "string" || claims.email.toLowerCase() !== email.toLowerCase()) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);
  const amr = (claims.amr ?? []) as Array<{ method: string; timestamp: number }>;
  return amr.some(
    (entry) => entry.method === "recovery" && now - entry.timestamp <= RECOVERY_WINDOW_SECONDS
  );
}
