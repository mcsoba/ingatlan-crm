"use client";

import { useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { createMachineEntry } from "../machine-actions";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/styles";
import { PAYMENT_METHOD_LABELS, VAT_OPTIONS, computeGross, formatMoney, parseAmount } from "@/lib/finance";

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1 text-xs text-muted ${className}`}>
      {label}
      {children}
    </label>
  );
}

/** Gépbérlési tétel rögzítése: bérbeadás (bevétel) vagy bérlés (költség), nettó + ÁFA. */
export function MachineForm({ companyId, partners, today }: { companyId: string; partners: string[]; today: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [direction, setDirection] = useState<"out" | "in">("out");
  const [paid, setPaid] = useState(false);
  const [net, setNet] = useState("");
  const [vat, setVat] = useState("27");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const netNum = parseAmount(net);
  const preview = netNum && netNum > 0 ? computeGross(netNum, vat === "" ? null : Number(vat), "HUF").gross : null;

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-3"
      action={(fd) =>
        startTransition(async () => {
          setError(null);
          setSaved(null);
          try {
            await createMachineEntry(fd);
            setSaved(`Rögzítve: ${fd.get("counterparty_name")} — ${fd.get("description")}`);
            for (const name of ["counterparty_name", "description", "invoice_number", "notes", "due_date", "paid_date"]) {
              const el = formRef.current?.elements.namedItem(name) as HTMLInputElement | null;
              if (el) el.value = "";
            }
            setNet("");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Nem sikerült menteni");
          }
        })
      }
    >
      <input type="hidden" name="company_id" value={companyId} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Mi történt?">
          <select name="direction" value={direction} onChange={(e) => setDirection(e.target.value as "out" | "in")} className={inputClass}>
            <option value="out">Bérbe adtuk (bevétel)</option>
            <option value="in">Béreltük (költség)</option>
          </select>
        </Field>
        <Field label={direction === "out" ? "Kinek? *" : "Kitől? *"}>
          <input name="counterparty_name" required list="machine-partners" placeholder={direction === "out" ? "bérlő cég" : "gépkölcsönző"} className={inputClass} />
          <datalist id="machine-partners">
            {partners.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Field>
        <Field label="Milyen gép / időszak? *" className="sm:col-span-2">
          <input name="description" required placeholder="pl. ollós emelő, 2026. december" className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Nettó összeg (Ft) *">
          <input name="net_amount" required inputMode="decimal" placeholder="0" value={net} onChange={(e) => setNet(e.target.value)} className={inputClass} />
          <span className="text-[11px] text-muted-subtle">{preview ? `Bruttó: ${formatMoney(preview)}` : " "}</span>
        </Field>
        <Field label="ÁFA">
          <select name="vat_rate" value={vat} onChange={(e) => setVat(e.target.value)} className={inputClass}>
            {VAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Dátum (számla kelte)">
          <input type="date" name="issue_date" defaultValue={today} className={inputClass} />
        </Field>
        <Field label="Számlaszám (ha van)">
          <input name="invoice_number" className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={direction === "out" ? "Megérkezett a pénz?" : "Kifizettük?"}>
          <select name="paid" value={paid ? "yes" : "no"} onChange={(e) => setPaid(e.target.value === "yes")} className={`${inputClass} ${paid ? "text-success" : "text-danger"}`}>
            <option value="no">✗ Még nem</option>
            <option value="yes">✓ Igen</option>
          </select>
        </Field>
        {paid ? (
          <Field label="Fizetés napja">
            <input type="date" name="paid_date" className={inputClass} />
            <span className="text-[11px] text-muted-subtle">Üresen = a dátum</span>
          </Field>
        ) : (
          <Field label="Fizetési határidő">
            <input type="date" name="due_date" className={inputClass} />
            <span className="text-[11px] text-muted-subtle">Üresen = a dátum</span>
          </Field>
        )}
        <Field label="Fizetés módja">
          <select name="payment_method" defaultValue="transfer" className={inputClass}>
            {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Megjegyzés">
          <input name="notes" placeholder="pl. helyszín, rendszám" className={inputClass} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {saved && (
          <span className="inline-flex items-center gap-1 text-xs text-success">
            <Check className="h-3.5 w-3.5" />
            {saved}
          </span>
        )}
        {error && <span className="text-xs text-danger">{error}</span>}
        <Button type="submit" disabled={isPending}>
          {isPending ? "Mentés…" : "Gépbérlés rögzítése"}
        </Button>
      </div>
    </form>
  );
}
