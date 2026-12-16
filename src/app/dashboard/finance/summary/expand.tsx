"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/**
 * Lenyitható táblázatsor: a címkére (vagy a nyílra) kattintva megjelennek az alárendelt sorok
 * (kategóriák, tételek). A cellákat és a gyerek-sorokat a szerver komponens adja.
 */
export function ExpandRow({
  label,
  cells,
  children,
  level = 0,
  className = "",
  labelClassName = "",
  defaultOpen = false,
}: {
  label: ReactNode;
  cells: ReactNode;
  children?: ReactNode;
  level?: number;
  className?: string;
  labelClassName?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const expandable = children !== undefined && children !== null && children !== false;
  return (
    <>
      <tr className={className}>
        <td className={`py-1.5 pr-3 ${labelClassName}`} style={{ paddingLeft: 12 + level * 18 }}>
          {expandable ? (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="inline-flex items-start gap-1 text-left hover:underline"
            >
              <ChevronRight className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />
              <span>{label}</span>
            </button>
          ) : (
            <span className="inline-flex items-start gap-1">
              <span className="inline-block w-3.5 shrink-0" />
              <span>{label}</span>
            </span>
          )}
        </td>
        {cells}
      </tr>
      {open && children}
    </>
  );
}
