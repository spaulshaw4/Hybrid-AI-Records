import { describe, expect, it } from "vitest";

import { publicErrorMessage } from "@/lib/public-error";
import { stripJsonFence } from "@/lib/translate.functions";

describe("publicErrorMessage", () => {
  it("drops provider and model names from a client message", () => {
    expect(
      publicErrorMessage(
        "WaveSpeed Replicate Claude Gemini AIMusic Fish Supabase google/gemini-3.5-flash failed",
        "AI request failed.",
      ),
    ).toBe("failed");
  });

  it("uses the fallback when nothing readable remains", () => {
    expect(publicErrorMessage("supabase", "AI request failed.")).toBe("AI request failed.");
  });
});

describe("stripJsonFence", () => {
  it("parses a fenced JSON payload that JSON.parse would reject", () => {
    const fenced = '```json\n{"items":[{"i":0,"text":"Hola"}]}\n```';
    expect(() => JSON.parse(fenced)).toThrow();
    expect(JSON.parse(stripJsonFence(fenced))).toEqual({
      items: [{ i: 0, text: "Hola" }],
    });
  });
});
