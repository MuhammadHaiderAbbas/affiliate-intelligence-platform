// Small RFC 4180 CSV reader for network product feeds (quoted fields, "" escapes,
// newlines inside quotes). Yields one object per row, keyed by the header.

export function* parseCsv(text: string, delimiter = ","): Generator<Record<string, string>> {
  let header: string[] | null = null;
  let field = "";
  let row: string[] = [];
  let quoted = false;
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const endRow = function* (): Generator<Record<string, string>> {
    row.push(field);
    field = "";
    if (!header) {
      header = row.map((h) => h.trim());
    } else if (row.length > 1 || row[0] !== "") {
      const record: Record<string, string> = {};
      header.forEach((name, i) => (record[name] = row[i] ?? ""));
      yield record;
    }
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      yield* endRow();
    } else field += ch;
  }
  if (field !== "" || row.length > 0) yield* endRow();
}
