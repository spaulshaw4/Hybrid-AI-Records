const VENDOR_NAME = /(?<![A-Za-z])(?:wavespeed|replicate|claude|gemini|aimusic|fish|supabase)/gi;
const MODEL_ID = /\b(?:(?:google|anthropic)\/)?(?:gemini|claude)[A-Za-z0-9._:-]*/gi;

export const STORAGE_NOT_CONFIGURED = "Storage is not configured.";

export function messageOf(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

/** Client JSON keeps the storage text, with provider names removed. The raw message is logged. */
export function customerErrorMessage(message: string): string {
  const stripped = message
    .replace(MODEL_ID, "")
    .replace(VENDOR_NAME, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  if (!stripped || !/[A-Za-z0-9]/.test(stripped)) return "Internal server error";
  return stripped;
}

export function isMissingStorageConfig(err: unknown): boolean {
  const message = messageOf(err);
  return (
    message === STORAGE_NOT_CONFIGURED ||
    message.includes("SUPABASE_SERVICE_ROLE_KEY") ||
    message.includes("NEXT_PUBLIC_SUPABASE_URL") ||
    /\bSUPABASE_URL\b/.test(message)
  );
}
