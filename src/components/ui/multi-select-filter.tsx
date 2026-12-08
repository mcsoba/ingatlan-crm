"use client";

import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";

/**
 * Több értékes szűrő (pl. kategóriák) egy AutoFilterForm-on belül: lenyíló jelölőnégyzet-lista.
 * Minden bejelölés azonnal frissít; a bejelölt értékek `name=a,b,c` formában kerülnek az URL-be.
 * Semmi bejelölve = nincs szűrés („Minden …”).
 */
export function MultiSelectFilter({
  name,
  options,
  selected,
  allLabel,
  noun,
}: {
  name: string;
  options: { value: string; label: string }[];
  selected: string[];
  allLabel: string;
  noun: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);

  // Kattintás a listán kívül → bezár
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const labelOf = new Map(options.map((o) => [o.value, o.label]));
  const summary =
    selected.length === 0 ? allLabel : selected.length <= 2 ? selected.map((v) => labelOf.get(v) ?? v).join(", ") : `${selected.length} ${noun}`;

  return (
    <details ref={ref} className="relative">
      <summary
        className={`flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-sm ${selected.length ? "text-foreground" : "text-muted"}`}
      >
        <span className="max-w-[240px] truncate">{summary}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
      </summary>
      <div className="absolute z-30 mt-1 flex max-h-80 min-w-[240px] flex-col overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
        {options.map((o) => (
          <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-background">
            <input type="checkbox" name={name} value={o.value} defaultChecked={selected.includes(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </details>
  );
}
