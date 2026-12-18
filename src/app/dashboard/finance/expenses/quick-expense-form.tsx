"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check } from "lucide-react";
import { createQuickExpense } from "../actions";
import { uploadReceipt } from "../receipt-upload";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { inputClass } from "@/components/ui/styles";
import { NetVatGrossFields } from "../vat-fields";
import { EXPENSE_ENTRY_CATEGORY_VALUES, LODGING_CATEGORY_VALUES, PAYMENT_METHOD_LABELS, categoryLabel } from "@/lib/finance";
import { PersonSelect } from "../person-select";

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 text-xs text-muted ${className}`}>
      {label}
      {children}
    </label>
  );
}

/** Egy kiadás pár mezővel + blokkfotó — a részletes számlaűrlap csak valódi számlánál kell. */
export function QuickExpenseForm({
  agencyId,
  companies,
  defaultCompanyId,
  partners,
  today,
  people = [],
  lodgings = [],
  persons = [],
}: {
  agencyId: string;
  companies: { id: string; name: string }[];
  defaultCompanyId?: string | null;
  partners: string[];
  today: string;
  /** A cégek személyei — készpénzes fizetésnél: ki fizette (Pénztár) */
  people?: { id: string; name: string; company_id: string }[];
  /** Szállások (bérleti díj / rezsi / kaució esetén választható) */
  lodgings?: { id: string; address: string; company_id: string }[];
  /** A cégek személyei — opcionálisan a tételhez köthetők (pl. tulajdonos) */
  persons?: { id: string; name: string; company_id: string; end_date: string | null }[];
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Fizetés állapota: kifizetve / még nincs / nem releváns (soha nem lesz kifizetve)
  const [payState, setPayState] = useState<"yes" | "no" | "irrelevant">("yes");
  const paid = payState === "yes";
  const [method, setMethod] = useState("card");
  const [companyId, setCompanyId] = useState(defaultCompanyId ?? companies[0]?.id ?? "");
  const companyPeople = people.filter((p) => p.company_id === companyId);
  const [category, setCategory] = useState<string>("supplies");
  const companyLodgings = lodgings.filter((l) => l.company_id === companyId);
  const withLodging = (LODGING_CATEGORY_VALUES as readonly string[]).includes(category);
  const companyPersons = persons.filter((p) => p.company_id === companyId && !p.end_date);
  // Az összeg-blokk újraindítása mentés után (nettó, ÁFA, pénznem alaphelyzetbe)
  const [amountKey, setAmountKey] = useState(0);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(null);
    const fd = new FormData(e.currentTarget);
    try {
      const id = await createQuickExpense(fd);
      let receiptError = "";
      for (const f of files) {
        try {
          await uploadReceipt(agencyId, id, f);
        } catch {
          receiptError = " — a blokkot nem sikerült feltölteni, az adatlapon pótolható";
        }
      }
      setSaved(`Rögzítve: ${fd.get("description")}${receiptError}`);
      // Cég, dátum és fizetési mód marad (sorozatos rögzítéshez), a többi ürül
      for (const name of ["description", "counterparty_name", "invoice_number", "notes", "fulfillment_date", "due_date", "paid_date"]) {
        const el = formRef.current?.elements.namedItem(name) as HTMLInputElement | null;
        if (el) el.value = "";
      }
      setFiles([]);
      setAmountKey((k) => k + 1);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nem sikerült menteni");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4">
      <form ref={formRef} onSubmit={submit} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Mire? *" className="sm:col-span-2">
            <input name="description" required placeholder="pl. tisztítószerek, üzemanyag, irodaszer" className={inputClass} />
          </Field>
          <Field label="Hol / kitől (opcionális)">
            <input name="counterparty_name" list="expense-partners" placeholder="pl. Tesco, MOL" className={inputClass} />
            <datalist id="expense-partners">
              {partners.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Field>
          <Field label="Cég">
            <select name="company_id" required value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={inputClass}>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <NetVatGrossFields key={amountKey} defaultRate="27" />
          <Field label="Kategória">
            <select name="category" value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
              {EXPENSE_ENTRY_CATEGORY_VALUES.map((v) => (
                <option key={v} value={v}>
                  {categoryLabel(v)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {withLodging && (
          <div className="grid gap-3 rounded-lg border border-border-subtle bg-background/40 p-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Szállás" className="sm:col-span-2">
              <select name="lodging_id" defaultValue="" className={inputClass}>
                <option value="">— nincs szálláshoz kötve —</option>
                {companyLodgings.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.address}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Időszak kezdete">
              <input type="date" name="period_start" className={inputClass} />
            </Field>
            <Field label="Időszak vége">
              <input type="date" name="period_end" className={inputClass} />
            </Field>
            <p className="text-[11px] text-muted sm:col-span-2 lg:col-span-4">
              A szállás és az időszak alapján a lista megmutatja, ki van-e már számlázva a bérlőnek ugyanarra a hónapra.
            </p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Fizetés módja">
            <select name="payment_method" value={method} onChange={(e) => setMethod(e.target.value)} className={inputClass}>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          {method === "cash" && companyPeople.length > 0 ? (
            <Field label="Ki fizette? (Pénztár)">
              <select name="cash_person_id" defaultValue="" className={inputClass}>
                <option value="">— később adom meg —</option>
                {companyPeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label="Számlaszám (ha van)">
            <input name="invoice_number" className={inputClass} />
          </Field>
          <Field label="Személy (opcionális)">
            <PersonSelect key={companyId} people={companyPersons} inputClass={inputClass} />
            <span className="text-[11px] text-muted-subtle">pl. tulajdonos, tag — a lista szűrhető rá</span>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Számla kelte / vásárlás napja">
            <input type="date" name="issue_date" defaultValue={today} className={inputClass} />
          </Field>
          <Field label="Teljesítés ideje">
            <input type="date" name="fulfillment_date" className={inputClass} />
            <span className="text-[11px] text-muted-subtle">Üresen = a kelte</span>
          </Field>
          <Field label="Fizetési határidő">
            <input type="date" name="due_date" className={inputClass} />
            <span className="text-[11px] text-muted-subtle">Üresen = a kelte</span>
          </Field>
          <Field label="Fizetés állapota">
            <select
              name="paid"
              value={payState}
              onChange={(e) => setPayState(e.target.value as "yes" | "no" | "irrelevant")}
              className={`${inputClass} ${paid ? "text-success" : payState === "no" ? "text-danger" : "text-muted"}`}
            >
              <option value="yes">✓ Ki van fizetve</option>
              <option value="no">✗ Még nincs kifizetve</option>
              <option value="irrelevant">— Nem releváns (soha nem lesz kifizetve)</option>
            </select>
          </Field>
          {paid ? (
            <Field label="Kifizetés dátuma">
              <input type="date" name="paid_date" className={inputClass} />
              <span className="text-[11px] text-muted-subtle">Üresen = a kelte</span>
            </Field>
          ) : (
            <div />
          )}
        </div>
        <Field label="Megjegyzés (opcionális)">
          <input name="notes" placeholder="pl. kinek vettük, melyik szállásra, ki fizette" className={inputClass} />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:border-accent"
          >
            <Camera className="h-4 w-4" />
            {files.length ? `${files.length} fájl kiválasztva` : "Blokk / számla fotója"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
          <div className="ml-auto flex items-center gap-3">
            {saved && (
              <span className="inline-flex items-center gap-1 text-xs text-success">
                <Check className="h-3.5 w-3.5" />
                {saved}
              </span>
            )}
            {error && <span className="text-xs text-danger">{error}</span>}
            <Button type="submit" disabled={busy}>
              {busy ? "Mentés…" : "Kiadás rögzítése"}
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}
