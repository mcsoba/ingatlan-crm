"use client";

import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { saveInvoice } from "./actions";
import type { PersonOption } from "./data";
import { VatRateInput } from "./vat-fields";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { HelpTooltip } from "@/components/ui/help-tooltip";
import { PersonSelect } from "./person-select";
import { fieldGroupClass, inputClass, labelClass, sectionLabelClass } from "@/components/ui/styles";
import {
  CATEGORIES,
  DOC_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  VAT_OPTIONS,
  computeGross,
  formatMoney,
  parseAmount,
  roundMoney,
  szjaAmount,
  type Currency,
  type Direction,
  type InvoiceRow,
  SZJA_MODE_LABELS,
  szjaMode,
  type SzjaMode,
  type VatLine,
} from "@/lib/finance";

type Option = { id: string; name: string };

function Field({ label, children, hint, help }: { label: string; children: React.ReactNode; hint?: string; help?: string }) {
  return (
    <label className={fieldGroupClass}>
      <span className={`${labelClass} inline-flex items-center gap-1`}>
        {label}
        {help && <HelpTooltip text={help} />}
      </span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

function amountText(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  return String(n).replace(".", ",");
}

type AmountLine = { key: number; net: string; rate: string; grossOverride: string | null };

/** Az Összeg blokk kezdő sorai: tárolt bontás, vagy a tétel egyetlen sora (új tételnél üres sor). */
function initialLines(invoice: InvoiceRow | undefined, vatLines: VatLine[] | null, direction: Direction): AmountLine[] {
  const currency = invoice?.currency ?? "HUF";
  const line = (key: number, net: number, rate: number | null, gross: number): AmountLine => ({
    key,
    net: amountText(net),
    rate: rate === null ? "" : String(Number(rate)),
    // A bruttó addig számolódik, amíg kézzel át nem írják
    grossOverride: gross !== computeGross(net, rate, currency).gross ? amountText(gross) : null,
  });
  if (vatLines?.length) return vatLines.map((l, i) => line(i, l.net, l.rate, l.gross));
  if (invoice) {
    return [line(0, Number(invoice.net_amount), invoice.vat_rate === null ? null : Number(invoice.vat_rate), Number(invoice.gross_amount))];
  }
  return [{ key: 0, net: "", rate: direction === "out" ? "0" : "27", grossOverride: null }];
}

export function InvoiceForm({
  invoice,
  companies,
  partners,
  lodgings = [],
  people = [],
  vatLines = null,
  notRelevant = false,
  defaultDirection,
  defaultCompanyId,
  returnTo,
}: {
  invoice?: InvoiceRow;
  companies: Option[];
  properties?: { id: string; address: string }[];
  partners: string[];
  lodgings?: { id: string; address: string }[];
  people?: PersonOption[];
  /** Vegyes ÁFA-kulcsú számla sorai (0059) — szerkesztéskor */
  vatLines?: VatLine[] | null;
  /** „Nem releváns” jelölés (0058) */
  notRelevant?: boolean;
  defaultDirection: Direction;
  defaultCompanyId?: string;
  returnTo: string;
}) {
  const [direction, setDirection] = useState<Direction>(invoice?.direction ?? defaultDirection);
  const [companyId, setCompanyId] = useState(invoice?.company_id ?? defaultCompanyId ?? companies[0]?.id ?? "");
  // A cég aktív személyei + a tételhez már kötött (akár kilépett) személy
  const companyPeople = people.filter((p) => p.company_id === companyId && (!p.end_date || p.id === invoice?.person_id));
  const [currency, setCurrency] = useState<Currency>(invoice?.currency ?? "HUF");
  const [lines, setLines] = useState<AmountLine[]>(() => initialLines(invoice, vatLines, direction));
  const nextKey = useRef(lines.length);
  const [szja, setSzja] = useState<SzjaMode>(invoice ? szjaMode(invoice) : "none");

  const calc = lines.map((l) => {
    const netNum = roundMoney(parseAmount(l.net) ?? 0, currency);
    const computed = computeGross(netNum, l.rate === "" ? null : Number(l.rate), currency);
    const gross = l.grossOverride !== null ? roundMoney(parseAmount(l.grossOverride) ?? 0, currency) : computed.gross;
    return { net: netNum, computed, gross };
  });
  const netTotal = roundMoney(calc.reduce((sum, c) => sum + c.net, 0), currency);
  const grossNum = roundMoney(calc.reduce((sum, c) => sum + c.gross, 0), currency);
  const setLine = (key: number, patch: Partial<AmountLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () =>
    setLines((ls) => [...ls, { key: nextKey.current++, net: "", rate: ls[ls.length - 1]?.rate === "27" ? "0" : "27", grossOverride: null }]);
  const withheld = direction === "in" && szja !== "none" ? szjaAmount(grossNum, currency) : 0;

  return (
    <form action={saveInvoice} className="flex flex-col gap-5">
      {invoice && <input type="hidden" name="id" value={invoice.id} />}
      <input type="hidden" name="return_to" value={returnTo} />
      {/* Adószám, ingatlan és helyszín a partnernél van nyilvántartva — a régi tételek adata megmarad */}
      <input type="hidden" name="counterparty_tax_number" value={invoice?.counterparty_tax_number ?? ""} />
      <input type="hidden" name="property_id" value={invoice?.property_id ?? ""} />
      <input type="hidden" name="location" value={invoice?.location ?? ""} />
      <input type="hidden" name="is_planned" value={invoice?.is_planned ? "1" : "0"} />

      <Card className="flex flex-col gap-4 p-5">
        <div className={sectionLabelClass}>Alapadatok</div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Cég">
            <select name="company_id" required value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={inputClass}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Irány" help="Kimenő: mi állítottuk ki, nekünk fizetnek (bevétel). Bejövő: nekünk állították ki, mi fizetünk (kiadás).">
            <select
              name="direction"
              value={direction}
              onChange={(e) => setDirection(e.target.value as Direction)}
              className={inputClass}
            >
              <option value="out">Kimenő — mi számlázunk (bevétel)</option>
              <option value="in">Bejövő — nekünk számláznak (kiadás)</option>
            </select>
          </Field>
          <Field label="Bizonylat" help="Díjbekérő: fizetési felszólítás, még nem számla — a végleges számla a fizetés után jön. Bizonylat nélkül: pl. bér, adó, bankköltség, készpénzfelvétel.">
            <select name="doc_type" defaultValue={invoice?.doc_type ?? "invoice"} className={inputClass}>
              {Object.entries(DOC_TYPE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Kategória" help="Ez alapján készül a kiadások / bevételek kimutatása. Ha nem tudod, válaszd az „Egyéb”-et.">
            <select name="category" defaultValue={invoice?.category ?? (direction === "out" ? "rent" : "other")} className={inputClass}>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field
            label={direction === "out" ? "Vevő (számla címzettje) *" : "Kiállító / partner *"}
            help="Ha egy szállás bérbeadója vagy bérlője, az adószámát onnan veszi"
          >
            <input
              name="counterparty_name"
              required
              list="finance-partners"
              defaultValue={invoice?.counterparty_name}
              className={inputClass}
            />
            <datalist id="finance-partners">
              {partners.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Field>
          <Field label="Számla tartalma *">
            <input
              name="description"
              required
              defaultValue={invoice?.description}
              placeholder="pl. ingatlan bérleti díj, továbbszámlázott rezsi, takarítószerek"
              className={inputClass}
            />
          </Field>
          <Field label="Számla sorszáma" hint={invoice?.is_planned ? "Kiállítás után írd be — ezzel kerül ki a „Számlázandó” listából" : undefined}>
            <input name="invoice_number" defaultValue={invoice?.invoice_number ?? ""} className={inputClass} />
          </Field>
          {lodgings.length > 0 && (
            <Field label="Szállás (opcionális)" help="Melyik szálláshoz tartozik (bérleti díj, rezsi, kaució) — a szállás adatlapján így minden tétel egy helyen látszik">
              <select name="lodging_id" defaultValue={invoice?.lodging_id ?? ""} className={inputClass}>
                <option value="">—</option>
                {lodgings.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.address}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field
            label="Személy (opcionális)"
            help="Kategóriától függetlenül egy személyhez köthető (pl. cégtulajdonos, tag, munkatárs) — a Kiadások / Bevételek listája személyre szűrhető"
          >
            <PersonSelect
              key={companyId}
              people={companyPeople.map((p) => ({ id: p.id, name: p.end_date ? `${p.name} (kilépett)` : p.name }))}
              defaultValue={invoice?.company_id === companyId ? (invoice?.person_id ?? "") : ""}
              inputClass={inputClass}
            />
          </Field>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <div className={sectionLabelClass}>Dátumok</div>
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Field label="Időszak kezdete">
            <input type="date" name="period_start" defaultValue={invoice?.period_start ?? ""} className={inputClass} />
          </Field>
          <Field label="Időszak vége">
            <input type="date" name="period_end" defaultValue={invoice?.period_end ?? ""} className={inputClass} />
          </Field>
          <Field label="Kelte / dátum *" help="A számlán szereplő kiállítási dátum; bizonylat nélküli tételnél a pénzmozgás napja.">
            <input type="date" name="issue_date" required defaultValue={invoice?.issue_date ?? ""} className={inputClass} />
          </Field>
          <Field label="Teljesítés" help="A számlán szereplő teljesítési dátum (bérleti díjnál általában az időszak eleje vagy a kiállítás napja). Ha nem tudod, hagyd üresen.">
            <input type="date" name="fulfillment_date" defaultValue={invoice?.fulfillment_date ?? ""} className={inputClass} />
          </Field>
          <Field label="Fizetési határidő">
            <input type="date" name="due_date" defaultValue={invoice?.due_date ?? ""} className={inputClass} />
          </Field>
          <Field label="Fizetés módja">
            <select name="payment_method" defaultValue={invoice?.payment_method ?? "transfer"} className={inputClass}>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <div className={sectionLabelClass}>Összeg</div>
        <input type="hidden" name="line_count" value={lines.length} />
        {lines.map((l, i) => {
          const c = calc[i];
          return (
            <div key={l.key} className="grid items-start gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {i === 0 ? (
                <Field label="Pénznem">
                  <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className={inputClass}>
                    <option value="HUF">Forint (HUF)</option>
                    <option value="EUR">Euró (EUR)</option>
                  </select>
                </Field>
              ) : (
                <div className="flex items-center justify-between gap-2 sm:pt-7">
                  <span className="text-sm text-muted">{i + 1}. sor</span>
                  <button
                    type="button"
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-danger-soft hover:text-danger"
                    aria-label={`${i + 1}. sor törlése`}
                  >
                    <X className="h-3.5 w-3.5" /> Törlés
                  </button>
                </div>
              )}
              <Field label="Nettó">
                <input name={`net_amount__${i}`} inputMode="decimal" value={l.net} onChange={(e) => setLine(l.key, { net: e.target.value })} className={inputClass} />
              </Field>
              <Field
                label="ÁFA-kulcs"
                help={
                  i === 0
                    ? "Lakásbérleti díj általában ÁFA-mentes (0% / AAM). Magánszemély bérbeadónál: „Nincs ÁFA”. A legtöbb szolgáltatás és termék 27%. Ha a számlán több ÁFA-kulcs szerepel (pl. egy rész 27%, egy rész mentes), adj hozzá sort."
                    : undefined
                }
              >
                <VatRateInput value={l.rate} onChange={(rate) => setLine(l.key, { rate })} options={VAT_OPTIONS} name={`vat_rate__${i}`} />
              </Field>
              <Field label="ÁFA">
                <input disabled value={formatMoney(c.gross - c.net, currency)} className={`${inputClass} opacity-70`} />
              </Field>
              <Field label="Bruttó" hint={l.grossOverride !== null ? "Kézzel megadva" : "Automatikusan számolva — átírható"}>
                <input
                  name={`gross_amount__${i}`}
                  inputMode="decimal"
                  value={l.grossOverride ?? amountText(c.computed.gross)}
                  onChange={(e) => setLine(l.key, { grossOverride: e.target.value })}
                  className={inputClass}
                />
              </Field>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={addLine}
            className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-3 py-1.5 text-sm text-muted hover:border-accent hover:text-foreground"
          >
            <Plus className="h-4 w-4" /> Sor hozzáadása (más ÁFA-kulccsal)
          </button>
          {lines.length > 1 && (
            <span className="text-sm text-foreground">
              Összesen: nettó <strong>{formatMoney(netTotal, currency)}</strong> · ÁFA <strong>{formatMoney(grossNum - netTotal, currency)}</strong> · bruttó{" "}
              <strong>{formatMoney(grossNum, currency)}</strong>
            </span>
          )}
        </div>
        {direction === "in" && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">Bérleti díj utáni SZJA</span>
            <select name="szja_mode" value={szja} onChange={(e) => setSzja(e.target.value as SzjaMode)} className={inputClass}>
              {(Object.keys(SZJA_MODE_LABELS) as SzjaMode[]).map((m) => (
                <option key={m} value={m}>
                  {SZJA_MODE_LABELS[m]}
                </option>
              ))}
            </select>
            {szja === "withheld" && (
              <span className="text-xs text-muted">
                Levont SZJA: {formatMoney(withheld, currency)} · Ténylegesen fizetendő: {formatMoney(grossNum - withheld, currency)}
              </span>
            )}
            {szja === "on_top" && (
              <span className="text-xs text-muted">
                A bérbeadónak: {formatMoney(grossNum, currency)} · SZJA a NAV-nak felül: {formatMoney(withheld, currency)} · Összes költség: {formatMoney(grossNum + withheld, currency)}
              </span>
            )}
          </label>
        )}
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <div className={sectionLabelClass}>Kifizetés és könyvelés</div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={direction === "out" ? "Kiegyenlítés dátuma" : "Kifizetés dátuma"}>
            <input type="date" name="paid_date" defaultValue={invoice?.paid_date ?? ""} className={inputClass} />
          </Field>
          <Field label="Ténylegesen fizetett összeg" hint="Üresen hagyva a fizetendő összeg számít" help="Csak akkor kell kitölteni, ha nem a teljes összeget fizették (pl. részlet, levonás).">
            <input name="paid_amount" inputMode="decimal" defaultValue={amountText(invoice?.paid_amount)} className={inputClass} />
          </Field>
          <Field label="Bank könyvelés dátuma" hint="A bankszámlakivonat alapján" help="Az a nap, amikor az összeg megjelent a bankszámlakivonaton. Ez az Excel „Bank könyvelés dátuma” oszlopa.">
            <input type="date" name="bank_booked_date" defaultValue={invoice?.bank_booked_date ?? ""} className={inputClass} />
          </Field>
        </div>
        <input type="hidden" name="not_relevant_field" value="1" />
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" name="not_relevant" defaultChecked={notRelevant} className="mt-0.5" />
          <span>
            Nem releváns — soha nem lesz kifizetve
            <span className="block text-xs text-muted">Információként a rendszerben marad, de nem jelez lejártként, és kimarad minden összegből.</span>
          </span>
        </label>
        <Field label="Megjegyzés">
          <textarea name="notes" rows={2} defaultValue={invoice?.notes ?? ""} className={inputClass} />
        </Field>
      </Card>

      <div className="flex justify-end">
        <Button type="submit">{invoice ? "Mentés" : "Tétel rögzítése"}</Button>
      </div>
    </form>
  );
}
