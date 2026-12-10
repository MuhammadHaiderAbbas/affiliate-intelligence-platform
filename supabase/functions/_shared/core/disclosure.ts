// The affiliate disclosure every article starts with.

export const DISCLOSURE_LINE = "> This page contains affiliate links; we may earn a commission if you buy through them.";

/** Make sure the disclosure is the first line, whatever the model wrote. */
export function ensureDisclosure(bodyMd: string): string {
  const trimmed = bodyMd.trim();
  if (trimmed.startsWith(DISCLOSURE_LINE)) return trimmed;
  return `${DISCLOSURE_LINE}\n\n${trimmed}`;
}
