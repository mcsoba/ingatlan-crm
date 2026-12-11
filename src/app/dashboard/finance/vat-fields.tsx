"use client";

import { useState } from "react";
import { inputClass } from "@/components/ui/styles";
import { computeGross, formatMoney, parseAmount, roundMoney, type Currency } from "@/lib/finance";

export type VatOption = { value: string; label: string };

/** A gyorsrögzítők kulcsai — ritkább kulcs az „Egyéb…” mezőben írható be. */
export const QUICK_VAT_OPTIONS: VatOption[] = [
  { value: "0", label: "0%" },
  { value: "5", label: "5%" },
  { value: "27", label: "27%" },
];

/**
 * ÁFA-kulcs választó: a megadott kulcsok + „Egyéb…”, amivel tetszőleges % írható be.
 * Az érték a `name` nevű rejtett mezőben megy a szerverre (üres = nincs ÁFA).
 */
export function VatRateInput({
  value,
  onChange,
  options,
  name = "vat_rate",
}: {
  value: string;
  onChange: (value: string) => void;
  options: VatOption[];
  name?: string;
}) {
  const [custom, setCustom] = useState(!options.some((o) => o.value === value));
  return (
    <div className="flex gap-1.5">
      <select
        value={custom ? "custom" : value}
        onChange={(e) => {
          if (e.target.value === "custom") {
            setCustom(true);
            if (options.some((o) => o.value === value)) onChange("");
          } else {
            setCustom(false);
            onChange(e.target.value);
          }
        }}
        className={`${inputClass} min-w-0 ${custom ? "w-28 shrink-0" : "flex-1"}`}
        aria-label="ÁFA-kulcs"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        <option value="custom">Egyéb…</option>
      </select>
      {custom && (
        <div className="relative min-w-0 flex-1">
          <input
            inputMode="decimal"
            value={value}
            onChange={(e) => onChange(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""))}
            placeholder="pl. 18"
            aria-label="Egyéb ÁFA-kulcs (%)"
            className={`${inputClass} w-full pr-7`}
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>
        </div>
      )}
      <input type="hidden" name={name} value={value} />
    </div>
  );
}

/** A rögzítők mező-címkéje (ugyanaz a megjelenés, mint az űrlapokon). */
function Label({ text, hint, children }: { text: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {text}
      {children}
      {hint && <span className="text-[11px] text-muted-subtle">{hint}</span>}
    </label>
  );
}

/**
 * Gyorsrögzítő összeg-blokk: nettó + pénznem, ÁFA-kulcs, a bruttót kiszámolja.
 * Három rácscellát ad vissza (a hívó rácsába illeszkedik). Mezők: net_amount, currency, vat_rate.
 */
export function NetVatGrossFields({ defaultRate = "0" }: { defaultRate?: string }) {
  const [net, setNet] = useState("");
  const [rate, setRate] = useState(defaultRate);
  const [currency, setCurrency] = useState<Currency>("HUF");
  const netNum = parseAmount(net);
  const rateNum = rate === "" ? null : Number(rate);
  const { vat, gross } = computeGross(roundMoney(netNum ?? 0, currency), rateNum !== null && Number.isFinite(rateNum) ? rateNum : null, currency);

  return (
    <>
      <Label text="Nettó összeg *">
        <div className="flex gap-1.5">
          <input name="net_amount" required inputMode="decimal" placeholder="0" value={net} onChange={(e) => setNet(e.target.value)} className={`${inputClass} min-w-0 flex-1`} />
          <select name="currency" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className={`${inputClass} w-20 px-2`}>
            <option value="HUF">Ft</option>
            <option value="EUR">€</option>
          </select>
        </div>
      </Label>
      <Label text="ÁFA">
        <VatRateInput value={rate} onChange={setRate} options={QUICK_VAT_OPTIONS} />
      </Label>
      <Label text="Bruttó" hint={vat ? `ebből ÁFA: ${formatMoney(vat, currency)}` : rate === "0" ? "ÁFA-mentes: bruttó = nettó" : undefined}>
        <input readOnly tabIndex={-1} value={netNum === null ? "" : formatMoney(gross, currency)} placeholder="automatikusan" className={`${inputClass} font-medium opacity-80`} />
      </Label>
    </>
  );
}
