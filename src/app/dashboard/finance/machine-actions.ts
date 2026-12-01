"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerOrAdmin } from "@/lib/agency";
import { computeGross, parseAmount, roundMoney, todayIso, type Currency } from "@/lib/finance";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

function text(fd: FormData, key: string): string | null {
  const v = String(fd.get(key) ?? "").trim();
  return v || null;
}
function date(fd: FormData, key: string): string | null {
  const v = text(fd, key);
  return v && DATE_RE.test(v) ? v : null;
}

/**
 * Gépbérlési tétel a Gépbérlés fülről: bérbeadás (kimenő, bevétel) vagy bérlés (bejövő, költség),
 * nettó + ÁFA — ugyanabba a pénzügyi táblába kerül, mint minden más tétel, így az Áttekintés,
 * a Bevételek / Kiadások és a Havi pénzmozgás is látja.
 */
export async function createMachineEntry(formData: FormData) {
  const profile = await requireOwnerOrAdmin();
  const companyId = text(formData, "company_id") ?? "";
  const direction = text(formData, "direction") === "in" ? "in" : "out";
  const counterparty = text(formData, "counterparty_name");
  const description = text(formData, "description");
  const currency: Currency = text(formData, "currency") === "EUR" ? "EUR" : "HUF";
  const net = parseAmount(formData.get("net_amount"));
  const rawVat = text(formData, "vat_rate");
  const vatRate = rawVat === null ? null : Number(rawVat);
  if (!UUID_RE.test(companyId)) throw new Error("Válaszd ki a céget");
  if (!counterparty) throw new Error(direction === "out" ? "Írd be, kinek adtuk bérbe" : "Írd be, kitől béreltük");
  if (!description) throw new Error("Írd be, milyen gép / milyen időszak");
  if (net === null || net <= 0) throw new Error("Add meg a nettó összeget");
  if (vatRate !== null && !(Number.isFinite(vatRate) && vatRate >= 0 && vatRate <= 100)) throw new Error("Érvénytelen ÁFA");

  const netAmount = roundMoney(net, currency);
  const { vat, gross } = computeGross(netAmount, vatRate, currency);
  const issueDate = date(formData, "issue_date") ?? todayIso();
  const paid = text(formData, "paid") === "yes";
  const invoiceNumber = text(formData, "invoice_number");
  const method = text(formData, "payment_method");

  const supabase = await createClient();
  const { error } = await supabase.from("finance_invoices").insert({
    agency_id: profile.agency_id,
    company_id: companyId,
    direction,
    doc_type: invoiceNumber ? "invoice" : "none",
    category: "machine",
    is_planned: false,
    invoice_number: invoiceNumber,
    counterparty_name: counterparty,
    description,
    issue_date: issueDate,
    fulfillment_date: issueDate,
    due_date: date(formData, "due_date") ?? issueDate,
    paid_date: paid ? (date(formData, "paid_date") ?? issueDate) : null,
    paid_amount: paid ? gross : null,
    payment_method: method === "cash" || method === "card" ? method : "transfer",
    currency,
    net_amount: netAmount,
    vat_rate: vatRate,
    vat_amount: vat,
    gross_amount: gross,
    notes: text(formData, "notes"),
  });
  if (error) throw error;
  revalidatePath("/dashboard/finance", "layout");
  revalidatePath("/dashboard");
}
