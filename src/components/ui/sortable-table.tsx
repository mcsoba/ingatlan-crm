"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";

export type SortValue = string | number | null | undefined;
export type SortKind = "text" | "num" | "date";

export type SortColumn = {
  /** Egy fejléc-felirat; ha egy oszlopban két adat van (pl. név · díj), add meg tömbként — mindkét rész külön kattintható. */
  label: ReactNode | ReactNode[];
  /** A <th> osztályai (térköz, igazítás) — a meglévő fejlécekét változatlanul át lehet adni. */
  className?: string;
  /** Alapból a sorok értékeiből derül ki (szám → num, ÉÉÉÉ-HH-NN → date, egyéb → text). Tömb a több részes fejléchez. */
  kind?: SortKind | SortKind[];
  /** false = a fejléc nem kattintható (pl. kuka-oszlop). */
  sortable?: boolean;
  /** Pénzösszeg-oszlop: a devizák nem keverednek — elöl a forint, utána az euró, mindkettő a saját sorrendjében. */
  money?: boolean;
  title?: string;
};

export type SortRow = {
  key: string;
  /** Oszloponként a rendezési érték (ugyanabban a sorrendben, mint a columns); több részes fejlécnél tömb. */
  values: (SortValue | SortValue[])[];
  /** A teljes <tr> — a szerveren renderelve. */
  node: ReactNode;
  /** A sor devizája (a money oszlopok rendezéséhez); alapból forint. */
  currency?: string;
};

type SortState = { col: number; part: number; dir: "asc" | "desc" };

const collator = new Intl.Collator("hu", { sensitivity: "base", numeric: true });
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

function valueAt(r: SortRow, col: number, part: number): SortValue {
  const v = r.values[col];
  return Array.isArray(v) ? v[part] : part === 0 ? v : undefined;
}

function inferKind(rows: SortRow[], col: number, part: number): SortKind {
  for (const r of rows) {
    const v = valueAt(r, col, part);
    if (v == null || v === "") continue;
    if (typeof v === "number") return "num";
    return ISO_DATE.test(v) ? "date" : "text";
  }
  return "text";
}

/**
 * Táblázat kattintással rendezhető oszlopokkal: első kattintás szövegnél A→Z, dátumnál és
 * összegnél a legújabb / legnagyobb elöl; újabb kattintás megfordítja. Üres érték mindig a végén.
 * Rendezés nélkül a szerver sorrendjében marad.
 */
export function SortableTable({
  columns,
  rows,
  className,
  headRowClassName = "border-b border-border text-left text-xs text-muted",
  initial,
  footer,
}: {
  columns: SortColumn[];
  rows: SortRow[];
  className?: string;
  headRowClassName?: string;
  initial?: { col: number; part?: number; dir: "asc" | "desc" };
  footer?: ReactNode;
}) {
  const [sort, setSort] = useState<SortState | null>(initial ? { part: 0, ...initial } : null);
  const kindOf = (col: number, part: number): SortKind => {
    const k = columns[col].kind;
    const given = Array.isArray(k) ? k[part] : part === 0 ? k : undefined;
    return given ?? inferKind(rows, col, part);
  };

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const { col, part, dir } = sort;
    const kind = kindOf(col, part);
    const money = columns[col].money === true;
    const sign = dir === "asc" ? 1 : -1;
    return rows
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        const va = valueAt(a.r, col, part);
        const vb = valueAt(b.r, col, part);
        const ea = va == null || va === "";
        const eb = vb == null || vb === "";
        if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1;
        if (money) {
          const ca = a.r.currency ?? "HUF";
          const cb = b.r.currency ?? "HUF";
          if (ca !== cb) return ca === "HUF" ? -1 : cb === "HUF" ? 1 : ca < cb ? -1 : 1;
        }
        let c: number;
        if (kind === "num") c = Number(va) - Number(vb);
        else if (kind === "date") c = String(va) < String(vb) ? -1 : String(va) > String(vb) ? 1 : 0;
        else c = collator.compare(String(va), String(vb));
        return c === 0 ? a.i - b.i : c * sign;
      })
      .map((x) => x.r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort, columns]);

  function toggle(col: number, part: number) {
    setSort((s) => {
      if (s?.col === col && s.part === part) return { col, part, dir: s.dir === "asc" ? "desc" : "asc" };
      return { col, part, dir: kindOf(col, part) === "text" ? "asc" : "desc" };
    });
  }

  return (
    <table className={className}>
      <thead>
        <tr className={headRowClassName}>
          {columns.map((c, i) => {
            const labels = Array.isArray(c.label) ? c.label : [c.label];
            if (c.sortable === false || labels.every((l) => l == null || l === "")) {
              return (
                <th key={i} className={c.className} title={c.title}>
                  {labels}
                </th>
              );
            }
            const right = c.className?.includes("text-right");
            const activeHere = sort?.col === i;
            return (
              <th
                key={i}
                className={c.className}
                title={c.title}
                aria-sort={activeHere ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
              >
                <span className={`inline-flex flex-wrap items-center gap-x-1 ${right ? "justify-end" : ""}`}>
                  {labels.map((label, part) => {
                    const active = activeHere && sort.part === part;
                    const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
                    return (
                      <Fragment key={part}>
                        {part > 0 && <span className="text-muted-subtle">·</span>}
                        <button
                          type="button"
                          onClick={() => toggle(i, part)}
                          className={`inline-flex items-center gap-1 font-[inherit] hover:text-foreground ${right ? "flex-row-reverse" : ""} ${active ? "text-foreground" : ""}`}
                        >
                          {label}
                          <Icon className={`h-3 w-3 shrink-0 ${active ? "" : "opacity-40"}`} />
                        </button>
                      </Fragment>
                    );
                  })}
                </span>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r) => (
          <Fragment key={r.key}>{r.node}</Fragment>
        ))}
      </tbody>
      {footer}
    </table>
  );
}
