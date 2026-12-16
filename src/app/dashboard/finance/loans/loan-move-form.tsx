"use client";

import { useState, useTransition } from "react";
import { createGroupLoanMove, createLoanMove } from "../loan-actions";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/styles";

type Kind = "lend" | "repay" | "borrow" | "payback";

const PERSON_KINDS: [Kind, string][] = [
  ["lend", "Kölcsönt adunk neki"],
  ["repay", "Visszafizeti nekünk"],
  ["borrow", "Kölcsönt kapunk tőle"],
  ["payback", "Visszafizetjük neki"],
];
const COMPANY_KINDS: [Kind, string][] = [
  ["lend", "Kölcsönt adunk neki"],
  ["repay", "Visszafizeti nekünk"],
  ["borrow", "Kölcsönt kapunk tőle"],
  ["payback", "Visszafizetjük neki"],
];

/**
 * Egységes kölcsönrögzítő minden cégnél: a „Kivel?” választóban a cég tagjai és a többi saját cég.
 * Tag → tagi kölcsön (Tagi kölcsön kategória, adhatunk és kaphatunk is); cég → cégek közötti kölcsön,
 * ami egyszerre MINDKÉT cégnél rögzül (a kölcsönadónál kifizetés, a kölcsönvevőnél befizetés).
 */
export function LoanMoveForm({
  companyId,
  companyName,
  people,
  others,
  today,
}: {
  companyId: string;
  companyName: string;
  people: { id: string; name: string }[];
  others: { id: string; name: string }[];
  today: string;
}) {
  const [who, setWho] = useState(people[0] ? `p:${people[0].id}` : others[0] ? `c:${others[0].id}` : "new");
  const [kind, setKind] = useState<Kind>("lend");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const isCompany = who.startsWith("c:");
  const kinds = isCompany ? COMPANY_KINDS : PERSON_KINDS;
  const effectiveKind = kinds.some(([k]) => k === kind) ? kind : "lend";
  const otherName = isCompany ? others.find((c) => `c:${c.id}` === who)?.name : people.find((p) => `p:${p.id}` === who)?.name;

  const summary = (() => {
    const o = otherName ?? "az új tag";
    const both = isCompany ? ` — mindkét cégnél rögzül (${companyName} és ${o})` : "";
    switch (effectiveKind) {
      case "lend":
        return `${companyName} → ${o}: ${o} tartozása nő${both}`;
      case "repay":
        return `${o} → ${companyName}: ${o} tartozása csökken${both}`;
      case "borrow":
        return `${o} → ${companyName}: a ${companyName} tartozik neki${both}`;
      case "payback":
        return `${companyName} → ${o}: a ${companyName} tartozása csökken${both}`;
    }
  })();

  return (
    <form
      className="flex flex-col gap-3"
      action={(fd) =>
        startTransition(async () => {
          setError(null);
          setSaved(null);
          try {
            if (isCompany) {
              fd.set("other_company_id", who.slice(2));
              await createGroupLoanMove(fd);
            } else {
              fd.set("person_id", who === "new" ? "" : who.slice(2));
              await createLoanMove(fd);
            }
            setSaved("Rögzítve");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Nem sikerült");
          }
        })
      }
    >
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="kind" value={effectiveKind} />
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Kivel?
          <select value={who} onChange={(e) => setWho(e.target.value)} className={inputClass}>
            {people.length > 0 && (
              <optgroup label="Tagok">
                {people.map((p) => (
                  <option key={p.id} value={`p:${p.id}`}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Saját cégek">
                {others.map((c) => (
                  <option key={c.id} value={`c:${c.id}`}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="new">+ új tag…</option>
          </select>
        </label>
        {who === "new" && (
          <label className="flex flex-col gap-1 text-xs text-muted">
            Új tag neve
            <input name="new_name" required className={inputClass} />
          </label>
        )}
        <label className="flex flex-col gap-1 text-xs text-muted">
          Mi történt?
          <select value={effectiveKind} onChange={(e) => setKind(e.target.value as Kind)} className={inputClass}>
            {kinds.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Összeg (Ft)
          <input name="amount" inputMode="decimal" required placeholder="0" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Dátum
          <input type="date" name="date" defaultValue={today} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Mód
          <select name="payment_method" defaultValue="transfer" className={inputClass}>
            <option value="transfer">Átutalás</option>
            <option value="cash">Készpénz</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted sm:col-span-2">
          Megjegyzés
          <input name="note" placeholder="pl. mire kellett" className={inputClass} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Mentés…" : "Rögzítés"}
        </Button>
        <span className="text-xs text-muted">{summary}</span>
        {error && <span className="text-xs text-danger">{error}</span>}
        {saved && <span className="text-xs text-success">{saved}</span>}
      </div>
    </form>
  );
}
