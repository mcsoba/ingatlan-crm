// Rezsi-nyilvántartás: közös típusok és feliratok (kliens és szerver is használja).

export type UtilityKind = "water" | "heating" | "electricity" | "gas" | "internet" | "waste" | "common" | "cleaning" | "other";

export const UTILITY_LABELS: Record<UtilityKind, string> = {
  water: "Víz",
  heating: "Távhő / fűtés",
  electricity: "Villamosenergia",
  gas: "Gáz",
  internet: "Internet",
  waste: "Szemétszállítás",
  common: "Közös költség",
  cleaning: "Takarítás",
  other: "Egyéb",
};

export const UTILITY_UNITS: Partial<Record<UtilityKind, string>> = {
  water: "m3",
  heating: "GJ",
  electricity: "kWh",
  gas: "m3",
  internet: "hó",
};

export const UTILITY_SELECT =
  "id, company_id, lodging_id, utility, period_start, period_end, period_text, consumption, consumption_unit, consumption_text, net_amount, vat_rate, gross_amount, supplier_invoice, paid_date, rebill_invoice_number, rebill_paid_date, not_rebilled, units, notes";

export type UtilityBill = {
  id: string;
  company_id: string;
  lodging_id: string | null;
  utility: UtilityKind;
  period_start: string | null;
  period_end: string | null;
  period_text: string | null;
  consumption: number | null;
  consumption_unit: string | null;
  consumption_text: string | null;
  net_amount: number | null;
  vat_rate: number | null;
  gross_amount: number | null;
  supplier_invoice: string | null;
  paid_date: string | null;
  rebill_invoice_number: string | null;
  rebill_paid_date: string | null;
  not_rebilled: boolean;
  units: string | null;
  notes: string | null;
};

export type UtilityState = "to_rebill" | "rebilled_open" | "done" | "not_rebilled";

/** Hol tart a tétel: továbbszámlázandó → kiszámlázva, a bérlő még nem fizette → rendezve. */
export function utilityState(b: Pick<UtilityBill, "rebill_invoice_number" | "rebill_paid_date" | "not_rebilled">): UtilityState {
  if (b.not_rebilled) return "not_rebilled";
  if (!b.rebill_invoice_number) return "to_rebill";
  return b.rebill_paid_date ? "done" : "rebilled_open";
}

export const UTILITY_STATE_LABELS: Record<UtilityState, string> = {
  to_rebill: "Továbbszámlázandó",
  rebilled_open: "Kiszámlázva, a bérlő még nem fizette",
  done: "Rendezve",
  not_rebilled: "Nem releváns — nem számlázzuk tovább, a bérlő nem fizeti",
};
