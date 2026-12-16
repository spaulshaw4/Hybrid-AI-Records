import { customerErrorMessage, messageOf } from "@/lib/customer-error.server";

const UPLOAD_URL = "https://api.wavespeed.ai/api/v3/mureka-ai/create-upload-id";
const MAX_BYTES = 15 * 1024 * 1024;
const NOT_CONFIGURED = "Reference upload is not configured.";

export async function POST(req: Request): Promise<Response> {
  try {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Audio file is required";
      console.error(400, message, err);
      return Response.json({ error: "Audio file is required" }, { status: 400 });
    }
    const file = formData.get("file");
    if (!(file instanceof Blob)) {
      return Response.json({ error: "Audio file is required" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return Response.json({ error: "Audio file must be 15MB or smaller" }, { status: 400 });
    }

    const apiKey = process.env.WAVESPEED_API_KEY?.trim() ?? "";
    if (!apiKey) {
      const err = new Error(NOT_CONFIGURED);
      console.error("[audio-reference] upload failed:", err.message, err);
      return Response.json({ error: NOT_CONFIGURED }, { status: 500 });
    }

    const filename = file instanceof File && file.name ? file.name : "audio";
    const body = new FormData();
    body.append("file", file, filename);
    const res = await fetch(UPLOAD_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body,
    });
    const data = (await res.json().catch(() => ({}))) as {
      message?: string;
      data?: { upload_id?: string };
    };
    if (!res.ok || !data.data?.upload_id) {
      const detail = data.message || "Failed to create reference ID";
      console.error("[audio-reference] upload failed:", detail, data);
      return Response.json({ error: customerErrorMessage(detail) }, { status: 500 });
    }

    return Response.json({
      success: true,
      referenceId: data.data.upload_id,
      filename,
    });
  } catch (error: unknown) {
    console.error("[audio-reference] upload failed:", messageOf(error) || error, error);
    return Response.json({ error: customerErrorMessage(messageOf(error)) }, { status: 500 });
  }
}
