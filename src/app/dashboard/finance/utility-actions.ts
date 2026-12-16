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
 * Rezsi-tétel(ek) felvétele / módosítása. Egy szolgáltatói számlán több közmű is lehet: a
 * `utilities` mező (vesszővel) sorolja fel őket, közművenként `consumption__<közmű>`,
 * `net_amount__<közmű>` … mezőkkel — mindegyikből külön tétel lesz, közös fejadatokkal.
 * Az `id` mezővel egy meglévő tételt módosít (ilyenkor egy közmű adható meg).
 * Visszaadja a mentett tételek számát.
 */
export async function saveUtilityBill(formData: FormData): Promise<number> {
  const profile = await requireOwnerOrAdmin();
  const id = str(formData, "id");
  const companyId = str(formData, "company_id");
  const lodgingId = str(formData, "lodging_id") || null;
  if (!UUID_RE.test(companyId)) throw new Error("Válaszd ki a céget");
  if (lodgingId && !UUID_RE.test(lodgingId)) throw new Error("Érvénytelen szállás");
  // Régi (egy közműves) űrlap: „utility” mező, utótag nélküli összegmezők
  const list = str(formData, "utilities") ? str(formData, "utilities").split(",") : [str(formData, "utility")];
  const utilities = [...new Set(list.map((u) => u.trim()).filter(Boolean))] as UtilityKind[];
  if (!utilities.length) throw new Error("Jelöld be, milyen közmű(vek) van(nak) a számlán");
  for (const u of utilities) if (!(u in UTILITY_LABELS)) throw new Error("Ismeretlen közmű: " + u);
  if (UUID_RE.test(id) && utilities.length !== 1) throw new Error("Szerkesztésnél egy közmű adható meg");
  const start = date(formData, "period_start");
  const end = date(formData, "period_end");
  if (start && end && end < start) throw new Error("Az időszak vége nem lehet a kezdete előtt");
  const multi = str(formData, "utilities") !== "";
  const field = (k: string, u: UtilityKind) => (multi ? `${k}__${u}` : k);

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
    units: str(formData, "units") || null,
    notes: str(formData, "notes") || null,
    updated_at: new Date().toISOString(),
  };
  const rows = utilities.map((utility) => {
    const net = parseAmount(formData.get(field("net_amount", utility)));
    const rawVat = str(formData, field("vat_rate", utility));
    const vat = rawVat === "" ? null : Number(rawVat);
    let gross = parseAmount(formData.get(field("gross_amount", utility)));
    if (gross === null && net !== null) gross = Math.round(net * (1 + (vat ?? 0) / 100));
    if (gross === null && net === null) throw new Error(`Add meg az összeget: ${UTILITY_LABELS[utility]} (nettó vagy bruttó)`);
    const rawConsumption = str(formData, field("consumption", utility));
    const consumption = parseAmount(rawConsumption);
    return {
      ...common,
      utility,
      consumption,
      consumption_unit: str(formData, field("consumption_unit", utility)) || null,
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
export async function markUtilityBill(id: string, action: "rebilled" | "tenant_paid" | "undo_paid", invoiceNumber?: string) {
  await requireOwnerOrAdmin();
  if (!UUID_RE.test(id)) return;
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (action === "rebilled") {
    const nr = (invoiceNumber ?? "").trim();
    if (!nr) throw new Error("Írd be a továbbszámlázó számla számát");
    update.rebill_invoice_number = nr;
    update.not_rebilled = false;
  } else if (action === "tenant_paid") update.rebill_paid_date = todayIso();
  else update.rebill_paid_date = null;
  const supabase = await createClient();
  const { error } = await supabase.from("finance_utility_bills").update(update).eq("id", id);
  if (error) throw error;
  revalidate();
}
