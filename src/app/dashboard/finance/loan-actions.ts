"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerOrAdmin } from "@/lib/agency";
import { parseAmount, roundMoney, todayIso } from "@/lib/finance";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const LOAN_DESCRIPTIONS = {
  lend: "tagi kölcsön",
  repay: "tagi kölcsön visszafizetése",
  borrow: "tagi kölcsön a cégnek",
  payback: "tagi kölcsön visszafizetése a tagnak",
} as const;

/** Cég azonosítása a partner-névből (pl. „Bluegate Housing” → a „Bluegate” cég). */
function companyByName<T extends { name: string }>(companies: T[], name: string): T | undefined {
  const n = name.toLowerCase();
  return companies.find((c) => n.includes(c.name.toLowerCase()) || c.name.toLowerCase().includes(n));
}

/**
 * Cégek közötti kölcsön (pl. az Interprop kölcsönt ad a Bluegate-nek): MINDKÉT cégnél rögzül
 * („Cégek közötti kölcsön” kategória, nem bevétel / költség) — a kölcsönadónál kifizetés, a
 * kölcsönvevőnél befizetés; visszafizetésnél fordítva. Bármelyik cég oldaláról beírható.
 */
export async function createGroupLoanMove(formData: FormData) {
  const profile = await requireOwnerOrAdmin();
  const rawKind = str(formData, "kind");
  // „Kölcsönt kapunk” / „Visszafizetjük”: a másik cég a kölcsönadó
  const fromBorrower = rawKind === "borrow" || rawKind === "payback";
  const lenderId = str(formData, fromBorrower ? "other_company_id" : "company_id");
  const borrowerId = str(formData, fromBorrower ? "company_id" : "other_company_id");
  const repay = rawKind === "repay" || rawKind === "payback";
  const amount = parseAmount(formData.get("amount"));
  const day = DATE_RE.test(str(formData, "date")) ? str(formData, "date") : todayIso();
  if (!UUID_RE.test(lenderId) || !UUID_RE.test(borrowerId)) throw new Error("Válaszd ki a cégeket");
  if (lenderId === borrowerId) throw new Error("A két cég nem lehet ugyanaz");
  if (amount === null || amount <= 0) throw new Error("Add meg az összeget");
  const supabase = await createClient();
  const { data: cos, error: cErr } = await supabase.from("finance_companies").select("id, name").in("id", [lenderId, borrowerId]);
  if (cErr) throw cErr;
  const lender = cos?.find((c) => c.id === lenderId);
  const borrower = cos?.find((c) => c.id === borrowerId);
  if (!lender || !borrower) throw new Error("Nem található a cég");
  const gross = roundMoney(amount, "HUF");
  const method = str(formData, "payment_method") === "cash" ? "cash" : "transfer";
  const base = {
    agency_id: profile.agency_id,
    doc_type: "none",
    category: "group_loan",
    issue_date: day,
    fulfillment_date: day,
    due_date: day,
    paid_date: day,
    paid_amount: gross,
    payment_method: method,
    currency: "HUF",
    net_amount: gross,
    vat_rate: null,
    vat_amount: 0,
    gross_amount: gross,
    notes: str(formData, "note") || null,
  };
  // direction: „in” = kifizetés (a cégtől kimegy a pénz), „out” = befizetés (a céghez jön a pénz)
  const { error } = await supabase.from("finance_invoices").insert([
    {
      ...base,
      company_id: lender.id,
      direction: repay ? "out" : "in",
      counterparty_name: borrower.name,
      description: repay ? `kölcsön visszafizetése: ${borrower.name}` : `kölcsön a(z) ${borrower.name} részére`,
    },
    {
      ...base,
      company_id: borrower.id,
      direction: repay ? "in" : "out",
      counterparty_name: lender.name,
      description: repay ? `kölcsön visszafizetése a(z) ${lender.name} részére` : `kölcsön a(z) ${lender.name} cégtől`,
    },
  ]);
  if (error) throw error;
  revalidatePath("/dashboard/finance", "layout");
}

/**
 * Cégek közötti kölcsön-tétel törlése: a másik cégnél rögzített párját (ugyanaz a nap és összeg,
 * ellentétes irány) is törli, így a két nyilvántartás nem csúszik el.
 */
export async function deleteGroupLoanMove(id: string) {
  await requireOwnerOrAdmin();
  if (!UUID_RE.test(id)) return;
  const supabase = await createClient();
  const { data: row, error } = await supabase.from("finance_invoices").select("id, company_id, direction, counterparty_name, paid_date, issue_date, gross_amount, category").eq("id", id).single();
  if (error) throw error;
  if (row.category !== "group_loan") throw new Error("Ez nem cégek közötti kölcsön");
  const ids = [row.id as string];
  const { data: cos } = await supabase.from("finance_companies").select("id, name");
  const me = cos?.find((c) => c.id === row.company_id);
  const other = companyByName(cos ?? [], row.counterparty_name as string);
  if (me && other) {
    const { data: mirrors } = await supabase
      .from("finance_invoices")
      .select("id, counterparty_name")
      .eq("company_id", other.id)
      .eq("category", "group_loan")
      .eq("direction", row.direction === "in" ? "out" : "in")
      .eq("issue_date", row.issue_date)
      .eq("gross_amount", row.gross_amount);
    const mirror = (mirrors ?? []).find((m) => companyByName(cos ?? [], m.counterparty_name as string)?.id === me.id);
    if (mirror) ids.push(mirror.id as string);
  }
  const { error: dErr } = await supabase.from("finance_invoices").delete().in("id", ids);
  if (dErr) throw dErr;
  revalidatePath("/dashboard/finance", "layout");
}

/**
 * Tagi kölcsön mozgása: a cég kölcsönt ad a tagnak (kiadás → a tag tartozása nő),
 * vagy a tag visszafizeti (bevétel → a tartozás csökken). Rendes tételként kerül a
 * nyilvántartásba („Tagi kölcsön” kategória), a taghoz kötve (person_id).
 */
export async function createLoanMove(formData: FormData) {
  const profile = await requireOwnerOrAdmin();
  const companyId = str(formData, "company_id");
  // lend: a cég ad kölcsönt a tagnak · repay: a tag visszafizeti · borrow: a tag ad kölcsönt a cégnek · payback: a cég visszafizeti a tagnak
  const rawKind = str(formData, "kind");
  const kind = (["lend", "repay", "borrow", "payback"] as const).find((k) => k === rawKind) ?? "lend";
  let personId = str(formData, "person_id");
  const newName = str(formData, "new_name");
  const amount = parseAmount(formData.get("amount"));
  const day = DATE_RE.test(str(formData, "date")) ? str(formData, "date") : todayIso();
  const method = str(formData, "payment_method") === "cash" ? "cash" : "transfer";
  if (!UUID_RE.test(companyId)) throw new Error("Válaszd ki a céget");
  if (amount === null || amount <= 0) throw new Error("Add meg az összeget");
  const supabase = await createClient();

  if (!personId && newName) {
    const { data, error } = await supabase
      .from("finance_company_people")
      .insert({ agency_id: profile.agency_id, company_id: companyId, name: newName, role: "owner" })
      .select("id")
      .single();
    if (error) throw error;
    personId = data.id as string;
  }
  if (!UUID_RE.test(personId)) throw new Error("Válaszd ki a tagot (vagy írd be az új tag nevét)");
  const { data: person, error: pErr } = await supabase.from("finance_company_people").select("name").eq("id", personId).single();
  if (pErr) throw pErr;

  const gross = roundMoney(amount, "HUF");
  const { error } = await supabase.from("finance_invoices").insert({
    agency_id: profile.agency_id,
    company_id: companyId,
    direction: kind === "lend" || kind === "payback" ? "in" : "out",
    doc_type: "none",
    category: "loan",
    counterparty_name: person.name,
    person_id: personId,
    description: LOAN_DESCRIPTIONS[kind],
    issue_date: day,
    fulfillment_date: day,
    due_date: day,
    paid_date: day,
    paid_amount: gross,
    payment_method: method,
    currency: "HUF",
    net_amount: gross,
    vat_rate: null,
    vat_amount: 0,
    gross_amount: gross,
    notes: str(formData, "note") || null,
  });
  if (error) throw error;
  revalidatePath("/dashboard/finance", "layout");
}
