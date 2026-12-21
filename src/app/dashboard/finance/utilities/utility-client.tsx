"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Trash2, X } from "lucide-react";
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

type Line = { key: number; kind: UtilityKind; label: string; invoice: string; consumption: string; unit: string; net: string; vat: string; gross: string; noRebill: boolean };

const num = (s: string) => {
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return s.trim() && Number.isFinite(n) ? n : null;
};
/** A sor bruttója: a beírt bruttó, vagy nettó + ÁFA. */
const lineGross = (l: Line) => num(l.gross) ?? (num(l.net) !== null ? Math.round(num(l.net)! * (1 + (num(l.vat) ?? 0) / 100)) : null);

let lineSeq = 0;
const newLine = (kind: UtilityKind): Line => ({ key: ++lineSeq, kind, label: "", invoice: "", consumption: "", unit: UTILITY_UNITS[kind] ?? "", net: "", vat: "27", gross: "", noRebill: false });

/**
 * Rezsi rögzítése: egy szolgáltatói számlán gyakran több tétel érkezik — különböző közművek (víz,
 * gáz, áram, közös költség…), vagy ugyanabból több is (pl. több távhő-mérő több lakásra). Soronként
 * választható a kategória, és megadható, melyik mérő / lakás; mindegyikhez külön fogyasztás és
 * összeg. A közös adatok (szállás, időszak, számlaszám, kifizetés, továbbszámlázás) egyszer kellenek;
 * soronként külön tétel lesz belőlük. Ha egy számlán belül a sorok külön számlaszámon vannak (több befizetés),
 * soronként is megadható a számlaszám. Szerkesztésnél egy tétel módosul.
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
  const [lines, setLines] = useState<Line[]>(
    bill
      ? [
          {
            key: ++lineSeq,
            kind: bill.utility,
            label: v(bill.units),
            invoice: v(bill.supplier_invoice),
            noRebill: bill.not_rebilled,
            consumption: v(bill.consumption ?? bill.consumption_text),
            unit: bill.consumption_unit ?? UTILITY_UNITS[bill.utility] ?? "",
            net: v(bill.net_amount),
            vat: v(bill.vat_rate),
            gross: v(bill.gross_amount),
          },
        ]
      : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const addLine = (k: UtilityKind) => setLines((ls) => [...ls, newLine(k)]);
  const setLine = (key: number, patch: Partial<Line>) =>
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        // Kategóriaváltáskor a mértékegység is igazodik, ha még az alapértelmezett volt
        if (patch.kind && patch.kind !== l.kind && (l.unit === "" || l.unit === (UTILITY_UNITS[l.kind] ?? ""))) next.unit = UTILITY_UNITS[patch.kind] ?? "";
        return next;
      }),
    );
  const removeLine = (key: number) => setLines((ls) => ls.filter((l) => l.key !== key));
  const total = lines.reduce((t, l) => t + (lineGross(l) ?? 0), 0);
  const rebillTotal = lines.reduce((t, l) => t + (l.noRebill ? 0 : (lineGross(l) ?? 0)), 0);
  const kinds = Object.keys(UTILITY_LABELS) as UtilityKind[];

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3"
      action={(fd) =>
        startTransition(async () => {
          setError(null);
          setSaved(null);
          try {
            if (!lines.length) throw new Error("Adj hozzá legalább egy sort a számlához");
            const n = await saveUtilityBill(fd);
            if (bill && cancelHref) router.push(cancelHref);
            else {
              setSaved(n > 1 ? `Rögzítve: ${n} tétel` : "Rögzítve");
              setLines([]);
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
      <input type="hidden" name="line_count" value={lines.length} />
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
        {!bill && (
          <Field label="Melyik lakások / egységek (közös)">
            <input name="units" placeholder="ha minden sorra ugyanaz" className={inputClass} />
          </Field>
        )}
        <Field label="Időszak kezdete">
          <input type="date" name="period_start" defaultValue={v(bill?.period_start)} className={inputClass} />
        </Field>
        <Field label="Időszak vége">
          <input type="date" name="period_end" defaultValue={v(bill?.period_end)} className={inputClass} />
        </Field>
        {!bill && (
          <Field label="Szolgáltatói számla száma (közös)">
            <input name="supplier_invoice" placeholder="ha minden sorra ugyanaz" className={inputClass} />
          </Field>
        )}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border-subtle bg-background/40 p-3">
        {!bill && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-muted">Sor hozzáadása (egy kategória többször is):</span>
            {kinds.map((k) => {
              const n = lines.filter((l) => l.kind === k).length;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => addLine(k)}
                  className={`rounded-full border px-2.5 py-1 text-xs ${n ? "border-accent bg-accent-soft font-medium text-accent-hover" : "border-border text-muted hover:text-foreground"}`}
                >
                  + {UTILITY_LABELS[k]}
                  {n > 0 && ` (${n})`}
                </button>
              );
            })}
          </div>
        )}
        {lines.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1 pr-2 font-medium">Kategória</th>
                  <th className="px-2 py-1 font-medium">Mérő / lakás</th>
                  <th className="px-2 py-1 font-medium">Számlaszám</th>
                  <th className="px-2 py-1 font-medium">Fogyasztás</th>
                  <th className="px-2 py-1 font-medium">Nettó (Ft)</th>
                  <th className="px-2 py-1 font-medium">ÁFA</th>
                  <th className="px-2 py-1 font-medium">Bruttó (Ft)</th>
                  {!bill && (
                    <th className="px-2 py-1 font-medium" title="Ezt a sort nem számlázzuk tovább a bérlőnek (pl. a bérleti díj tartalmazza)">
                      Nem számlázzuk tovább
                    </th>
                  )}
                  {!bill && <th />}
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => {
                  const g = lineGross(l);
                  return (
                    <tr key={l.key} className="border-t border-border-subtle">
                      <td className="py-1.5 pr-2">
                        <select name={`utility__${i}`} value={l.kind} onChange={(e) => setLine(l.key, { kind: e.target.value as UtilityKind })} className={`${inputClass} w-auto`}>
                          {kinds.map((k) => (
                            <option key={k} value={k}>
                              {UTILITY_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input name={`units__${i}`} value={l.label} onChange={(e) => setLine(l.key, { label: e.target.value })} placeholder="pl. 3/14 vagy mérőszám" className={`${inputClass} w-36`} />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          name={`supplier_invoice__${i}`}
                          value={l.invoice}
                          onChange={(e) => setLine(l.key, { invoice: e.target.value })}
                          placeholder={bill ? "" : "üresen: a közös"}
                          className={`${inputClass} w-36`}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex gap-1.5">
                          <input name={`consumption__${i}`} value={l.consumption} onChange={(e) => setLine(l.key, { consumption: e.target.value })} placeholder="pl. 148 / átalány" className={`${inputClass} w-28 min-w-0`} />
                          <input name={`consumption_unit__${i}`} value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value })} placeholder="egys." className={`${inputClass} w-16 px-2`} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        <input name={`net_amount__${i}`} inputMode="decimal" value={l.net} onChange={(e) => setLine(l.key, { net: e.target.value })} className={`${inputClass} w-28`} />
                      </td>
                      <td className="px-2 py-1.5">
                        <select name={`vat_rate__${i}`} value={l.vat} onChange={(e) => setLine(l.key, { vat: e.target.value })} className={`${inputClass} w-auto`}>
                          {VAT_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          name={`gross_amount__${i}`}
                          inputMode="decimal"
                          value={l.gross}
                          onChange={(e) => setLine(l.key, { gross: e.target.value })}
                          placeholder={g !== null && !l.gross ? g.toLocaleString("hu-HU") : "üresen: nettó + ÁFA"}
                          className={`${inputClass} w-32`}
                        />
                      </td>
                      {!bill && (
                        <td className="px-2 py-1.5 text-center">
                          <input
                            type="checkbox"
                            name={`not_rebilled__${i}`}
                            checked={l.noRebill}
                            onChange={(e) => setLine(l.key, { noRebill: e.target.checked })}
                            aria-label={`${i + 1}. sor: nem számlázzuk tovább`}
                            className="h-4 w-4"
                          />
                        </td>
                      )}
                      {!bill && (
                        <td className="py-1.5 pl-1">
                          <button type="button" title="Sor törlése" onClick={() => removeLine(l.key)} className="rounded p-1 text-muted hover:bg-danger/10 hover:text-danger">
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {lines.length > 1 && (
                <tfoot>
                  <tr className="border-t border-border text-xs">
                    <td colSpan={6} className="py-1.5 pr-2 text-right text-muted">
                      A számla bruttó összesen:
                    </td>
                    <td className="px-2 py-1.5 font-semibold tabular-nums">
                      {total.toLocaleString("hu-HU")} Ft
                      {rebillTotal !== total && <div className="font-normal text-muted">továbbszámlázandó: {rebillTotal.toLocaleString("hu-HU")} Ft</div>}
                    </td>
                    <td />
                    <td />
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
          {bill ? "Nem releváns — nem számlázzuk tovább, a bérlő nem fizeti (pl. a bérleti díj tartalmazza)" : "Egyik sort sem számlázzuk tovább (nem releváns, a bérlő nem fizeti) — soronként a táblázatban is jelölhető"}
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
          <Button type="submit" disabled={isPending || !lines.length}>
            {isPending ? "Mentés…" : bill ? "Módosítás mentése" : lines.length > 1 ? `${lines.length} rezsi-tétel rögzítése` : "Rezsi-tétel rögzítése"}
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
  const irrelevantButton = (
    <button
      type="button"
      disabled={isPending}
      onClick={() => run(() => markUtilityBill(bill.id, "irrelevant"))}
      title="Nem releváns: nem számlázzuk tovább, és a bérlőtől sem várjuk a fizetést"
      className="w-fit text-[11px] text-muted-subtle hover:text-foreground"
    >
      nem releváns
    </button>
  );
  if (bill.not_rebilled)
    return (
      <span className="flex flex-col gap-0.5 text-xs text-muted">
        {bill.rebill_invoice_number && <span className="tabular-nums">{bill.rebill_invoice_number}</span>}
        <button type="button" disabled={isPending} onClick={() => run(() => markUtilityBill(bill.id, "undo_irrelevant"))} className="w-fit text-[11px] hover:text-foreground" title="A jelölés visszavonása">
          ↺ visszavonás
        </button>
        {error && <span className="text-danger">{error}</span>}
      </span>
    );
  if (!bill.rebill_invoice_number)
    return (
      <span className="flex items-center gap-1">
        <input value={nr} onChange={(e) => setNr(e.target.value)} placeholder="számlaszám" className="w-28 rounded border border-border bg-transparent px-1.5 py-0.5 text-xs" />
        <button type="button" disabled={isPending || !nr.trim()} onClick={() => run(() => markUtilityBill(bill.id, "rebilled", nr))} className="rounded bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent-hover disabled:opacity-50">
          Kiszámláztuk
        </button>
        {irrelevantButton}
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
      {!bill.rebill_paid_date && irrelevantButton}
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
