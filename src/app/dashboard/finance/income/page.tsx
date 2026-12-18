import Link from "next/link";
import { MultiSelectFilter } from "@/components/ui/multi-select-filter";
import { SearchSelectFilter } from "@/components/ui/search-select-filter";
import { AutoFilterForm } from "@/components/ui/auto-filter-form";
import { ChevronLeft, ChevronRight, Filter, Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { getSelectedCompanyId } from "@/lib/companies";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { loadFormOptions } from "../data";
import { QuickIncomeForm } from "./quick-income-form";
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
  CATEGORIES,
  INVOICE_SELECT,
  PAYMENT_METHOD_LABELS,
  addMonths,
  categoryLabel,
  daysInMonth,
  formatDate,
  formatMoney,
  formatPeriod,
  listDate,
  formatSignedMoney,
  isProfitAndLoss,
  settledAmount,
  todayIso,
  type Currency,
  type InvoiceRow,
} from "@/lib/finance";

const MONTH_NAMES = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
const UUID_RE = /^[0-9a-f-]{36}$/i;

/**
 * Bevételek: minden befolyó (és várt) pénz egy helyen — kiállított számlák és számla nélküli bevételek.
 * Partnerre, szállásra és személyre is szűrhető (egész éves nézetben is); az összesítő mutatja,
 * mennyi folyt be és mennyit várunk még (ebből mennyi számlát kell még kiállítani).
 */
export default async function IncomePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; company?: string; cat?: string; got?: string; q?: string; partner?: string; lodging?: string; person?: string }>;
}) {
  const sp = await searchParams;
  const today = todayIso();
  // „2026-12” = havi nézet, „2026” = egész év
  const yearView = /^\d{4}$/.test(sp.month ?? "");
  const month = yearView ? sp.month! : /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : today.slice(0, 7);
  const y = Number(month.slice(0, 4));
  const m = yearView ? 12 : Number(month.slice(5, 7));
  const rangeStart = yearView ? `${y}-01-01` : `${month}-01`;
  const rangeEnd = yearView ? `${y}-12-31` : `${month}-${daysInMonth(y, m)}`;
  const companyParam = sp.company ?? (await getSelectedCompanyId()) ?? "all";
  const company = companyParam === "all" ? undefined : companyParam;
  const cats = (sp.cat ?? "").split(",").filter((v) => CATEGORIES.some((c) => c.value === v));
  const cat = cats.join(",");
  const got = sp.got === "yes" || sp.got === "no" ? sp.got : "";
  const q = sp.q?.trim().replace(/[%,()]/g, " ") ?? "";
  const partner = sp.partner?.trim() ?? "";
  const lodging = UUID_RE.test(sp.lodging ?? "") ? sp.lodging! : "";
  const person = UUID_RE.test(sp.person ?? "") ? sp.person! : "";
  const keep = (patch: Record<string, string>) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ month, company: sp.company ?? "", cat, got, q, partner, lodging, person, ...patch })) if (v) params.set(k, v);
    return `/dashboard/finance/income?${params}`;
  };

  const supabase = await createClient();
  const build = () => {
    let query = supabase
      .from("finance_invoices")
      .select(INVOICE_SELECT)
      .eq("direction", "out")
      // Előre kiállított számla (pl. szept. 25-én az októberi díj) az időszaka hónapjában látszik — lásd listDate
      .gte("issue_date", addMonths(rangeStart, -3))
      .lte("issue_date", rangeEnd)
      .or(`issue_date.gte.${rangeStart},period_start.gte.${rangeStart}`)
      .order("issue_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (company) query = query.eq("company_id", company);
    if (cats.length) query = query.in("category", cats);
    if (got === "yes") query = query.not("paid_date", "is", null);
    if (got === "no") query = query.is("paid_date", null);
    if (partner) query = query.eq("counterparty_name", partner);
    if (lodging) query = query.eq("lodging_id", lodging);
    if (person) query = query.eq("person_id", person);
    if (q) query = query.or(["description", "counterparty_name", "invoice_number", "notes", "location"].map((c) => `${c}.ilike.%${q}%`).join(","));
    return query;
  };

  const [res, options, partnerRes, extras] = await Promise.all([
    fetchAll<InvoiceRow>(build),
    loadFormOptions(supabase),
    // Partner-szűrő: akiknek az elmúlt időszakban számláztunk (a választott cégnél)
    fetchAll<{ counterparty_name: string }>(() => {
      let pq = supabase.from("finance_invoices").select("counterparty_name").eq("direction", "out").gte("issue_date", `${y - 1}-01-01`);
      if (company) pq = pq.eq("company_id", company);
      return pq;
    }),
    loadInvoiceExtras(supabase),
  ]);
  if (res.error) throw res.error;
  const items = res.data.filter((i) => listDate(i).startsWith(month));
  const companyName = new Map(options.companies.map((c) => [c.id, c.name]));
  const partnerNames = [...new Set([...(partnerRes.data ?? []).map((r) => r.counterparty_name), ...(partner ? [partner] : [])])].sort((a, b) => a.localeCompare(b, "hu"));
  const lodgingOptions = options.lodgings.filter((l) => !company || l.company_id === company);
  const lodgingAddress = new Map(options.lodgings.map((l) => [l.id, l.address]));
  const personName = new Map(options.people.map((p) => [p.id, p.name]));
  const personOptions = options.people
    .filter((p) => !company || p.company_id === company)
    .map((p) => ({ value: p.id, label: `${p.name}${company ? "" : ` (${companyName.get(p.company_id) ?? "?"})`}${p.end_date ? " – kilépett" : ""}` }));

  // Devizánként: összes bevétel, ebből befolyt / még várjuk (és abból a még ki nem állított számla)
  const totals = new Map<Currency, { total: number; got: number; open: number; planned: number }>();
  const byCompany = new Map<string, number>();
  // Kaució, kölcsön, osztalék: pénzmozgás, de nem bevétel — külön összegezzük
  const nonIncome = new Map<string, number>();
  for (const i of items) {
    if (extras.cancelled.has(i.id)) continue;
    const amount = settledAmount(i);
    if (!isProfitAndLoss(i) || i.category === "deposit") {
      if (i.currency === "HUF") nonIncome.set(i.category, (nonIncome.get(i.category) ?? 0) + amount);
      continue;
    }
    const t = totals.get(i.currency) ?? { total: 0, got: 0, open: 0, planned: 0 };
    t.total += amount;
    if (i.paid_date) t.got += amount;
    else {
      t.open += amount;
      if (i.is_planned) t.planned += amount;
    }
    totals.set(i.currency, t);
    if (i.currency === "HUF") byCompany.set(i.company_id, (byCompany.get(i.company_id) ?? 0) + amount);
  }
  const overdue = items.filter((i) => !i.paid_date && !i.is_planned && !extras.cancelled.has(i.id) && i.due_date && i.due_date < today).length;
  const toIssue = items.filter((i) => i.is_planned).length;

  const prev = yearView ? String(y - 1) : addMonths(`${month}-01`, -1).slice(0, 7);
  const next = yearView ? String(y + 1) : addMonths(`${month}-01`, 1).slice(0, 7);
  const filtered = !!(cat || got || q || partner || lodging || person);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Bevételek"
        description="Minden pénz, ami befolyik vagy befolyik majd: a kiállított számlák és a számla nélküli bevételek (pl. készpénzben kapott bérleti díj, kaució, jutalék). Partnerre, szállásra és személyre is szűrhető, egész évre is."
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
        <QuickIncomeForm
          companies={options.companies}
          defaultCompanyId={company}
          partners={options.partners}
          today={today}
          people={options.people}
          lodgings={options.lodgings}
        />
      )}
      <p className="-mt-2 text-xs text-muted">
        Rendszeres (havi) bevételhez, pl. bérleti díjhoz inkább{" "}
        <Link href="/dashboard/finance/schedules/new" className="text-accent hover:underline">
          számla-törzset
        </Link>{" "}
        vegyél fel — onnan a rendszer minden hónapban magától előkészíti a számlát. Gépbérlést és tagi kölcsön-visszafizetést a saját fülén rögzíts (a lista azokat is mutatja).
      </p>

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
            <span key={cur} className="flex flex-col tabular-nums" title="Az időszak minden bevétele: a befolyt, a még ki nem fizetett és a még ki nem állított (törzsből várható) tételek is">
              <span className="font-semibold">Bevétel összesen: {formatMoney(t.total, cur)}</span>
              <span className="text-xs">
                <span className="text-success">ebből befolyt: {formatMoney(t.got, cur)}</span>
                {t.open > 0 && (
                  <>
                    {" · "}
                    <span className="text-danger">még várjuk: {formatMoney(t.open, cur)}</span>
                    {t.planned > 0 && <span className="text-muted"> (ebből még ki kell állítani a számlát: {formatMoney(t.planned, cur)})</span>}
                  </>
                )}
              </span>
            </span>
          ))}
          {[...nonIncome.entries()].map(([c, sum]) => (
            <span key={c} className="tabular-nums text-muted" title="Nem bevétel: kaució, kölcsön vagy belső átvezetés">
              + {categoryLabel(c).toLowerCase()}: {formatMoney(sum)}
            </span>
          ))}
          {overdue > 0 && <Badge variant="danger">{overdue} lejárt, nem fizették ki</Badge>}
          {toIssue > 0 && <Badge variant="warning">{toIssue} számlát még ki kell állítani</Badge>}
        </div>
      </div>

      <AutoFilterForm action="/dashboard/finance/income" className="flex flex-wrap items-end gap-2">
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
        <input name="q" defaultValue={q} placeholder="Keresés (kinek, mi után, számlaszám, cím)" className={`${inputClass} min-w-[220px] flex-1 py-1.5`} />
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
        <MultiSelectFilter name="cat" options={CATEGORIES} selected={cats} allLabel="Minden kategória" noun="kategória" />
        <select name="got" defaultValue={got} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Megérkezett és várt is</option>
          <option value="yes">Csak megérkezett</option>
          <option value="no">Csak még nem érkezett meg</option>
        </select>
        {filtered && (
          <Link href={`/dashboard/finance/income?month=${month}`} className="text-xs text-muted hover:text-foreground">
            Szűrők törlése
          </Link>
        )}
      </AutoFilterForm>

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

      {items.length === 0 ? (
        <EmptyState icon={Wallet} title={yearView ? "Ebben az évben nincs a szűrésnek megfelelő bevétel" : "Ebben a hónapban még nincs bevétel"} description="A fenti űrlappal pár másodperc alatt rögzíthető." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <SortableTable
            className="w-full min-w-[880px] text-sm"
            columns={[
              { label: "Dátum", className: "px-4 py-2 font-medium" },
              { label: "Kinek · mi után", className: "px-2 py-2 font-medium" },
              { label: "Számlaszám", className: "px-2 py-2 font-medium", kind: "text" },
              { label: "Cég", className: "px-2 py-2 font-medium" },
              { label: "Kategória", className: "px-2 py-2 font-medium" },
              { label: "Állapot", className: "px-2 py-2 font-medium", kind: "text" },
              { label: "Összeg", className: "px-4 py-2 text-right font-medium", money: true },
              { label: "", className: "w-8", sortable: false },
            ]}
            rows={items.map((i) => {
              const href = `/dashboard/finance/invoices/${i.id}?back=${encodeURIComponent(keep({}))}`;
              const late = !i.paid_date && !i.is_planned && i.due_date && i.due_date < today;
              const cancelled = extras.cancelled.has(i.id);
              return {
                key: i.id,
                currency: i.currency,
                values: [
                  i.issue_date,
                  i.counterparty_name,
                  i.invoice_number ?? "",
                  companyName.get(i.company_id),
                  categoryLabel(i.category),
                  i.is_planned ? "1" : late ? "2" : i.paid_date ? `4 ${i.paid_date}` : `3 ${i.due_date ?? ""}`,
                  settledAmount(i),
                  null,
                ],
                node: (
                  <tr key={i.id} className={`border-b border-border-subtle align-top last:border-0 hover:bg-background/60 ${cancelled ? "opacity-50" : ""}`}>
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                      {formatDate(i.issue_date)}
                      {listDate(i) !== i.issue_date && <div className="text-[11px] text-muted">előre, {formatDate(i.period_start)}-tól</div>}
                    </td>
                    <td className="max-w-[320px] px-2 py-2">
                      <Link href={href} className="font-medium text-foreground hover:underline" title="Adatlap megnyitása">
                        {i.counterparty_name}
                      </Link>
                      <Link
                        href={keep({ partner: i.counterparty_name })}
                        className="ml-1 inline-flex align-middle text-muted-subtle hover:text-accent"
                        title="Csak ennek a partnernek a tételei"
                        aria-label={`Szűrés erre a partnerre: ${i.counterparty_name}`}
                      >
                        <Filter className="h-3 w-3" />
                      </Link>
                      <div className="text-xs text-muted">
                        <Link href={href} className="hover:underline">
                          {i.description}
                        </Link>
                      </div>
                      {(i.lodging_id || i.location) && (
                        <div className="text-xs text-muted">
                          {i.lodging_id ? (
                            <Link href={keep({ lodging: i.lodging_id })} className="hover:underline" title="Csak ennek a szállásnak a tételei">
                              {lodgingAddress.get(i.lodging_id) ?? i.location}
                            </Link>
                          ) : (
                            i.location
                          )}
                          {i.period_start && <span className="tabular-nums"> · {formatPeriod(i.period_start, i.period_end)}</span>}
                        </div>
                      )}
                      {i.person_id && personName.has(i.person_id) && (
                        <div className="text-xs">
                          <Link href={keep({ person: i.person_id })} className="text-accent hover:underline" title="Csak ennek a személynek a tételei">
                            👤 {personName.get(i.person_id)}
                          </Link>
                        </div>
                      )}
                      {cancelled && <div className="text-[11px] text-muted">{extras.irrelevant.has(i.id) ? "nem releváns" : "sztornózva"}</div>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs tabular-nums">
                      {i.invoice_number ? (
                        <Link href={href} className="hover:underline">
                          {i.invoice_number}
                        </Link>
                      ) : i.is_planned ? (
                        <span className="text-warning">még nincs</span>
                      ) : (
                        <span className="text-muted-subtle">—</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-xs">{companyName.get(i.company_id)}</td>
                    <td className="px-2 py-2 text-xs">{categoryLabel(i.category)}</td>
                    <td className="px-2 py-2 text-xs">
                      {i.is_planned ? (
                        <Link href={href} className="font-medium text-warning hover:underline">
                          Számlát ki kell állítani
                        </Link>
                      ) : i.paid_date ? (
                        <span className="font-medium text-success">✓ megérkezett {formatDate(i.paid_date)}</span>
                      ) : extras.irrelevant.has(i.id) ? (
                        <IrrelevantMini id={i.id} irrelevant />
                      ) : (
                        <>
                          <span className={`font-medium ${late && !cancelled ? "text-danger" : "text-muted"}`}>
                            {late ? `✗ lejárt (${formatDate(i.due_date)})` : `várjuk ${i.due_date ? formatDate(i.due_date) : ""}`}
                          </span>
                          {!cancelled && (
                            <div>
                              <IrrelevantMini id={i.id} irrelevant={false} />
                            </div>
                          )}
                        </>
                      )}
                      <div className="text-muted">{PAYMENT_METHOD_LABELS[i.payment_method]}</div>
                    </td>
                    <td className={`whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums ${settledAmount(i) < 0 ? "text-danger" : "text-success"}`}>
                      {formatSignedMoney(settledAmount(i), i.currency)}
                    </td>
                    <td className="w-8 px-2 py-2 text-right">
                      <RowDelete id={i.id} action={deleteInvoiceRow} />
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
