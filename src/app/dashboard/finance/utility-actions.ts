"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerOrAdmin } from "@/lib/agency";
import { parseAmount, todayIso } from "@/lib/finance";
import { UTILITY_LABELS, type UtilityKind } from "@/lib/finance-utility";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const date = (fd: FormData, k: string) => (DATE_RE.test(str(fd, k)) ? str(fd, k) : null);
const revalidate = () => revalidatePath("/dashboard/finance", "layout");

/**
 * Rezsi-tétel(ek) felvétele / módosítása. Egy szolgáltatói számlán több sor lehet, akár azonos
 * kategóriából is (pl. három távhő-mérő három lakásra): a `line_count` mező adja a sorok számát,
 * soronként `utility__<i>`, `units__<i>`, `consumption__<i>`, `net_amount__<i>` … mezőkkel —
 * mindegyikből külön tétel lesz, közös fejadatokkal. Az `id` mezővel egy meglévő tételt módosít
 * (ilyenkor egy sor adható meg). Visszaadja a mentett tételek számát.
 */
export async function saveUtilityBill(formData: FormData): Promise<number> {
  const profile = await requireOwnerOrAdmin();
  const id = str(formData, "id");
  const companyId = str(formData, "company_id");
  const lodgingId = str(formData, "lodging_id") || null;
  if (!UUID_RE.test(companyId)) throw new Error("Válaszd ki a céget");
  if (lodgingId && !UUID_RE.test(lodgingId)) throw new Error("Érvénytelen szállás");
  const count = Number(str(formData, "line_count"));
  if (!Number.isInteger(count) || count < 1 || count > 50) throw new Error("Adj hozzá legalább egy sort a számlához");
  if (UUID_RE.test(id) && count !== 1) throw new Error("Szerkesztésnél egy sor adható meg");
  const start = date(formData, "period_start");
  const end = date(formData, "period_end");
  if (start && end && end < start) throw new Error("Az időszak vége nem lehet a kezdete előtt");
  const commonUnits = str(formData, "units") || null;

  const common = {
    agency_id: profile.agency_id,
    company_id: companyId,
    lodging_id: lodgingId,
    period_start: start,
    period_end: end,
    supplier_invoice: str(formData, "supplier_invoice") || null,
    paid_date: date(formData, "paid_date"),
    rebill_invoice_number: str(formData, "rebill_invoice_number") || null,
    rebill_paid_date: date(formData, "rebill_paid_date"),
    not_rebilled: str(formData, "not_rebilled") === "on",
    notes: str(formData, "notes") || null,
    updated_at: new Date().toISOString(),
  };
  const rows = Array.from({ length: count }, (_, i) => {
    const f = (k: string) => `${k}__${i}`;
    const utility = str(formData, f("utility")) as UtilityKind;
    if (!(utility in UTILITY_LABELS)) throw new Error(`${i + 1}. sor: válassz kategóriát`);
    const label = `${i + 1}. sor (${UTILITY_LABELS[utility]})`;
    const net = parseAmount(formData.get(f("net_amount")));
    const rawVat = str(formData, f("vat_rate"));
    const vat = rawVat === "" ? null : Number(rawVat);
    let gross = parseAmount(formData.get(f("gross_amount")));
    if (gross === null && net !== null) gross = Math.round(net * (1 + (vat ?? 0) / 100));
    if (gross === null && net === null) throw new Error(`Add meg az összeget: ${label} (nettó vagy bruttó)`);
    const rawConsumption = str(formData, f("consumption"));
    const consumption = parseAmount(rawConsumption);
    return {
      ...common,
      utility,
      units: str(formData, f("units")) || commonUnits,
      // Soronkénti számlaszám (több befizetés egy rögzítésben); üresen a közös
      supplier_invoice: str(formData, f("supplier_invoice")) || common.supplier_invoice,
      // Soronként is jelölhető, hogy ezt a sort nem számlázzuk tovább
      not_rebilled: common.not_rebilled || str(formData, f("not_rebilled")) === "on",
      consumption,
      consumption_unit: str(formData, f("consumption_unit")) || null,
      consumption_text: consumption === null ? rawConsumption || null : null,
      net_amount: net,
      vat_rate: vat,
      gross_amount: gross,
    };
  });
  const supabase = await createClient();
  const { error } = UUID_RE.test(id)
    ? await supabase.from("finance_utility_bills").update(rows[0]).eq("id", id)
    : await supabase.from("finance_utility_bills").insert(rows);
  if (error) throw error;
  revalidate();
  return rows.length;
}

export async function deleteUtilityBill(id: string) {
  await requireOwnerOrAdmin();
  if (!UUID_RE.test(id)) return;
  const supabase = await createClient();
  const { error } = await supabase.from("finance_utility_bills").delete().eq("id", id);
  if (error) throw error;
  revalidate();
}

/** Gyors jelölés a listából: továbbszámlázva (számlaszám) / a bérlő kifizette (ma) / visszavonás. */
export async function markUtilityBill(id: string, action: "rebilled" | "tenant_paid" | "undo_paid" | "irrelevant" | "undo_irrelevant", invoiceNumber?: string) {
  await requireOwnerOrAdmin();
  if (!UUID_RE.test(id)) return;
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (action === "rebilled") {
    const nr = (invoiceNumber ?? "").trim();
    if (!nr) throw new Error("Írd be a továbbszámlázó számla számát");
    update.rebill_invoice_number = nr;
    update.not_rebilled = false;
  } else if (action === "irrelevant") update.not_rebilled = true;
  else if (action === "undo_irrelevant") update.not_rebilled = false;
  else if (action === "tenant_paid") update.rebill_paid_date = todayIso();
  else update.rebill_paid_date = null;
  const supabase = await createClient();
  const { error } = await supabase.from("finance_utility_bills").update(update).eq("id", id);
  if (error) throw error;
  revalidate();
}
