import { supabase } from "@/integrations/supabase/client";
import { publicErrorMessage } from "@/lib/public-error";

export const ACTION_SIGN_IN = "Sign in to continue.";

type SupabaseErrorLike = {
  code?: string | null;
  message?: string | null;
  details?: string | null;
};

export type ActionSession =
  | { ok: true; accessToken: string; userId: string }
  | { ok: false; reason: "error" | "signed-out"; message: string };

/** Logs the PostgREST fields and returns a vendor-stripped banner. */
export function reportSupabaseError(error: SupabaseErrorLike, fallback: string): string {
  console.error(error.code, error.message, error.details);
  return publicErrorMessage(typeof error.message === "string" ? error.message : "", fallback);
}

function sessionExpired(session: { expires_at?: number | null }): boolean {
  const expiresAt = session.expires_at;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= 0) return false;
  return expiresAt * 1000 <= Date.now();
}

/**
 * Reads the browser session before a studio action calls /api.
 * A missing, expired, or failed session does not return a bearer token.
 */
export async function requireActionSession(signInMessage = ACTION_SIGN_IN): Promise<ActionSession> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      return { ok: false, reason: "error", message: reportSupabaseError(error, signInMessage) };
    }
    const session = data.session;
    const accessToken = session?.access_token?.trim() ?? "";
    const userId = session?.user?.id?.trim() ?? "";
    if (!session || !accessToken || !userId || userId === "guest_user" || sessionExpired(session)) {
      return { ok: false, reason: "signed-out", message: signInMessage };
    }
    return { ok: true, accessToken, userId };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "";
    console.error(undefined, message, undefined);
    return { ok: false, reason: "error", message: publicErrorMessage(message, signInMessage) };
  }
}
