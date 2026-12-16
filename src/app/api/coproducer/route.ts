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
  try {
    const body = (await req.json()) as { trackTitle?: string; language?: string };
    const result = await writeLyricsWithStudio(
      String(body.trackTitle ?? "Untitled Track"),
      String(body.language || "English"),
    );
    return Response.json({ lyrics: result.lyrics ?? "" });
  } catch (error) {
    logUpstreamTextFailure("[coproducer]", error);
    if (isLyricEngineTimeout(error)) {
      return Response.json({ error: LYRIC_ENGINE_TIMEOUT_MESSAGE }, { status: 504 });
    }
    const message =
      error instanceof Error ? error.message : "The Co-Producer could not write lyrics. Please try again.";
    return Response.json({ error: customerErrorMessage(message) }, { status: 500 });
  }
}
