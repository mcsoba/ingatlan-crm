import Link from "next/link";
import { MultiSelectFilter } from "@/components/ui/multi-select-filter";
import { SearchSelectFilter } from "@/components/ui/search-select-filter";
import { AutoFilterForm } from "@/components/ui/auto-filter-form";
import { ChevronLeft, ChevronRight, Filter, Paperclip, Receipt } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { ensureCurrentUserProfile } from "@/lib/agency";
import { getSelectedCompanyId } from "@/lib/companies";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { loadFormOptions } from "../data";
import { QuickExpenseForm } from "./quick-expense-form";
import { deleteInvoiceRow } from "../actions";
import { IrrelevantMini } from "../payment-status";
import { RowDelete } from "../row-delete";
import { SortableTable } from "@/components/ui/sortable-table";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { inputClass } from "@/components/ui/styles";
import {
  EXPENSE_CATEGORY_VALUES,
  INVOICE_SELECT,
  PAYMENT_METHOD_LABELS,
  addDays,
  addMonths,
  categoryLabel,
  daysInMonth,
  formatDate,
  formatMoney,
  formatPeriod,
  listDate,
  settledAmount,
  isProfitAndLoss,
  todayIso,
  type Currency,
  type InvoiceRow,
} from "@/lib/finance";

const MONTH_NAMES = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];

type TenantSide = Pick<InvoiceRow, "id" | "lodging_id" | "invoice_number" | "counterparty_name" | "is_planned" | "paid_date" | "period_start" | "period_end" | "issue_date" | "gross_amount" | "currency">;

/**
 * Melyik időszakra szól a bérleti díj: a megadott időszak; ha nincs, a kezdő (vagy kiállítási)
 * nap hónapja. A bérbeadói és a bérlői oldal időszaka eltolódhat (pl. 1-jétől vs. 19-étől),
 * ezért átfedés alapján párosítunk.
 */
function rentPeriod(r: Pick<InvoiceRow, "period_start" | "period_end" | "issue_date">): [string, string] {
  const start = r.period_start ?? `${r.issue_date.slice(0, 7)}-01`;
  const end = r.period_end ?? addDays(addMonths(`${start.slice(0, 7)}-01`, 1), -1);
  return [start, end];
}
/** Legalább 7 nap közös (a határnapos érintkezés nem számít párnak). */
function overlaps(a: [string, string], b: [string, string]): boolean {
  const s = a[0] > b[0] ? a[0] : b[0];
  const e = a[1] < b[1] ? a[1] : b[1];
  return s <= e && (Date.parse(e) - Date.parse(s)) / 86_400_000 >= 6;
}

/**
 * Kiadások: minden kifizetés egy helyen — bérleti díj, rezsi, kaució, bér, adó és az egyéb
 * kiadások. Partnerre és szállásra is szűrhető (egész éves nézetben is), a bérleti díjaknál
 * pedig látszik, hogy ugyanarra a szállásra és hónapra kiszámláztuk-e már a bérlőnek.
 */
export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; company?: string; cat?: string; method?: string; paid?: string; q?: string; partner?: string; lodging?: string; person?: string }>;
}) {
  const sp = await searchParams;
  const today = todayIso();
  // „2026-12” = havi nézet, „2026” = egész év (partner / szállás szerinti áttekintéshez)
  const yearView = /^\d{4}$/.test(sp.month ?? "");
  const month = yearView ? sp.month! : /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);
  const y = Number(month.slice(0, 4));
  const m = yearView ? 12 : Number(month.slice(5, 7));
  const rangeStart = yearView ? `${y}-01-01` : `${month}-01`;
  const rangeEnd = yearView ? `${y}-12-31` : `${month}-${daysInMonth(y, m)}`;
  // "all" = minden cég (felülírja az oldalsávban kiválasztottat)
  const companyParam = sp.company ?? (await getSelectedCompanyId()) ?? "all";
  const company = companyParam === "all" ? undefined : companyParam;
  const cats = (sp.cat ?? "").split(",").filter((v) => (EXPENSE_CATEGORY_VALUES as readonly string[]).includes(v));
  const cat = cats.join(",");
  const method = sp.method && sp.method in PAYMENT_METHOD_LABELS ? sp.method : "";
  const paidFilter = sp.paid === "yes" || sp.paid === "no" ? sp.paid : "";
  const q = sp.q?.trim().replace(/[%,()]/g, " ") ?? "";
  const partner = sp.partner?.trim() ?? "";
  const lodging = /^[0-9a-f-]{36}$/i.test(sp.lodging ?? "") ? sp.lodging! : "";
  const person = /^[0-9a-f-]{36}$/i.test(sp.person ?? "") ? sp.person! : "";
  // A hónap-lapozás és a szűrő-űrlap ugyanezeket a paramétereket viszi tovább
  const keep = (patch: Record<string, string>) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ month, company: sp.company ?? "", cat, method, paid: paidFilter, q, partner, lodging, person, ...patch })) if (v) params.set(k, v);
    return `/dashboard/finance/expenses?${params}`;
  };

  const supabase = await createClient();
  const build = () => {
    let query = supabase
      .from("finance_invoices")
      .select(INVOICE_SELECT)
      .eq("direction", "in")
      // Előre kiállított számla (pl. szept. 25-én az októberi díj) az időszaka hónapjában látszik — lásd listDate
      .gte("issue_date", addMonths(rangeStart, -3))
      .lte("issue_date", rangeEnd)
      .or(`issue_date.gte.${rangeStart},period_start.gte.${rangeStart}`)
      .order("issue_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (company) query = query.eq("company_id", company);
    if (cats.length) query = query.in("category", cats);
    if (method) query = query.eq("payment_method", method);
    if (paidFilter === "yes") query = query.not("paid_date", "is", null);
    if (paidFilter === "no") query = query.is("paid_date", null);
    if (partner) query = query.eq("counterparty_name", partner);
    if (lodging) query = query.eq("lodging_id", lodging);
    if (person) query = query.eq("person_id", person);
    if (q) query = query.or(["description", "counterparty_name", "invoice_number", "location", "notes"].map((c) => `${c}.ilike.%${q}%`).join(","));
    return query;
  };

  const [res, options, { profile }, { data: peopleRows }, partnerRes, extras] = await Promise.all([
    fetchAll<InvoiceRow>(build),
    loadFormOptions(supabase),
    ensureCurrentUserProfile(),
    supabase.from("finance_company_people").select("id, name, company_id").is("end_date", null).order("name"),
    // Partner-szűrő: akiknek az elmúlt időszakban fizettünk (a választott cégnél)
    fetchAll<{ counterparty_name: string }>(() => {
      let pq = supabase.from("finance_invoices").select("counterparty_name").eq("direction", "in").gte("issue_date", `${y - 1}-01-01`);
      if (company) pq = pq.eq("company_id", company);
      return pq;
    }),
    loadInvoiceExtras(supabase),
  ]);
  if (res.error) throw res.error;
  const expenses = res.data.filter((e) => listDate(e).startsWith(month));
  const companyName = new Map(options.companies.map((c) => [c.id, c.name]));
  const partnerNames = [...new Set([...(partnerRes.data ?? []).map((r) => r.counterparty_name), ...(partner ? [partner] : [])])].sort((a, b) => a.localeCompare(b, "hu"));
  const lodgingOptions = options.lodgings.filter((l) => !company || l.company_id === company);
  const lodgingAddress = new Map(options.lodgings.map((l) => [l.id, l.address]));
  const personName = new Map(options.people.map((p) => [p.id, p.name]));
  const personOptions = options.people
    .filter((p) => !company || p.company_id === company)
    .map((p) => ({ value: p.id, label: `${p.name}${company ? "" : ` (${companyName.get(p.company_id) ?? "?"})`}${p.end_date ? " – kilépett" : ""}` }));

  // Bérleti díjak: a bérlő felé ugyanarra a szállásra és hónapra kiállított (vagy számlázandó) tételek
  const rentRows = expenses.filter((e) => e.category === "rent" && !extras.cancelled.has(e.id));
  const rentLodgings = [...new Set(rentRows.map((e) => e.lodging_id).filter((id): id is string => !!id))];
  const tenantSide = new Map<string, TenantSide[]>();
  // Több szállásra szóló közös bérlői szerződés (pl. Mana Loa 11. sz.): szállás nélküli tétel,
  // a szállás bérlőjéhez (partner) kötve — azoknál a szállásoknál párosul, ahol nincs saját bérlői tétel
  const sharedByTenant = new Map<string, TenantSide[]>();
  const tenantOfLodging = new Map<string, string>();
  if (rentLodgings.length) {
    const { data: lodTenants } = await supabase.from("finance_lodgings").select("id, tenant_id").in("id", rentLodgings);
    for (const l of lodTenants ?? []) if (l.tenant_id) tenantOfLodging.set(l.id, l.tenant_id);
    const tenantIds = [...new Set(tenantOfLodging.values())];
    if (tenantIds.length) {
      const { data: shared } = await fetchAll<TenantSide & { partner_id: string | null }>(() =>
        supabase
          .from("finance_invoices")
          .select("id, partner_id, lodging_id, invoice_number, counterparty_name, is_planned, paid_date, period_start, period_end, issue_date, gross_amount, currency")
          .eq("direction", "out")
          .eq("category", "rent")
          .is("lodging_id", null)
          .in("partner_id", tenantIds)
          .gte("issue_date", addMonths(rangeStart, -6))
          .lte("issue_date", rangeEnd),
      );
      for (const r of shared ?? []) {
        if (extras.cancelled.has(r.id) || !r.partner_id) continue;
        sharedByTenant.set(r.partner_id, [...(sharedByTenant.get(r.partner_id) ?? []), r]);
      }
    }
    const { data: outRows } = await fetchAll<TenantSide>(() =>
      supabase
        .from("finance_invoices")
        .select("id, lodging_id, invoice_number, counterparty_name, is_planned, paid_date, period_start, period_end, issue_date, gross_amount, currency")
        .eq("direction", "out")
        .eq("category", "rent")
        .in("lodging_id", rentLodgings)
        // Több hónapra előre kiállított bérlői számla (pl. 3 havi) is párosuljon
        .gte("issue_date", addMonths(rangeStart, -6))
        .lte("issue_date", rangeEnd),
    );
    for (const r of outRows ?? []) {
      if (extras.cancelled.has(r.id) || !r.lodging_id) continue;
      tenantSide.set(r.lodging_id, [...(tenantSide.get(r.lodging_id) ?? []), r]);
    }
  }
  const tenantOf = (e: InvoiceRow): (TenantSide & { shared?: boolean })[] => {
    if (!e.lodging_id) return [];
    const p = rentPeriod(e);
    const direct = (tenantSide.get(e.lodging_id) ?? []).filter((t) => overlaps(p, rentPeriod(t)));
    if (direct.length) return direct;
    const tenant = tenantOfLodging.get(e.lodging_id);
    return tenant ? (sharedByTenant.get(tenant) ?? []).filter((t) => overlaps(p, rentPeriod(t))).map((t) => ({ ...t, shared: true })) : [];
  };
  const rentStats = {
    count: rentRows.length,
    sums: rentRows.reduce((m, e) => m.set(e.currency, (m.get(e.currency) ?? 0) + settledAmount(e)), new Map<Currency, number>()),
    unpaid: rentRows.filter((e) => !e.paid_date).length,
    toInvoice: rentRows.filter((e) => tenantOf(e).some((t) => t.is_planned)).length,
    noTenant: rentRows.filter((e) => e.lodging_id && tenantOf(e).length === 0).length,
    noLodging: rentRows.filter((e) => !e.lodging_id).length,
  };

  const ids = expenses.map((e) => e.id);
  const receiptCount = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data: rows } = await supabase.from("finance_receipts").select("invoice_id").in("invoice_id", ids.slice(i, i + 300));
    for (const r of rows ?? []) receiptCount.set(r.invoice_id, (receiptCount.get(r.invoice_id) ?? 0) + 1);
  }

  // Devizánként: összes költség, ebből kifizetve / még fizetendő (és abból a törzsből várható)
  const totals = new Map<Currency, { total: number; paid: number; open: number; planned: number }>();
  const byCompany = new Map<string, number>();
  // A kp felvétel, a kölcsön és a kaució a listában marad, de nem költség — külön összegezzük
  const nonCost = new Map<string, number>();
  for (const e of expenses) {
    if (extras.cancelled.has(e.id)) continue;
    const amount = settledAmount(e);
    if (!isProfitAndLoss(e) || e.category === "deposit") {
      if (e.currency === "HUF") nonCost.set(e.category, (nonCost.get(e.category) ?? 0) + amount);
      continue;
    }
    const t = totals.get(e.currency) ?? { total: 0, paid: 0, open: 0, planned: 0 };
    t.total += amount;
    if (e.paid_date) t.paid += amount;
    else {
      t.open += amount;
      if (e.is_planned) t.planned += amount;
    }
    totals.set(e.currency, t);
    if (e.currency === "HUF") byCompany.set(e.company_id, (byCompany.get(e.company_id) ?? 0) + amount);
  }
  const unpaidCount = expenses.filter((e) => !e.paid_date && !extras.cancelled.has(e.id)).length;
  const missingReceipt = expenses.filter((e) => !receiptCount.get(e.id) && !e.is_planned).length;

  const prev = yearView ? String(y - 1) : addMonths(`${month}-01`, -1).slice(0, 7);
  const next = yearView ? String(y + 1) : addMonths(`${month}-01`, 1).slice(0, 7);
  const filtered = !!(cat || method || paidFilter || q || partner || lodging || person);
  const quickCats: { label: string; cats: string }[] = [
    { label: "Minden kiadás", cats: "" },
    { label: "Bérleti díjak", cats: "rent" },
    { label: "Rezsi", cats: "utility" },
    { label: "Kaució", cats: "deposit" },
    { label: "Bér és adók", cats: "salary,tax" },
    { label: "Egyéb kiadások", cats: "supplies,service,machine,bank,commission,other" },
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Kiadások"
        description="Minden kiadás egy helyen: bérleti díj, rezsi, kaució, bér és adó, és az egyéb kiadások. Szűrhető partnerre és szállásra (egész évre is). A bérleti díjaknál a „Bérlő felé” oszlop mutatja, hogy ugyanarra a szállásra és hónapra kiszámláztuk-e már a bérlőnek."
      />

      {options.companies.length === 0 ? (
        <p className="text-sm text-muted">
          Előbb vegyél fel legalább egy céget a{" "}
          <Link href="/dashboard/finance/companies" className="text-accent hover:underline">
            Cégek
          </Link>{" "}
          fülön.
        </p>
      ) : (
        <QuickExpenseForm
          agencyId={profile.agency_id}
          companies={options.companies}
          defaultCompanyId={company}
          partners={options.partners}
          today={today}
          people={(peopleRows ?? []) as { id: string; name: string; company_id: string }[]}
          lodgings={options.lodgings}
          persons={options.people}
        />
      )}

      <div className="flex flex-wrap items-center gap-1">
        {quickCats.map((f) => (
          <Link
            key={f.label}
            href={keep({ cat: f.cats })}
            className={`rounded-full border px-3 py-1 text-xs ${
              cat === f.cats ? "border-accent bg-accent-soft font-medium text-accent-hover" : "border-border text-muted hover:text-foreground"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={keep({ month: prev })} className={buttonVariants("secondary", "sm")} aria-label={yearView ? "Előző év" : "Előző hónap"}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Link>
          <span className="min-w-36 text-center text-sm font-semibold">{yearView ? `${y}. egész év` : `${y}. ${MONTH_NAMES[m - 1]}`}</span>
          <Link href={keep({ month: next })} className={buttonVariants("secondary", "sm")} aria-label={yearView ? "Következő év" : "Következő hónap"}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
          <Link href={keep({ month: yearView ? (String(y) === today.slice(0, 4) ? today.slice(0, 7) : `${y}-12`) : String(y) })} className="text-xs text-accent hover:underline">
            {yearView ? "Havi nézet" : "Egész év"}
          </Link>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {[...totals.entries()].map(([cur, t]) => (
            <span key={cur} className="flex flex-col tabular-nums" title="Az időszak minden költsége: a kifizetett, a még ki nem fizetett és a törzsből várható tételek is">
              <span className="font-semibold">Költség összesen: {formatMoney(t.total, cur)}</span>
              <span className="text-xs">
                <span className="text-success">ebből kifizetve: {formatMoney(t.paid, cur)}</span>
                {t.open > 0 && (
                  <>
                    {" · "}
                    <span className="text-danger">még fizetendő: {formatMoney(t.open, cur)}</span>
                    {t.planned > 0 && <span className="text-muted"> (ebből várható, törzsből: {formatMoney(t.planned, cur)})</span>}
                  </>
                )}
              </span>
            </span>
          ))}
          {[...nonCost.entries()].map(([c, sum]) => (
            <span key={c} className="tabular-nums text-muted" title="Nem költség: belső átvezetés, követelés vagy visszajáró kaució">
              + {c === "cash" ? "kp felvétel" : categoryLabel(c).toLowerCase()}: {formatMoney(sum)}
            </span>
          ))}
          {unpaidCount > 0 && <Badge variant="danger">{unpaidCount} nincs kifizetve</Badge>}
          {missingReceipt > 0 && <Badge variant="warning">{missingReceipt} tételhez nincs blokk</Badge>}
        </div>
      </div>

      <AutoFilterForm action="/dashboard/finance/expenses" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="month" value={month} />
        {options.companies.length > 0 && (
          <select name="company" defaultValue={companyParam} className={`${inputClass} w-auto py-1.5`}>
            <option value="all">Minden cég</option>
            {options.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <input name="q" defaultValue={q} placeholder="Keresés (mire, kinek, számlaszám, cím, megjegyzés)" className={`${inputClass} min-w-[220px] flex-1 py-1.5`} />
        <SearchSelectFilter
          name="partner"
          value={partner}
          options={partnerNames.map((p) => ({ value: p, label: p }))}
          allLabel="Minden partner"
          placeholder="Partner keresése…"
          className="w-[240px]"
        />
        <SearchSelectFilter
          name="lodging"
          value={lodging}
          options={lodgingOptions.map((l) => ({ value: l.id, label: l.address }))}
          allLabel="Minden szállás"
          placeholder="Szállás keresése (pl. Komlóssy)…"
          className="w-[260px]"
        />
        <SearchSelectFilter name="person" value={person} options={personOptions} allLabel="Minden személy" placeholder="Személy keresése…" className="w-[200px]" />
        <MultiSelectFilter name="cat" options={EXPENSE_CATEGORY_VALUES.map((v) => ({ value: v, label: categoryLabel(v) }))} selected={cats} allLabel="Minden kategória" noun="kategória" />
        <select name="method" defaultValue={method} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Minden fizetési mód</option>
          {Object.entries(PAYMENT_METHOD_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <select name="paid" defaultValue={paidFilter} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Kifizetve és nem kifizetve</option>
          <option value="yes">Csak kifizetett</option>
          <option value="no">Csak ki nem fizetett</option>
        </select>
        {filtered && (
          <Link href={`/dashboard/finance/expenses?month=${month}`} className="text-xs text-muted hover:text-foreground">
            Szűrők törlése
          </Link>
        )}
      </AutoFilterForm>

      {rentStats.count > 0 && (
        <Card className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
          <span className="font-medium">Bérleti díjak ({rentStats.count} tétel)</span>
          <span className="tabular-nums">
            bérbeadóknak:{" "}
            <span className="font-semibold">
              {[...rentStats.sums.entries()].map(([cur, sum]) => formatMoney(sum, cur)).join(" + ")}
            </span>
          </span>
          {rentStats.unpaid > 0 && <span className="text-danger">{rentStats.unpaid} még nincs kifizetve</span>}
          {rentStats.toInvoice > 0 && <span className="text-warning">{rentStats.toInvoice} szállásnál a bérlőnek még ki kell állítani a számlát</span>}
          {rentStats.noTenant > 0 && <span className="text-muted">{rentStats.noTenant} szállásnál nincs bérlői tétel erre a hónapra</span>}
          {rentStats.noLodging > 0 && <span className="text-muted">{rentStats.noLodging} tétel nincs szálláshoz kötve</span>}
          <Link href="/dashboard/finance/lodgings/grid" className="ml-auto text-xs text-accent hover:underline">
            Bérleti díjak havonta táblázat →
          </Link>
        </Card>
      )}

      {!company && byCompany.size > 0 && (
        <div className="flex flex-wrap gap-2">
          {[...byCompany.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([id, sum]) => (
              <span key={id} className="rounded-full border border-border px-2.5 py-1 text-xs text-muted">
                {companyName.get(id) ?? "?"}: <span className="font-medium text-foreground">{formatMoney(sum)}</span>
              </span>
            ))}
        </div>
      )}

      {expenses.length === 0 ? (
        <EmptyState icon={Receipt} title={yearView ? "Ebben az évben nincs a szűrésnek megfelelő kiadás" : "Ebben a hónapban még nincs rögzített kiadás"} description="A fenti űrlappal pár másodperc alatt felvehető." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <SortableTable
            className="w-full min-w-[980px] text-sm"
            columns={[
              { label: "Dátum", className: "px-4 py-2 font-medium" },
              { label: "Kinek / mire", className: "px-2 py-2 font-medium" },
              { label: "Cég", className: "px-2 py-2 font-medium" },
              { label: "Kategória", className: "px-2 py-2 font-medium" },
              { label: "Mód", className: "px-2 py-2 font-medium" },
              { label: "Bérlő felé", className: "px-2 py-2 font-medium" },
              { label: "Blokk", className: "px-2 py-2 font-medium" },
              { label: "Összeg", className: "px-4 py-2 text-right font-medium", money: true },
              { label: "", className: "w-8", sortable: false },
            ]}
            rows={expenses.map((e) => {
              const href = `/dashboard/finance/invoices/${e.id}?back=${encodeURIComponent(keep({}))}`;
              const count = receiptCount.get(e.id) ?? 0;
              const cancelled = extras.cancelled.has(e.id);
              const tenants = e.category === "rent" ? tenantOf(e) : [];
              const tenantSort = e.category !== "rent" ? "" : tenants.length === 0 ? "0" : tenants.some((t) => t.is_planned) ? "1" : tenants.every((t) => t.paid_date) ? "3" : "2";
              return {
                key: e.id,
                currency: e.currency,
                values: [
                  e.issue_date,
                  `${e.counterparty_name} ${e.description}`,
                  companyName.get(e.company_id),
                  categoryLabel(e.category),
                  `${PAYMENT_METHOD_LABELS[e.payment_method]} ${e.paid_date ? "1" : "0"}`,
                  tenantSort,
                  count,
                  settledAmount(e),
                  null,
                ],
                node: (
                  <tr className={`border-b border-border-subtle align-top last:border-0 hover:bg-background/60 ${cancelled ? "opacity-50" : ""}`}>
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                      {formatDate(e.issue_date)}
                      {listDate(e) !== e.issue_date && <div className="text-[11px] text-muted">előre, {formatDate(e.period_start)}-tól</div>}
                      {e.is_planned && <div className="text-[11px] font-medium text-warning">várható (törzsből)</div>}
                    </td>
                    <td className="max-w-[320px] px-2 py-2">
                      <Link href={href} className="font-medium text-foreground hover:underline" title="Adatlap megnyitása">
                        {e.counterparty_name}
                      </Link>
                      <Link
                        href={keep({ partner: e.counterparty_name })}
                        className="ml-1 inline-flex align-middle text-muted-subtle hover:text-accent"
                        title="Csak ennek a partnernek a kiadásai"
                        aria-label={`Szűrés erre a partnerre: ${e.counterparty_name}`}
                      >
                        <Filter className="h-3 w-3" />
                      </Link>
                      {e.counterparty_name !== e.description && (
                        <div className="text-xs text-muted">
                          <Link href={href} className="hover:underline">
                            {e.description}
                          </Link>
                        </div>
                      )}
                      {(e.lodging_id || e.location) && (
                        <div className="text-xs text-muted">
                          {e.lodging_id ? (
                            <Link href={keep({ lodging: e.lodging_id })} className="hover:underline" title="Csak ennek a szállásnak a kiadásai">
                              {lodgingAddress.get(e.lodging_id) ?? e.location}
                            </Link>
                          ) : (
                            e.location
                          )}
                          {e.period_start && <span className="tabular-nums"> · {formatPeriod(e.period_start, e.period_end)}</span>}
                        </div>
                      )}
                      <Link href={href} className="text-[11px] tabular-nums text-muted-subtle hover:underline">
                        {e.invoice_number ?? "adatlap →"}
                      </Link>
                      {e.person_id && personName.has(e.person_id) && (
                        <div className="text-xs">
                          <Link href={keep({ person: e.person_id })} className="text-accent hover:underline" title="Csak ennek a személynek a tételei">
                            👤 {personName.get(e.person_id)}
                          </Link>
                        </div>
                      )}
                      {cancelled && <div className="text-[11px] text-muted">{extras.irrelevant.has(e.id) ? "nem releváns" : "sztornózva"}</div>}
                    </td>
                    <td className="px-2 py-2 text-xs">{companyName.get(e.company_id)}</td>
                    <td className="px-2 py-2 text-xs">{categoryLabel(e.category)}</td>
                    <td className="px-2 py-2 text-xs">
                      {PAYMENT_METHOD_LABELS[e.payment_method]}
                      {e.paid_date ? (
                        <div className="font-medium text-success">✓ kifizetve {formatDate(e.paid_date)}</div>
                      ) : extras.irrelevant.has(e.id) ? (
                        <div>
                          <IrrelevantMini id={e.id} irrelevant />
                        </div>
                      ) : (
                        <>
                          <div className="font-medium text-danger">✗ nincs kifizetve</div>
                          {!cancelled && <IrrelevantMini id={e.id} irrelevant={false} />}
                        </>
                      )}
                    </td>
                    <td className="px-2 py-2 text-xs">
                      {e.category !== "rent" ? null : !e.lodging_id ? (
                        <span className="text-muted-subtle">nincs szálláshoz kötve</span>
                      ) : tenants.length === 0 ? (
                        <span className="text-muted">nincs bérlői tétel</span>
                      ) : (
                        <div className="flex flex-col gap-0.5">
                          {tenants.map((t) => (
                            <Link key={t.id} href={`/dashboard/finance/invoices/${t.id}?back=${encodeURIComponent(keep({}))}`} className="hover:underline">
                              {t.is_planned ? (
                                <span className="font-medium text-warning">számlázandó → {t.counterparty_name}</span>
                              ) : (
                                <>
                                  <span className="tabular-nums">{t.invoice_number ?? "számla"}</span>{" "}
                                  {t.paid_date ? <span className="text-success">✓ fizette</span> : <span className="text-danger">nem fizette még</span>}
                                </>
                              )}
                              <span className="text-muted"> · {formatMoney(Number(t.gross_amount), t.currency)}</span>
                              {t.shared && (
                                <span className="block text-[11px] text-muted" title="Több szállásra szóló közös bérlői szerződés">
                                  közös szerződés (több szállásra)
                                </span>
                              )}
                            </Link>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      {count ? (
                        <Link href={href} className="inline-flex items-center gap-1 text-xs text-accent">
                          <Paperclip className="h-3.5 w-3.5" />
                          {count}
                        </Link>
                      ) : e.is_planned ? null : (
                        <Link href={href} className="text-xs text-warning hover:underline">
                          hiányzik
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums">{formatMoney(settledAmount(e), e.currency)}</td>
                    <td className="w-8 px-2 py-2 text-right">
                      <RowDelete id={e.id} action={deleteInvoiceRow} />
                    </td>
                  </tr>
                ),
              };
            })}
          />
        </Card>
      )}
    </div>
  );
}
