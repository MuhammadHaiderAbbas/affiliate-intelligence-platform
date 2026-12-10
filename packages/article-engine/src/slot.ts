// Publishing slots in UK time. GitHub cron runs in UTC and can be late, so the
// workflow fires at several UTC times and each run works out which UK slot (if
// any) it belongs to. One article per slot per day; reruns are no-ops.

export type Slot = "morning" | "noon" | "manual";

export const TIME_ZONE = "Europe/London";

/** UK hours (inclusive start, exclusive end) in which a slot may run. */
export const SLOT_WINDOWS: Record<Exclude<Slot, "manual">, [number, number]> = {
  morning: [8, 11],
  noon: [12, 15],
};

export function londonParts(now: Date): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

/**
 * The slot for this run. `requested` is "auto" for scheduled runs; a named slot
 * is used as is (for manual reruns). Returns null outside every window.
 */
export function resolveSlot(requested: string, now: Date): { slot: Slot; date: string } | null {
  const { date, hour } = londonParts(now);
  if (requested === "morning" || requested === "noon" || requested === "manual") return { slot: requested, date };
  for (const [slot, [from, to]] of Object.entries(SLOT_WINDOWS) as Array<[Slot, [number, number]]>) {
    if (hour >= from && hour < to) return { slot, date };
  }
  return null;
}
