/**
 * Lightweight cron pattern sanity check (field count only). Real parsing
 * + next-fire calculation is delegated to BullMQ at runtime – we just catch
 * the obvious typos early with a clear error message.
 */
export function validateCronPattern(pattern: string): void {
  if (typeof pattern !== "string" || !pattern.trim()) {
    throw new Error("Cron pattern must be a non-empty string");
  }
  const tokens = pattern.trim().split(/\s+/);
  if (tokens.length !== 5 && tokens.length !== 6) {
    throw new Error(
      `Cron pattern must have 5 or 6 whitespace-separated fields, got ${tokens.length}: "${pattern}"`,
    );
  }
}
