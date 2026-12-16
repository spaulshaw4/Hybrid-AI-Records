const VENDOR_NAME = /(?<![A-Za-z])(?:wavespeed|replicate|claude|gemini|aimusic|fish|supabase)/gi;
const MODEL_ID = /\b(?:(?:google|anthropic)\/)?(?:gemini|claude)[A-Za-z0-9._:-]*/gi;

/** Same vendor and model-id strip as customerErrorMessage, with a caller fallback. */
export function publicErrorMessage(message: string, fallback: string): string {
  const stripped = message
    .replace(MODEL_ID, "")
    .replace(VENDOR_NAME, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  if (!stripped || !/[A-Za-z0-9]/.test(stripped)) return fallback;
  return stripped;
}
