"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerOrAdmin } from "@/lib/agency";
import { linkPartnerAndLodging } from "@/lib/finance-partners";
import {
  CATEGORIES,
  EXPENSE_ENTRY_CATEGORY_VALUES,
  INCOME_ENTRY_CATEGORY_VALUES,
  LODGING_CATEGORY_VALUES,
  computeGross,
  parseAmount,
  payableAmount,
  roundMoney,
  todayIso,
  NEW_PERSON,
  type Currency,
  type VatLine,
} from "@/lib/finance";


const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function text(fd: FormData, key: string): string | null {
  const v = String(fd.get(key) ?? "").trim();
  return v || null;
}

function date(fd: FormData, key: string): string | null {
  const v = text(fd, key);
  return v && DATE_RE.test(v) ? v : null;
}

/** Az űrlap „+ Új tag” választása: a cégnél létrehozza (vagy azonos néven megtalálja) a személyt, és a
 * person_id mezőbe az ő azonosítóját írja — így a mentés többi része változatlan. */
async function resolveNewPerson(fd: FormData, companyId: string, agencyId: string) {
  if (text(fd, "person_id") !== NEW_PERSON) return;
  const name = text(fd, "new_person_name");
  if (!name) throw new Error("Add meg az új tag nevét");
  const role = oneOf(text(fd, "new_person_role"), ["owner", "director", "employee", "accountant", "other"] as const, "owner");
  const supabase = await createClient();
  const { data: same } = await supabase.from("finance_company_people").select("id, name").eq("company_id", companyId).ilike("name", name);
  let personId = same?.[0]?.id as string | undefined;
  if (!personId) {
    const { data, error } = await supabase
      .from("finance_company_people")
      .insert({ agency_id: agencyId, company_id: companyId, name, role })
      .select("id")
      .single();
    if (error) throw error;
    personId = data.id as string;
  }
  fd.set("person_id", personId);
  revalidatePath("/dashboard/finance/companies", "layout");
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function vatRate(fd: FormData): number | null {
  const v = text(fd, "vat_rate");
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

async function removeReceiptFiles(supabase: Awaited<ReturnType<typeof createClient>>, invoiceIds: string[]) {
  if (!invoiceIds.length) return;
  const { data } = await supabase.from("finance_receipts").select("path").in("invoice_id", invoiceIds);
  const paths = (data ?? []).map((r) => r.path as string);
  if (paths.length) await supabase.storage.from("finance-receipts").remove(paths);
}

/**
 * Szálláshoz köthető tétel (bérleti díj, rezsi, kaució): a választott szállás, a címe és az időszak.
 * A szállás-cím a lista „Helyszín” mezőjébe is bekerül, így a keresés is megtalálja.
 */
async function lodgingFields(supabase: Awaited<ReturnType<typeof createClient>>, fd: FormData, category: string) {
  if (!(LODGING_CATEGORY_VALUES as readonly string[]).includes(category)) return {};
  const lodgingId = text(fd, "lodging_id");
  const periodStart = date(fd, "period_start");
  const periodEnd = date(fd, "period_end");
  if (periodStart && periodEnd && periodEnd < periodStart) throw new Error("Az időszak vége nem lehet a kezdete előtt");
  let location: string | null = null;
  if (lodgingId) {
    const { data, error } = await supabase.from("finance_lodgings").select("address").eq("id", lodgingId).single();
    if (error) throw new Error("Érvénytelen szállás");
    location = data.address as string;
  }
  return { lodging_id: lodgingId, location, period_start: periodStart, period_end: periodEnd };
}

/**
 * Gyorsrögzítő összege: nettó + ÁFA-kulcs → ÁFA és bruttó. Ha nincs nettó mező
 * (régi űrlap), a „gross_amount” ÁFA nélküli összegként számít.
 */
function quickAmounts(fd: FormData, currency: Currency) {
  const netInput = parseAmount(fd.get("net_amount")) ?? parseAmount(fd.get("gross_amount"));
  if (netInput === null || netInput <= 0) throw new Error("Add meg az összeget");
  const rate = fd.has("net_amount") ? vatRate(fd) : null;
  const net = roundMoney(netInput, currency);
  const { vat, gross } = computeGross(net, rate, currency);
  return { net, rate, vat, gross };
}

function revalidateFinance() {
  revalidatePath("/dashboard/finance", "layout");
  revalidatePath("/dashboard");
}

// A cégek az oldalsáv cégválasztójában és minden listán megjelennek
function revalidateCompanies() {
  revalidatePath("/dashboard", "layout");
}

/** Visszaút a listára a szűrők megtartásával (a form `return_to` mezőjéből, csak belső útvonal). */
function returnTo(fd: FormData, fallback: string): string {
  const v = text(fd, "return_to");
  return v && v.startsWith("/dashboard/finance") ? v : fallback;
}

// ---------- cégek ----------

// A cégadatok mentése: company-actions.ts (saveCompanyDetails)

export async function deleteCompany(formData: FormData) {
  await requireOwnerOrAdmin();
  const id = text(formData, "id");
  if (!id) return;
  const supabase = await createClient();
  const { count } = await supabase
    .from("finance_invoices")
    .select("id", { count: "exact", head: true })
    .eq("company_id", id);
  if (count) {
    throw new Error(`A cégnek ${count} rögzített tétele van — előbb azokat kell törölni vagy másik céghez rendelni.`);
  }
  // A cég dokumentumai / fotói a tárhelyről is törlődnek (a sorokat a cascade viszi)
  const { data: files } = await supabase.from("finance_company_files").select("path").eq("company_id", id);
  const paths = (files ?? []).map((f) => f.path as string);
  const { error } = await supabase.from("finance_companies").delete().eq("id", id);
  if (error) throw error;
  if (paths.length) await supabase.storage.from("finance-receipts").remove(paths);
  revalidateCompanies();
  redirect("/dashboard/finance/companies");
}

// ---------- számlák / tételek ----------

export async function saveInvoice(formData: FormData) {
  const profile = await requireOwnerOrAdmin();
  const id = text(formData, "id");
  const currency = oneOf<Currency>(text(formData, "currency"), ["HUF", "EUR"], "HUF");
  const direction = oneOf(text(formData, "direction"), ["out", "in"] as const, "in");
  const companyId = text(formData, "company_id");
  const counterparty = text(formData, "counterparty_name");
  const description = text(formData, "description");
  const issueDate = date(formData, "issue_date");
  if (!companyId) throw new Error("Válaszd ki a céget");
  if (!counterparty) throw new Error(direction === "out" ? "Add meg a vevőt" : "Add meg a kiállítót / partnert");
  if (!description) throw new Error("Add meg a tételt (számla tartalma)");
  if (!issueDate) throw new Error("Add meg a kelte / dátum mezőt");
  await resolveNewPerson(formData, companyId, profile.agency_id);

  const lines = invoiceVatLines(formData, currency);
  const net = roundMoney(lines.reduce((s, l) => s + l.net, 0), currency);
  const vat = roundMoney(lines.reduce((s, l) => s + l.vat, 0), currency);
  const gross = roundMoney(lines.reduce((s, l) => s + l.gross, 0), currency);
  // Vegyes kulcsnál a legnagyobb nettójú sor kulcsa (a régi nézetek, Számlázz-alapérték ezt látják)
  const rate = lines.reduce((best, l) => (Math.abs(l.net) > Math.abs(best.net) ? l : best), lines[0]).rate;
  const paidAmount = parseAmount(formData.get("paid_amount"));
  const invoiceNumber = text(formData, "invoice_number");

  const payload = {
    company_id: companyId,
    direction,
    doc_type: oneOf(text(formData, "doc_type"), ["invoice", "proforma", "none"] as const, "invoice"),
    category: oneOf(text(formData, "category"), CATEGORIES.map((c) => c.value), "other"),
    invoice_number: invoiceNumber,
    // Számlaszám megadásával a tervezett tétel kiállítottá válik
    is_planned: formData.get("is_planned") === "1" && !invoiceNumber,
    counterparty_name: counterparty,
    counterparty_tax_number: text(formData, "counterparty_tax_number"),
    property_id: text(formData, "property_id"),
    location: text(formData, "location"),
    description,
    period_start: date(formData, "period_start"),
    period_end: date(formData, "period_end"),
    issue_date: issueDate,
    fulfillment_date: date(formData, "fulfillment_date"),
    due_date: date(formData, "due_date"),
    paid_date: date(formData, "paid_date"),
    bank_booked_date: date(formData, "bank_booked_date"),
    payment_method: oneOf(text(formData, "payment_method"), ["transfer", "card", "cash"] as const, "transfer"),
    currency,
    net_amount: net,
    vat_rate: rate,
    vat_amount: vat,
    gross_amount: gross,
    szja_withheld: direction === "in" && formData.get("szja_mode") === "withheld",
    szja_on_top: direction === "in" && formData.get("szja_mode") === "on_top",
    paid_amount: paidAmount === null ? null : roundMoney(paidAmount, currency),
    notes: text(formData, "notes"),
    // Opcionális személy (tag, tulajdonos, munkatárs) — csak ha az űrlapon szerepel a mező
    ...(formData.has("person_id") ? { person_id: text(formData, "person_id") } : {}),
    // „Nem releváns” pipa (0058) — csak ha az űrlapon szerepel
    ...(formData.has("not_relevant_field") ? { not_relevant: formData.get("not_relevant") === "on" } : {}),
    updated_at: new Date().toISOString(),
  };

  const supabase = await createClient();
  Object.assign(payload, await linkPartnerAndLodging(supabase, counterparty, text(formData, "lodging_id"), payload));
  // Sorokra bontás (0059): 2+ sornál tárolódik, egy sornál törlődik
  const vatLines = lines.length > 1 ? lines : null;
  const write = (p: typeof payload & { vat_lines?: VatLine[] | null }) =>
    id
      ? supabase.from("finance_invoices").update(p).eq("id", id)
      : supabase.from("finance_invoices").insert({ ...p, agency_id: profile.agency_id });
  let { error } = await write({ ...payload, vat_lines: vatLines });
  if (error && isMissingColumn(error, "vat_lines")) {
    // A 0059-es migráció előtt: egy sor gond nélkül menthető, több sorhoz kell az oszlop
    if (vatLines) throw new Error("A több ÁFA-kulcsos sorokhoz futtasd le a 0059-es migrációt (Supabase SQL Editor)");
    ({ error } = await write(payload));
  }
  if (error) throw error;
  revalidateFinance();
  redirect(returnTo(formData, `/dashboard/finance/invoices?dir=${direction}`));
}

function isMissingColumn(error: { code?: string; message?: string }, column: string): boolean {
  return (error.code === "42703" || error.code === "PGRST204") && (error.message ?? "").includes(column);
}

/**
 * Az Összeg blokk sorai: `line_count` + soronként `net_amount__i`, `vat_rate__i`, `gross_amount__i`
 * (a bruttó kézzel felülírható, pl. kerekítés a kapott számlán). Régi űrlap (sorszám nélkül): egy sor.
 */
function invoiceVatLines(fd: FormData, currency: Currency): VatLine[] {
  const count = Math.min(Math.max(Number(text(fd, "line_count") ?? 0) || 0, 0), 20);
  const keys = count ? Array.from({ length: count }, (_, i) => `__${i}`) : [""];
  const lines: VatLine[] = [];
  for (const k of keys) {
    const netRaw = parseAmount(fd.get(`net_amount${k}`));
    const grossInput = parseAmount(fd.get(`gross_amount${k}`));
    // Teljesen üres sor (több sor közül) kimarad
    if (count > 1 && netRaw === null && grossInput === null) continue;
    const net = roundMoney(netRaw ?? 0, currency);
    const rateRaw = text(fd, `vat_rate${k}`);
    const n = rateRaw === null ? null : Number(rateRaw);
    const rate = n !== null && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
    const computed = computeGross(net, rate, currency);
    const gross = grossInput !== null ? roundMoney(grossInput, currency) : computed.gross;
    const vat = grossInput !== null ? roundMoney(gross - net, currency) : computed.vat;
    lines.push({ net, rate, vat, gross });
  }
  return lines.length ? lines : [{ net: 0, rate: null, vat: 0, gross: 0 }];
}

export async function deleteInvoice(formData: FormData) {
  await requireOwnerOrAdmin();
  const id = text(formData, "id");
  if (!id) return;
  const supabase = await createClient();
  // A csatolt blokkok fájljai a tárhelyről is törlődjenek (a sorokat a cascade viszi)
  await removeReceiptFiles(supabase, [id]);
  const { error } = await supabase.from("finance_invoices").delete().eq("id", id);
  if (error) throw error;
  revalidateFinance();
  redirect(returnTo(formData, "/dashboard/finance/invoices"));
}

/**
 * Gyors „pipálás” a listából / adatlapról, ahogy eddig az Excelben:
 * - paid: kifizetés dátuma (alapból ma), a ténylegesen fizetett összeg alapból a fizetendő
 * - booked: banki könyvelés dátuma (ha még nincs kifizetés, azt is beírja)
 * - issued: számlaszám megadásával a tervezett tétel kiállított lesz
 * - undo_paid / undo_booked: visszavonás
 * - irrelevant / undo_irrelevant: „nem releváns” jelölés (0058) — információ, soha nem lesz kifizetve
 */
export async function markInvoice(formData: FormData) {
  await requireOwnerOrAdmin();
  const id = text(formData, "id");
  const action = text(formData, "action");
  if (!id || !action) return;
  const day = date(formData, "date") ?? todayIso();
  const supabase = await createClient();

  const { data: inv, error: loadError } = await supabase
    .from("finance_invoices")
    .select("direction, gross_amount, szja_withheld, currency, paid_date, paid_amount")
    .eq("id", id)
    .single();
  if (loadError) throw loadError;
  // Bejövő „várható” tétel (pl. havi bérleti díj a bérbeadónak) kifizetéssel rendes tétellé válik
  const settle = inv.direction === "in" ? { is_planned: false } : {};

  let update: Record<string, unknown>;
  switch (action) {
    case "paid":
      update = { ...settle, paid_date: day, paid_amount: inv.paid_amount ?? payableAmount(inv) };
      break;
    case "booked":
      update = {
        ...settle,
        bank_booked_date: day,
        ...(inv.paid_date ? {} : { paid_date: day, paid_amount: inv.paid_amount ?? payableAmount(inv) }),
      };
      break;
    case "issued": {
      const number = text(formData, "invoice_number");
      if (!number) throw new Error("Írd be a Számlázz.hu-n kapott számlaszámot");
      update = { invoice_number: number, is_planned: false, issue_date: day };
      break;
    }
    case "undo_paid":
      update = { paid_date: null, paid_amount: null, bank_booked_date: null };
      // a részletek is mennek (különben a tétel „részben fizetve” maradna); a 0050 előtt a tábla nincs — hiba nem számít
      await supabase.from("finance_payments").delete().eq("invoice_id", id);
      break;
    case "undo_booked":
      update = { bank_booked_date: null };
      break;
    case "irrelevant":
      update = { not_relevant: true };
      break;
    case "undo_irrelevant":
      update = { not_relevant: false };
      break;
    default:
      return;
  }
  const { error } = await supabase
    .from("finance_invoices")
    .update({ ...update, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
  revalidateFinance();
}

// ---------- gyors kiadás ----------

/**
 * Egyszerű kiadás rögzítése (blokk, kártyás vásárlás, készpénz): csak a
 * bruttó összeg kell, ÁFA-bontás nélkül — a részletek az adatlapon pótolhatók.
 * Visszaadja az új tétel azonosítóját (a blokkfotót a böngésző utána tölti fel).
 */
export async function createQuickExpense(formData: FormData): Promise<string> {
  const profile = await requireOwnerOrAdmin();
  const currency = oneOf<Currency>(text(formData, "currency"), ["HUF", "EUR"], "HUF");
  const companyId = text(formData, "company_id");
  const description = text(formData, "description");
  const issueDate = date(formData, "issue_date") ?? todayIso();
  if (!companyId) throw new Error("Válaszd ki a céget");
  if (!description) throw new Error("Írd be, mire ment a pénz");
  await resolveNewPerson(formData, companyId, profile.agency_id);
  const { net, rate, vat, gross: amount } = quickAmounts(formData, currency);
  const paidValue = text(formData, "paid");
  const paid = paidValue === "yes" || paidValue === "on";
  const paidDate = date(formData, "paid_date") ?? issueDate;
  const method = oneOf(text(formData, "payment_method"), ["transfer", "card", "cash"] as const, "card");
  const category = oneOf(text(formData, "category"), EXPENSE_ENTRY_CATEGORY_VALUES, "supplies");

  const supabase = await createClient();
  const lodging = await lodgingFields(supabase, formData, category);
  const { data, error } = await supabase
    .from("finance_invoices")
    .insert({
      agency_id: profile.agency_id,
      company_id: companyId,
      direction: "in",
      doc_type: text(formData, "invoice_number") ? "invoice" : "none",
      category,
      invoice_number: text(formData, "invoice_number"),
      ...lodging,
      counterparty_name: text(formData, "counterparty_name") ?? description,
      description,
      issue_date: issueDate,
      fulfillment_date: date(formData, "fulfillment_date") ?? issueDate,
      due_date: date(formData, "due_date") ?? issueDate,
      paid_date: paid ? paidDate : null,
      paid_amount: paid ? amount : null,
      payment_method: method,
      currency,
      net_amount: net,
      vat_rate: rate,
      vat_amount: vat,
      gross_amount: amount,
      notes: text(formData, "notes"),
      person_id: text(formData, "person_id"),
      ...(paidValue === "irrelevant" ? { not_relevant: true } : {}),
      // Pénztár: készpénzes fizetésnél ki fizette (csak ha megadták — a 0049 migráció előtt a mező nem létezik)
      ...(method === "cash" && text(formData, "cash_person_id") ? { cash_person_id: text(formData, "cash_person_id") } : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  revalidateFinance();
  return data.id as string;
}

// ---------- gyors bevétel ----------

/**
 * Befolyt (vagy várt) pénz rögzítése pár mezővel — számla nélkül is (pl. készpénzes
 * bérleti díj, kaució, jutalék). Már kiállított, rögzített tétel: rendes kimenő tétel.
 */
export async function createQuickIncome(formData: FormData): Promise<string> {
  const profile = await requireOwnerOrAdmin();
  const currency = oneOf<Currency>(text(formData, "currency"), ["HUF", "EUR"], "HUF");
  const companyId = text(formData, "company_id");
  const description = text(formData, "description");
  const counterparty = text(formData, "counterparty_name");
  const issueDate = date(formData, "issue_date") ?? todayIso();
  if (!companyId) throw new Error("Válaszd ki a céget");
  if (!description) throw new Error("Írd be, mi után jött a pénz");
  if (!counterparty) throw new Error("Írd be, kinek szól (ki fizet)");
  await resolveNewPerson(formData, companyId, profile.agency_id);
  const { net, rate, vat, gross: amount } = quickAmounts(formData, currency);
  const receivedValue = text(formData, "received");
  const received = receivedValue !== "no" && receivedValue !== "irrelevant";
  const invoiceNumber = text(formData, "invoice_number");

  const category = oneOf(text(formData, "category"), INCOME_ENTRY_CATEGORY_VALUES, "other");
  const supabase = await createClient();
  const lodging = await lodgingFields(supabase, formData, category);
  const { data, error } = await supabase
    .from("finance_invoices")
    .insert({
      agency_id: profile.agency_id,
      company_id: companyId,
      direction: "out",
      ...lodging,
      doc_type: invoiceNumber ? "invoice" : "none",
      category,
      is_planned: false,
      invoice_number: invoiceNumber,
      counterparty_name: counterparty,
      description,
      issue_date: issueDate,
      fulfillment_date: issueDate,
      due_date: date(formData, "due_date") ?? issueDate,
      paid_date: received ? (date(formData, "paid_date") ?? issueDate) : null,
      paid_amount: received ? amount : null,
      payment_method: oneOf(text(formData, "payment_method"), ["transfer", "card", "cash"] as const, "transfer"),
      currency,
      net_amount: net,
      vat_rate: rate,
      vat_amount: vat,
      gross_amount: amount,
      notes: text(formData, "notes"),
      person_id: text(formData, "person_id"),
      ...(receivedValue === "irrelevant" ? { not_relevant: true } : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  revalidateFinance();
  return data.id as string;
}

// ---------- számla-törzsek (ismétlődő tételek) ----------

export async function saveSchedule(formData: FormData) {
  const profile = await requireOwnerOrAdmin();
  const id = text(formData, "id");
  const currency = oneOf<Currency>(text(formData, "currency"), ["HUF", "EUR"], "HUF");
  const direction = oneOf(text(formData, "direction"), ["out", "in"] as const, "out");
  const companyId = text(formData, "company_id");
  const counterparty = text(formData, "counterparty_name");
  const description = text(formData, "description");
  const startDate = date(formData, "start_date");
  const endDate = date(formData, "end_date");
  const net = parseAmount(formData.get("net_amount"));
  if (!companyId) throw new Error("Válaszd ki a céget");
  if (!counterparty) throw new Error("Add meg a partnert");
  if (!description) throw new Error("Add meg a számla tartalmát");
  if (!startDate) throw new Error("Add meg a szerződés / számlázás kezdetét");
  if (endDate && endDate < startDate) throw new Error("A vége nem lehet a kezdet előtt");
  if (net === null || net < 0) throw new Error("Add meg az összeget (nettó / időszak)");
  await resolveNewPerson(formData, companyId, profile.agency_id);

  const int = (key: string, fallback: number, min: number, max: number) => {
    const n = Math.round(Number(text(formData, key) ?? fallback));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  // Ettől az időszaktól készüljenek tételek (régi szerződésnél ne pótoljon visszamenőleg)
  const firstPeriod = date(formData, "first_period");
  const nextPeriod = firstPeriod && firstPeriod > startDate ? firstPeriod : startDate;

  const payload = {
    company_id: companyId,
    direction,
    doc_type: oneOf(text(formData, "doc_type"), ["invoice", "proforma", "none"] as const, "invoice"),
    category: oneOf(text(formData, "category"), CATEGORIES.map((c) => c.value), "rent"),
    counterparty_name: counterparty,
    counterparty_tax_number: text(formData, "counterparty_tax_number"),
    property_id: text(formData, "property_id"),
    location: text(formData, "location"),
    description,
    currency,
    net_amount: roundMoney(net, currency),
    vat_rate: vatRate(formData),
    szja_withheld: direction === "in" && formData.get("szja_mode") === "withheld",
    szja_on_top: direction === "in" && formData.get("szja_mode") === "on_top",
    payment_method: oneOf(text(formData, "payment_method"), ["transfer", "card", "cash"] as const, "transfer"),
    frequency: oneOf(text(formData, "frequency"), ["monthly", "bimonthly", "quarterly", "yearly", "once"] as const, "monthly"),
    start_date: startDate,
    end_date: endDate,
    issue_day: int("issue_day", 1, 1, 28),
    payment_days: int("payment_days", 8, 0, 120),
    prorate: formData.get("prorate") === "on",
    lead_days: int("lead_days", 7, 0, 60),
    active: formData.get("active") !== "off",
    notes: text(formData, "notes"),
    // Személy (0056-os migráció után; az űrlap csak akkor mutatja a mezőt)
    ...(formData.has("person_id") ? { person_id: text(formData, "person_id") } : {}),
    // Időszak kezdőnapja (0057-es migráció után)
    ...(formData.has("period_day") ? { period_day: int("period_day", 1, 1, 28) } : {}),
    updated_at: new Date().toISOString(),
  };

  const supabase = await createClient();
  Object.assign(payload, await linkPartnerAndLodging(supabase, counterparty, text(formData, "lodging_id"), payload));
  if (id) {
    // A kurzort csak akkor írjuk át, ha a felhasználó kifejezetten megadta a kezdő időszakot
    const { error } = await supabase
      .from("finance_schedules")
      .update(firstPeriod ? { ...payload, next_period_start: nextPeriod } : payload)
      .eq("id", id);
    if (error) throw error;
    // Lezárt törzs (szerződés vége): a vége utáni, még ki nem állított / ki nem fizetett tervezett tételek törlődnek
    if (endDate) {
      const { error: cleanupError } = await supabase
        .from("finance_invoices")
        .delete()
        .eq("schedule_id", id)
        .eq("is_planned", true)
        .is("invoice_number", null)
        .is("paid_date", null)
        .gt("period_start", endDate);
      if (cleanupError) throw cleanupError;
    }
    // A törzs személye a belőle már elkészült tételekre is rákerül (a bértételek kivételével)
    if (formData.has("person_id")) {
      const { error: personError } = await supabase
        .from("finance_invoices")
        .update({ person_id: text(formData, "person_id") })
        .eq("schedule_id", id)
        .is("payroll_kind", null);
      if (personError) throw personError;
    }
  } else {
    const { error } = await supabase
      .from("finance_schedules")
      .insert({ ...payload, agency_id: profile.agency_id, next_period_start: nextPeriod });
    if (error) throw error;
  }
  revalidateFinance();
  redirect(returnTo(formData, "/dashboard/finance/schedules"));
}

export async function deleteSchedule(formData: FormData) {
  await requireOwnerOrAdmin();
  const id = text(formData, "id");
  if (!id) return;
  const supabase = await createClient();
  // A már létrehozott, még ki nem állított tételei is törlődnek; a kiállítottak megmaradnak
  const { data: planned } = await supabase.from("finance_invoices").select("id").eq("schedule_id", id).eq("is_planned", true);
  await removeReceiptFiles(supabase, (planned ?? []).map((p) => p.id as string));
  await supabase.from("finance_invoices").delete().eq("schedule_id", id).eq("is_planned", true);
  const { error } = await supabase.from("finance_schedules").delete().eq("id", id);
  if (error) throw error;
  revalidateFinance();
  redirect("/dashboard/finance/schedules");
}

export async function toggleSchedule(formData: FormData) {
  await requireOwnerOrAdmin();
  const id = text(formData, "id");
  if (!id) return;
  const supabase = await createClient();
  const { error } = await supabase
    .from("finance_schedules")
    .update({ active: formData.get("active") === "1", updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
  revalidateFinance();
}

/** Törlés közvetlenül a listából (a soron lévő kuka ikon): nem navigál el, csak frissíti a listát. */
export async function deleteInvoiceRow(id: string) {
  await requireOwnerOrAdmin();
  if (!id) return;
  const supabase = await createClient();
  await removeReceiptFiles(supabase, [id]);
  const { error } = await supabase.from("finance_invoices").delete().eq("id", id);
  if (error) throw error;
  revalidateFinance();
}
