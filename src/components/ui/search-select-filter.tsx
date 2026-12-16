"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, X } from "lucide-react";

/** Kis- és nagybetű, valamint ékezet nélküli összevetéshez (pl. „komlossy” → „Komlóssy”). */
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/**
 * Kereshető lenyíló szűrő egy AutoFilterForm-on belül: a mezőbe gépelve a beírt betűk alapján
 * szűkül a lista (ékezet nélkül is), de görgetve is választható, mint egy sima lenyílónál.
 * Választáskor azonnal frissít; az érték a `name` nevű rejtett mezőben megy az URL-be.
 * Billentyűk: ↑ ↓ mozgás, Enter választ, Esc bezár.
 */
export function SearchSelectFilter({
  name,
  options,
  value,
  allLabel,
  placeholder,
  className = "",
}: {
  name: string;
  options: { value: string; label: string }[];
  value: string;
  allLabel: string;
  placeholder?: string;
  className?: string;
}) {
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const hiddenRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // A választott érték állapotban él (a rejtett mező vezérelt), és követi az URL-ből jövő értéket
  const [current, setCurrent] = useState(value);
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    setCurrent(value);
  }
  const selectedLabel = options.find((o) => o.value === current)?.label ?? "";
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const q = fold(query.trim());
    return q ? options.filter((o) => fold(o.label).includes(q)) : options;
  }, [options, query]);
  // 0. sor = „mind” (szűrés törlése), utána a találatok
  const rows = useMemo(() => [{ value: "", label: allLabel }, ...filtered], [allLabel, filtered]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (open && !wrapRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Az aktív sor maradjon látható billentyűs lapozáskor
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function choose(v: string) {
    const changed = v !== current;
    // Előbb a DOM-ba kerüljön az új érték, csak utána küldjük el az űrlapot
    flushSync(() => {
      setOpen(false);
      setQuery("");
      setCurrent(v);
    });
    if (changed) hiddenRef.current?.form?.requestSubmit();
  }

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <input ref={hiddenRef} type="hidden" name={name} value={current} readOnly />
      <div className="flex items-center rounded-lg border border-border bg-surface pr-1 focus-within:border-accent">
        <input
          type="text"
          value={open ? query : selectedLabel}
          placeholder={open ? (selectedLabel || placeholder || "Kezdj el gépelni…") : allLabel}
          onFocus={() => {
            setOpen(true);
            setQuery("");
            setActive(Math.max(0, rows.findIndex((r) => r.value === current)));
          }}
          // A gépelés ne indítsa el az AutoFilterForm késleltetett frissítését — csak a választás
          onInput={(e) => e.stopPropagation()}
          onChange={(e) => {
            e.stopPropagation();
            setQuery(e.target.value);
            setActive(1);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(rows.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const row = rows[active] ?? rows[1];
              if (row) choose(row.value);
              (e.target as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              setOpen(false);
              setQuery("");
              (e.target as HTMLInputElement).blur();
            }
          }}
          className={`w-full min-w-0 bg-transparent px-3 py-1.5 text-sm outline-none ${current ? "text-foreground" : "placeholder:text-muted"}`}
          aria-label={allLabel}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
        />
        {current ? (
          <button type="button" title="Szűrés törlése" onClick={() => choose("")} className="rounded p-0.5 text-muted hover:text-foreground">
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        )}
      </div>
      {open && (
        <div ref={listRef} id={listId} role="listbox" className="absolute z-30 mt-1 max-h-72 w-max min-w-full max-w-[420px] overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
          {rows.map((r, i) => (
            <button
              key={r.value || "__all"}
              type="button"
              data-row={i}
              role="option"
              aria-selected={r.value === current}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(r.value)}
              className={`block w-full rounded px-2 py-1.5 text-left text-sm leading-snug ${i === active ? "bg-background" : ""} ${
                r.value === current ? "font-medium text-accent-hover" : i === 0 ? "text-muted" : ""
              }`}
              title={r.label}
            >
              {r.label}
            </button>
          ))}
          {filtered.length === 0 && <div className="px-2 py-1.5 text-sm text-muted">Nincs találat: „{query}”</div>}
        </div>
      )}
    </div>
  );
}
