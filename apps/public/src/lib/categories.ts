// Icon and colour for each category tile and menu entry. Unknown categories
// get an icon guessed from their name, so new ones made in the admin look right.
const RULES: Array<[RegExp, string]> = [
  [/audio|headphone|speaker|sound/, "headphones"],
  [/office|desk|chair|furniture/, "chair"],
  [/kitchen|coffee|cook/, "coffee"],
  [/smart|light|electr/, "bulb"],
  [/fitness|wearable|sport|gym/, "watch"],
  [/baby|kid|child|toy/, "baby"],
  [/fashion|cloth|wear/, "shirt"],
  [/game|gaming/, "gamepad"],
  [/pet|dog|cat/, "paw"],
  [/beauty|care|health/, "sparkles"],
  [/home|garden|house/, "home"],
];
const TINTS = [
  "bg-rose-50 text-rose-600",
  "bg-sky-50 text-sky-600",
  "bg-amber-50 text-amber-600",
  "bg-emerald-50 text-emerald-600",
  "bg-violet-50 text-violet-600",
  "bg-teal-50 text-teal-600",
];

export function categoryIcon(slug: string, name = ""): string {
  const key = `${slug} ${name}`.toLowerCase();
  return RULES.find(([re]) => re.test(key))?.[1] ?? "grid";
}

export function categoryTint(index: number): string {
  return TINTS[index % TINTS.length]!;
}
