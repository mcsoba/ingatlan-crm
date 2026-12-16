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

type Line = { consumption: string; unit: string; net: string; vat: string; gross: string };

const num = (s: string) => {
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return s.trim() && Number.isFinite(n) ? n : null;
};
/** A sor bruttója: a beírt bruttó, vagy nettó + ÁFA. */
const lineGross = (l: Line) => num(l.gross) ?? (num(l.net) !== null ? Math.round(num(l.net)! * (1 + (num(l.vat) ?? 0) / 100)) : null);

/**
 * Rezsi rögzítése: egy szolgáltatói számlán gyakran több közmű is érkezik (víz, gáz, áram, közös
 * költség…) — mind bejelölhető, és mindegyikhez külön fogyasztás és összeg írható. A közös adatok
 * (szállás, időszak, számlaszám, kifizetés, továbbszámlázás) egyszer kellenek; közművenként külön
 * tétel lesz belőlük. Szerkesztésnél egy tétel (egy közmű) módosul.
 */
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
  const v = (x: unknown) => (x === null || x === undefined ? "" : String(x));
  const emptyLine = (k: UtilityKind): Line => ({ consumption: "", unit: UTILITY_UNITS[k] ?? "", net: "", vat: "27", gross: "" });
  const [selected, setSelected] = useState<UtilityKind[]>(bill ? [bill.utility] : []);
  const [lines, setLines] = useState<Partial<Record<UtilityKind, Line>>>(
    bill
      ? {
          [bill.utility]: {
            consumption: v(bill.consumption ?? bill.consumption_text),
            unit: bill.consumption_unit ?? UTILITY_UNITS[bill.utility] ?? "",
            net: v(bill.net_amount),
            vat: v(bill.vat_rate),
            gross: v(bill.gross_amount),
          },
        }
      : {},
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const toggle = (k: UtilityKind) => {
    if (bill) {
      // Szerkesztésnél csak a közmű cserélhető (egy tétel)
      setSelected([k]);
      setLines((ls) => ({ [k]: ls[selected[0]] ?? emptyLine(k) }));
      return;
    }
    setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
    setLines((ls) => (ls[k] ? ls : { ...ls, [k]: emptyLine(k) }));
  };
  const setLine = (k: UtilityKind, patch: Partial<Line>) => setLines((ls) => ({ ...ls, [k]: { ...(ls[k] ?? emptyLine(k)), ...patch } }));
  const total = selected.reduce((t, k) => t + (lines[k] ? (lineGross(lines[k]!) ?? 0) : 0), 0);

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3"
      action={(fd) =>
        startTransition(async () => {
          setError(null);
          setSaved(null);
          try {
            if (!selected.length) throw new Error("Jelöld be, milyen közmű(vek) van(nak) a számlán");
            const n = await saveUtilityBill(fd);
            if (bill && cancelHref) router.push(cancelHref);
            else {
              setSaved(n > 1 ? `Rögzítve: ${n} tétel` : "Rögzítve");
              setSelected([]);
              setLines({});
              for (const name of ["supplier_invoice", "rebill_invoice_number", "notes", "units"]) {
                const el = formRef.current?.elements.namedItem(name) as HTMLInputElement | null;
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
      <input type="hidden" name="utilities" value={selected.join(",")} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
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
        <Field label="Melyik lakások / egységek">
          <input name="units" defaultValue={v(bill?.units)} placeholder="pl. 3. em. 14." className={inputClass} />
        </Field>
        <Field label="Időszak kezdete">
          <input type="date" name="period_start" defaultValue={v(bill?.period_start)} className={inputClass} />
        </Field>
        <Field label="Időszak vége">
          <input type="date" name="period_end" defaultValue={v(bill?.period_end)} className={inputClass} />
        </Field>
        <Field label="Szolgáltatói számla száma">
          <input name="supplier_invoice" defaultValue={v(bill?.supplier_invoice)} className={inputClass} />
        </Field>
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-background/40 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">{bill ? "Közmű:" : "Mi van a számlán? (több is jelölhető)"}</span>
          {(Object.keys(UTILITY_LABELS) as UtilityKind[]).map((k) => {
            const on = selected.includes(k);
            return (
              <button
                key={k}
                type="button"
                onClick={() => toggle(k)}
                className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-accent bg-accent-soft font-medium text-accent-hover" : "border-border text-muted hover:text-foreground"}`}
              >
                {on && "✓ "}
                {UTILITY_LABELS[k]}
              </button>
            );
          })}
        </div>
        {selected.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1 pr-2 font-medium">Közmű</th>
                  <th className="px-2 py-1 font-medium">Fogyasztás</th>
                  <th className="px-2 py-1 font-medium">Nettó (Ft)</th>
                  <th className="px-2 py-1 font-medium">ÁFA</th>
                  <th className="px-2 py-1 font-medium">Bruttó (Ft)</th>
                </tr>
              </thead>
              <tbody>
                {selected.map((k) => {
                  const l = lines[k] ?? emptyLine(k);
                  const g = lineGross(l);
                  return (
                    <tr key={k} className="border-t border-border-subtle">
                      <td className="py-1.5 pr-2 text-xs font-medium">{UTILITY_LABELS[k]}</td>
                      <td className="px-2 py-1.5">
                        <div className="flex gap-1.5">
                          <input name={`consumption__${k}`} value={l.consumption} onChange={(e) => setLine(k, { consumption: e.target.value })} placeholder="pl. 148 / átalány" className={`${inputClass} w-32 min-w-0`} />
                          <input name={`consumption_unit__${k}`} value={l.unit} onChange={(e) => setLine(k, { unit: e.target.value })} placeholder="egys." className={`${inputClass} w-16 px-2`} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        <input name={`net_amount__${k}`} inputMode="decimal" value={l.net} onChange={(e) => setLine(k, { net: e.target.value })} className={`${inputClass} w-28`} />
                      </td>
                      <td className="px-2 py-1.5">
                        <select name={`vat_rate__${k}`} value={l.vat} onChange={(e) => setLine(k, { vat: e.target.value })} className={`${inputClass} w-auto`}>
                          {VAT_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          name={`gross_amount__${k}`}
                          inputMode="decimal"
                          value={l.gross}
                          onChange={(e) => setLine(k, { gross: e.target.value })}
                          placeholder={g !== null && !l.gross ? g.toLocaleString("hu-HU") : "üresen: nettó + ÁFA"}
                          className={`${inputClass} w-32`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {selected.length > 1 && (
                <tfoot>
                  <tr className="border-t border-border text-xs">
                    <td colSpan={4} className="py-1.5 pr-2 text-right text-muted">
                      A számla bruttó összesen:
                    </td>
                    <td className="px-2 py-1.5 font-semibold tabular-nums">{total.toLocaleString("hu-HU")} Ft</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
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
          <Button type="submit" disabled={isPending || !selected.length}>
            {isPending ? "Mentés…" : bill ? "Módosítás mentése" : selected.length > 1 ? `${selected.length} rezsi-tétel rögzítése` : "Rezsi-tétel rögzítése"}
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
