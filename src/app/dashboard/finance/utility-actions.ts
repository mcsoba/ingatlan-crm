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

/** Rezsi-tétel felvétele / módosítása (az `id` mezővel módosít). */
export async function saveUtilityBill(formData: FormData) {
  const profile = await requireOwnerOrAdmin();
  const id = str(formData, "id");
  const companyId = str(formData, "company_id");
  const lodgingId = str(formData, "lodging_id") || null;
  const utility = str(formData, "utility") as UtilityKind;
  if (!UUID_RE.test(companyId)) throw new Error("Válaszd ki a céget");
  if (lodgingId && !UUID_RE.test(lodgingId)) throw new Error("Érvénytelen szállás");
  if (!(utility in UTILITY_LABELS)) throw new Error("Válaszd ki a közművet");
  const net = parseAmount(formData.get("net_amount"));
  const rawVat = str(formData, "vat_rate");
  const vat = rawVat === "" ? null : Number(rawVat);
  let gross = parseAmount(formData.get("gross_amount"));
  if (gross === null && net !== null) gross = Math.round(net * (1 + (vat ?? 0) / 100));
  if (gross === null && net === null) throw new Error("Add meg az összeget (nettó vagy bruttó)");
  const consumption = parseAmount(formData.get("consumption"));
  const start = date(formData, "period_start");
  const end = date(formData, "period_end");
  if (start && end && end < start) throw new Error("Az időszak vége nem lehet a kezdete előtt");
  const payload = {
    agency_id: profile.agency_id,
    company_id: companyId,
    lodging_id: lodgingId,
    utility,
    period_start: start,
    period_end: end,
    consumption,
    consumption_unit: str(formData, "consumption_unit") || null,
    consumption_text: consumption === null ? str(formData, "consumption") || null : null,
    net_amount: net,
    vat_rate: vat,
    gross_amount: gross,
    supplier_invoice: str(formData, "supplier_invoice") || null,
    paid_date: date(formData, "paid_date"),
    rebill_invoice_number: str(formData, "rebill_invoice_number") || null,
    rebill_paid_date: date(formData, "rebill_paid_date"),
    not_rebilled: str(formData, "not_rebilled") === "on",
    units: str(formData, "units") || null,
    notes: str(formData, "notes") || null,
    updated_at: new Date().toISOString(),
  };
  const supabase = await createClient();
  const { error } = UUID_RE.test(id)
    ? await supabase.from("finance_utility_bills").update(payload).eq("id", id)
    : await supabase.from("finance_utility_bills").insert(payload);
  if (error) throw error;
  revalidate();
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
