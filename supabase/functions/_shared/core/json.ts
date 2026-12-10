import { PermanentError } from "./types.ts";

export class InvalidModelOutputError extends Error {
  override name = "InvalidModelOutputError";
}

/** Parse the first JSON object in a model response (plain, fenced or embedded). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const attempts: string[] = [trimmed];
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) attempts.push(fence[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first !== -1 && last > first) attempts.push(trimmed.slice(first, last + 1));
  for (const candidate of attempts) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === "object") return value;
    } catch {
      // try the next form
    }
  }
  throw new InvalidModelOutputError("Model response did not contain a JSON object.");
}

export { PermanentError };
