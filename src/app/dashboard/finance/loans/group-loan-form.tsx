"use client";

import { useState, useTransition } from "react";
import { createGroupLoanMove } from "../loan-actions";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/styles";

/** Cégek közötti kölcsön rögzítése a kiválasztott (kölcsönadó) cégnél. */
export function GroupLoanForm({ companyId, others, today }: { companyId: string; others: { id: string; name: string }[]; today: string }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  if (!others.length) return <p className="text-sm text-muted">Ehhez legalább két cég kell (Cégek fül).</p>;
  return (
    <form
      className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6"
      action={(fd) =>
        startTransition(async () => {
          setError(null);
          setSaved(null);
          try {
            await createGroupLoanMove(fd);
            setSaved("Rögzítve");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Nem sikerült");
          }
        })
      }
    >
      <input type="hidden" name="company_id" value={companyId} />
      <label className="flex flex-col gap-1 text-xs text-muted">
        Mi történt?
        <select name="kind" defaultValue="lend" className={inputClass}>
          <option value="lend">Kölcsönt adtunk</option>
          <option value="repay">Visszafizették nekünk</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Melyik cég?
        <select name="other_company_id" defaultValue={others[0].id} className={inputClass}>
          {others.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Összeg (Ft)
        <input name="amount" inputMode="decimal" required placeholder="0" className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Dátum
        <input type="date" name="date" defaultValue={today} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Megjegyzés
        <input name="note" placeholder="pl. mire kellett" className={inputClass} />
      </label>
      <div className="flex flex-col justify-end gap-1">
        <Button type="submit" disabled={isPending} className="w-full">
          {isPending ? "Mentés…" : "Rögzítés"}
        </Button>
        {error && <span className="text-xs text-danger">{error}</span>}
        {saved && <span className="text-xs text-success">{saved}</span>}
      </div>
    </form>
  );
}
