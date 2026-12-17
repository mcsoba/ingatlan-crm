import type { SupabaseClient } from "@supabase/supabase-js";
import { INVOICE_SELECT, invoiceStatus, todayIso, type InvoiceRow, type InvoiceStatus, type StatusExtras } from "@/lib/finance";
import { fetchAll } from "@/lib/supabase/fetch-all";

export type InvoiceFilters = {
  company?: string;
  dir?: string;
  status?: string;
  cat?: string;
  year?: string;
  month?: string;
  q?: string;
};

export const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Minden állapot" },
  { value: "todo", label: "Rendezetlen (minden nyitott)" },
  { value: "planned", label: "Számlázandó / várható" },
  { value: "open", label: "Fizetésre vár" },
  { value: "overdue", label: "Lejárt" },
  { value: "paid", label: "Fizetve, könyvelésre vár" },
  { value: "done", label: "Rendezve" },
  { value: "partial", label: "Részben fizetve" },
  { value: "cancelled", label: "Sztornózva" },
  { value: "irrelevant", label: "Nem releváns" },
];

function matchesStatus(status: InvoiceStatus, filter: string): boolean {
  if (!filter) return true;
  if (filter === "todo") return status !== "done" && status !== "cancelled" && status !== "irrelevant";
  if (filter === "open") return status === "open" || status === "partial";
  return status === filter;
}

/** Szűrt tétellista (a Számlák oldal és a CSV-export közös forrása). */
export async function loadInvoices(supabase: SupabaseClient, f: InvoiceFilters, extras?: StatusExtras): Promise<InvoiceRow[]> {
  const year = Number(f.year) || null;
  const month = Number(f.month) || null;
  const q = f.q?.trim().replace(/[%,()]/g, " ");

  const build = () => {
    let query = supabase.from("finance_invoices").select(INVOICE_SELECT);
    // "all" = minden cég (felülírja az oldalsávban kiválasztottat)
    if (f.company && f.company !== "all") query = query.eq("company_id", f.company);
    if (f.dir === "out" || f.dir === "in") query = query.eq("direction", f.dir);
    const cats = (f.cat ?? "").split(",").filter(Boolean);
    if (cats.length) query = query.in("category", cats);
    if (year && month) {
      const mm = String(month).padStart(2, "0");
      const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
      query = query.gte("issue_date", `${year}-${mm}-01`).lte("issue_date", `${year}-${mm}-${last}`);
    } else if (year) {
      query = query.gte("issue_date", `${year}-01-01`).lte("issue_date", `${year}-12-31`);
    }
    if (q) {
      query = query.or(
        ["counterparty_name", "description", "invoice_number", "location", "notes"].map((c) => `${c}.ilike.%${q}%`).join(","),
      );
    }
    return query.order("issue_date", { ascending: false });
  };

  const { data, error } = await fetchAll<InvoiceRow>(build);
  if (error) throw error;
  const today = todayIso();
  return ((data ?? []) as InvoiceRow[]).filter((inv) => matchesStatus(invoiceStatus(inv, today, extras), f.status ?? ""));
}

export type PersonOption = { id: string; name: string; company_id: string; end_date: string | null };

export async function loadFormOptions(supabase: SupabaseClient) {
  const [companies, properties, partners, registered, lodgings, people, schedulePersonProbe, periodDayProbe] = await Promise.all([
    supabase.from("finance_companies").select("id, name").order("sort_order").order("name"),
    supabase.from("properties").select("id, address").is("deleted_at", null).order("address"),
    supabase.from("finance_invoices").select("counterparty_name").order("created_at", { ascending: false }).limit(1000),
    // A 0045-ös migráció előtt ezek a táblák nem léteznek — ilyenkor üres lista
    supabase.from("finance_partners").select("name"),
    supabase.from("finance_lodgings").select("id, address, company_id").order("address"),
    // A cégek személyei (tagok, tulajdonosok, munkatársak) — tételhez opcionálisan köthetők
    supabase.from("finance_company_people").select("id, name, company_id, end_date").order("name"),
    // A törzs személy-mezője a 0056-os migráció után érhető el
    supabase.from("finance_schedules").select("person_id").limit(1),
    // Kéthavi gyakoriság és időszak-kezdőnap a 0057-es migráció után
    supabase.from("finance_schedules").select("period_day").limit(1),
  ]);
  const names = [
    ...(registered.data ?? []).map((p) => p.name as string),
    ...(partners.data ?? []).map((p) => p.counterparty_name as string),
  ];
  return {
    companies: (companies.data ?? []) as { id: string; name: string }[],
    properties: (properties.data ?? []) as { id: string; address: string }[],
    partners: [...new Set(names)].sort((a, b) => a.localeCompare(b, "hu")),
    lodgings: (lodgings.data ?? []) as { id: string; address: string; company_id: string }[],
    people: (people.data ?? []) as PersonOption[],
    schedulePerson: !schedulePersonProbe.error,
    schedulePeriodDay: !periodDayProbe.error,
  };
}

export const LODGING_PARTY_SELECT = "id, name, kind, tax_number, bank_account, address, contact_name, contact_email, contact_phone, is_landlord, is_tenant";

export type LodgingPartyRow = {
  id: string;
  name: string;
  kind: "company" | "person";
  tax_number: string | null;
  bank_account: string | null;
  address: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  is_landlord: boolean;
  is_tenant: boolean;
};

/**
 * Bérbeadók és bérlők minden adatukkal — a szállás-űrlapon név szerint
 * kiválasztva az adataik betöltődnek, és a listában / adatlapon megjelennek.
 */
export async function loadLodgingParties(supabase: SupabaseClient) {
  const { data } = await supabase.from("finance_partners").select(LODGING_PARTY_SELECT).order("name");
  const rows = (data ?? []) as LodgingPartyRow[];
  return {
    byId: new Map(rows.map((p) => [p.id, p])),
    landlords: rows.filter((p) => p.is_landlord),
    tenants: rows.filter((p) => p.is_tenant),
  };
}
