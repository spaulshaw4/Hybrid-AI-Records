import { customerErrorMessage } from "@/lib/customer-error.server";
import {
  isLyricEngineTimeout,
  LYRIC_ENGINE_TIMEOUT_MESSAGE,
  writeLyricsWithStudio,
} from "@/lib/coproducer";
import { logUpstreamTextFailure } from "@/lib/replicate-llm.server";

/**
 * Co-Producer lyrics: google/gemini-3.5-flash on Replicate via
 * LYRIC_ENGINE_API_KEY (alias: ENGINE_API_KEY).
 */
export async function POST(req: Request): Promise<Response> {
  let body: { trackTitle?: string; language?: string };
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      console.error(400, "Request body must be a JSON object.", parsed);
      return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
    }
    body = parsed as { trackTitle?: string; language?: string };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Request body must be JSON.";
    console.error(400, message, err);
    return Response.json({ error: "Request body must be JSON." }, { status: 400 });
  }

  try {
    const result = await writeLyricsWithStudio(
      String(body.trackTitle ?? "Untitled Track"),
      String(body.language || "English"),
    );
    return Response.json({ lyrics: result.lyrics ?? "" });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "The Co-Producer could not write lyrics. Please try again.";
    console.error(isLyricEngineTimeout(error) ? 504 : 500, message, error);
    logUpstreamTextFailure("[coproducer]", error);
    if (isLyricEngineTimeout(error)) {
      return Response.json({ error: LYRIC_ENGINE_TIMEOUT_MESSAGE }, { status: 504 });
    }
    return Response.json({ error: customerErrorMessage(message) }, { status: 500 });
  }
}
