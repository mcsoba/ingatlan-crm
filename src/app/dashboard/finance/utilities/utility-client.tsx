"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Trash2 } from "lucide-react";
import { deleteUtilityBill, markUtilityBill, saveUtilityBill } from "../utility-actions";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/styles";
import { VAT_OPTIONS } from "@/lib/finance";
import { UTILITY_LABELS, UTILITY_UNITS, type UtilityBill, type UtilityKind } from "@/lib/finance-utility";

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 text-xs text-muted ${className}`}>
      {label}
      {children}
    </label>
  );
}

/** Rezsi-tétel rögzítése vagy szerkesztése (a szolgáltató számlája + továbbszámlázás). */
export function UtilityForm({
  companyId,
  lodgings,
  bill,
  defaultLodgingId,
  cancelHref,
}: {
  companyId: string;
  lodgings: { id: string; address: string }[];
  bill?: UtilityBill | null;
  defaultLodgingId?: string;
  cancelHref?: string;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [utility, setUtility] = useState<UtilityKind>(bill?.utility ?? "electricity");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const v = (x: unknown) => (x === null || x === undefined ? "" : String(x));

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3"
      action={(fd) =>
        startTransition(async () => {
          setError(null);
          setSaved(null);
          try {
            await saveUtilityBill(fd);
            if (bill && cancelHref) router.push(cancelHref);
            else {
              setSaved("Rögzítve");
              for (const n of ["consumption", "net_amount", "gross_amount", "supplier_invoice", "rebill_invoice_number", "notes", "units"]) {
                const el = formRef.current?.elements.namedItem(n) as HTMLInputElement | null;
                if (el) el.value = "";
              }
            }
          } catch (e) {
            setError(e instanceof Error ? e.message : "Nem sikerült menteni");
          }
        })
      }
    >
      <input type="hidden" name="company_id" value={companyId} />
      {bill && <input type="hidden" name="id" value={bill.id} />}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Szállás" className="sm:col-span-2">
          <select name="lodging_id" defaultValue={bill?.lodging_id ?? defaultLodgingId ?? ""} className={inputClass}>
            <option value="">— nincs szálláshoz kötve —</option>
            {lodgings.map((l) => (
              <option key={l.id} value={l.id}>
                {l.address}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Közmű">
          <select name="utility" value={utility} onChange={(e) => setUtility(e.target.value as UtilityKind)} className={inputClass}>
            {Object.entries(UTILITY_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Melyik lakások / egységek">
          <input name="units" defaultValue={v(bill?.units)} placeholder="pl. 3. em. 14." className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field label="Időszak kezdete">
          <input type="date" name="period_start" defaultValue={v(bill?.period_start)} className={inputClass} />
        </Field>
        <Field label="Időszak vége">
          <input type="date" name="period_end" defaultValue={v(bill?.period_end)} className={inputClass} />
        </Field>
        <Field label="Fogyasztás">
          <div className="flex gap-1.5">
            <input name="consumption" defaultValue={v(bill?.consumption ?? bill?.consumption_text)} placeholder="pl. 148 / átalány" className={`${inputClass} min-w-0 flex-1`} />
            <input name="consumption_unit" key={utility} defaultValue={bill?.consumption_unit ?? UTILITY_UNITS[utility] ?? ""} className={`${inputClass} w-16 px-2`} />
          </div>
        </Field>
        <Field label="Nettó (Ft)">
          <input name="net_amount" inputMode="decimal" defaultValue={v(bill?.net_amount)} className={inputClass} />
        </Field>
        <Field label="ÁFA">
          <select name="vat_rate" defaultValue={bill ? v(bill.vat_rate) : "27"} className={inputClass}>
            {VAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bruttó (Ft)">
          <input name="gross_amount" inputMode="decimal" defaultValue={v(bill?.gross_amount)} placeholder="üresen: nettó + ÁFA" className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field label="Szolgáltatói számla száma">
          <input name="supplier_invoice" defaultValue={v(bill?.supplier_invoice)} className={inputClass} />
        </Field>
        <Field label="Kifizettük (dátum)">
          <input type="date" name="paid_date" defaultValue={v(bill?.paid_date)} className={inputClass} />
        </Field>
        <Field label="Továbbszámlázó számlánk">
          <input name="rebill_invoice_number" defaultValue={v(bill?.rebill_invoice_number)} placeholder="pl. NTRPR-2026-205" className={inputClass} />
        </Field>
        <Field label="A bérlő kifizette (dátum)">
          <input type="date" name="rebill_paid_date" defaultValue={v(bill?.rebill_paid_date)} className={inputClass} />
        </Field>
        <Field label="Megjegyzés" className="lg:col-span-2">
          <input name="notes" defaultValue={v(bill?.notes)} className={inputClass} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" name="not_rebilled" defaultChecked={bill?.not_rebilled ?? false} />
          Nem számlázzuk tovább (pl. a bérleti díj tartalmazza)
        </label>
        <div className="flex items-center gap-3">
          {saved && (
            <span className="inline-flex items-center gap-1 text-xs text-success">
              <Check className="h-3.5 w-3.5" />
              {saved}
            </span>
          )}
          {error && <span className="text-xs text-danger">{error}</span>}
          {bill && cancelHref && (
            <Button type="button" variant="secondary" onClick={() => router.push(cancelHref)}>
              Mégse
            </Button>
          )}
          <Button type="submit" disabled={isPending}>
            {isPending ? "Mentés…" : bill ? "Módosítás mentése" : "Rezsi-tétel rögzítése"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Továbbszámlázás állapota a listában: számlaszám beírása, „a bérlő kifizette” jelölés. */
export function RebillControl({ bill }: { bill: Pick<UtilityBill, "id" | "rebill_invoice_number" | "rebill_paid_date" | "not_rebilled"> }) {
  const [nr, setNr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const run = (fn: () => Promise<void>) =>
    startTransition(async () => {
      setError(null);
      try {
        await fn();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Nem sikerült");
      }
    });
  if (bill.not_rebilled) return <span className="text-xs text-muted">nem számlázzuk tovább</span>;
  if (!bill.rebill_invoice_number)
    return (
      <span className="flex items-center gap-1">
        <input value={nr} onChange={(e) => setNr(e.target.value)} placeholder="számlaszám" className="w-28 rounded border border-border bg-transparent px-1.5 py-0.5 text-xs" />
        <button type="button" disabled={isPending || !nr.trim()} onClick={() => run(() => markUtilityBill(bill.id, "rebilled", nr))} className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent-hover disabled:opacity-50">
          Kiszámláztuk
        </button>
        {error && <span className="text-xs text-danger">{error}</span>}
      </span>
    );
  return (
    <span className="flex flex-col gap-0.5 text-xs">
      <span className="tabular-nums">{bill.rebill_invoice_number}</span>
      {bill.rebill_paid_date ? (
        <button type="button" disabled={isPending} onClick={() => run(() => markUtilityBill(bill.id, "undo_paid"))} className="w-fit text-success hover:underline" title="Visszavonás">
          ✓ fizette {bill.rebill_paid_date.replace(/-/g, ".")}
        </button>
      ) : (
        <button type="button" disabled={isPending} onClick={() => run(() => markUtilityBill(bill.id, "tenant_paid"))} className="w-fit rounded bg-warning/10 px-1.5 py-0.5 font-medium text-warning hover:bg-warning/20">
          A bérlő kifizette (ma)
        </button>
      )}
      {error && <span className="text-danger">{error}</span>}
    </span>
  );
}

export function UtilityDelete({ id }: { id: string }) {
  const [confirming, setConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();
  if (!confirming)
    return (
      <button type="button" title="Tétel törlése" onClick={() => setConfirming(true)} className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger">
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    );
  return (
    <span className="flex items-center justify-end gap-1.5 text-xs">
      <button type="button" disabled={isPending} onClick={() => startTransition(() => deleteUtilityBill(id))} className="rounded bg-danger px-1.5 py-0.5 font-medium text-white">
        Törlöm
      </button>
      <button type="button" onClick={() => setConfirming(false)} className="text-muted">
        Nem
      </button>
    </span>
  );
}
