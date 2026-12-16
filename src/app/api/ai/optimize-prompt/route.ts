import { customerErrorMessage } from "@/lib/customer-error.server";
import { logUpstreamTextFailure } from "@/lib/replicate-llm.server";
import {
  injectLyricStructureAnchors,
  optimizeStylePromptViaGemini,
} from "@/lib/optimize-style-prompt.server";

/**
 * POST /api/ai/optimize-prompt
 * Body: { userText: string, lyrics?: string, bpm?: number }
 * Returns: { optimizedPrompt, lyricAnchors, lyrics? }
 *
 * Runs the primary Gemini text model on Replicate (LYRIC_ENGINE_API_KEY).
 */
export async function POST(req: Request): Promise<Response> {
  let body: {
    userText?: string;
    prompt?: string;
    text?: string;
    lyrics?: string;
    bpm?: number;
  };
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      console.error(400, "Request body must be a JSON object.", parsed);
      return Response.json({ error: "Add a short style concept in the Style Prompt box first." }, { status: 400 });
    }
    body = parsed as typeof body;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Request body must be JSON.";
    console.error(400, message, err);
    return Response.json({ error: "Add a short style concept in the Style Prompt box first." }, { status: 400 });
  }

  try {
    const userText = String(body.userText ?? body.prompt ?? body.text ?? "").trim();
    if (userText.length < 2) {
      return Response.json(
        { error: "Add a short style concept in the Style Prompt box first." },
        { status: 400 },
      );
    }

    const withTempo =
      typeof body.bpm === "number" && Number.isFinite(body.bpm) && !/\bbpm\b/i.test(userText)
        ? `${userText}, ${Math.round(body.bpm)} BPM`
        : userText;

    const existingLyrics = typeof body.lyrics === "string" ? body.lyrics : "";
    const result = await optimizeStylePromptViaGemini(withTempo, {
      lyrics: existingLyrics,
    });
    const lyrics = injectLyricStructureAnchors(existingLyrics, result.lyricAnchors);

    console.warn("[STYLE_OPTIMIZE]", {
      inputChars: withTempo.length,
      outputChars: result.stylePrompt.length,
      anchors: result.lyricAnchors.length,
    });

    return Response.json({
      optimizedPrompt: result.stylePrompt,
      prompt: result.stylePrompt,
      lyricAnchors: result.lyricAnchors,
      lyrics,
    });
  } catch (error) {
    logUpstreamTextFailure("[optimize-prompt]", error);
    const message =
      error instanceof Error
        ? error.message
        : "Style optimization failed. Please try again.";
    const status = /not configured|LYRIC_ENGINE_API_KEY|REPLICATE_API/i.test(message) ? 503 : 500;
    return Response.json({ error: customerErrorMessage(message) }, { status });
  }
}
