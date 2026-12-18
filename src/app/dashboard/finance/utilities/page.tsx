import Link from "next/link";
import { Building, Zap } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { getSelectedCompanyId, listCompanies } from "@/lib/companies";
import { formatDate, formatMoney } from "@/lib/finance";
import { UTILITY_LABELS, UTILITY_SELECT, UTILITY_STATE_LABELS, utilityState, type UtilityBill, type UtilityKind, type UtilityState } from "@/lib/finance-utility";
import { MigrationNotice, isMissingTable } from "../migration-notice";
import { RebillControl, UtilityDelete, UtilityForm } from "./utility-client";
import { AutoFilterForm } from "@/components/ui/auto-filter-form";
import { SortableTable } from "@/components/ui/sortable-table";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { inputClass } from "@/components/ui/styles";

export const dynamic = "force-dynamic";

const STATE_TONE: Record<UtilityState, string> = {
  to_rebill: "text-warning",
  rebilled_open: "text-danger",
  done: "text-success",
  not_rebilled: "text-muted",
};

/**
 * Rezsi: szállásonként és közművenként a szolgáltatói számlák (fogyasztás, összeg, kifizetés),
 * és a továbbszámlázás nyomon követése — mi van még kiszámlázatlanul, mit nem fizetett ki a bérlő.
 */
export default async function UtilitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string; lodging?: string; utility?: string; state?: string; year?: string; q?: string; edit?: string }>;
}) {
  const sp = await searchParams;
  const companies = await listCompanies();
  const selected = await getSelectedCompanyId();
  const companyId = [sp.company, selected, companies[0]?.id].find((id) => id && companies.some((c) => c.id === id));
  if (!companyId) return <EmptyState icon={Building} title="Még nincs cég felvéve" description="Előbb vedd fel a cégeket a Cégek fülön." />;
  const lodgingFilter = sp.lodging ?? "";
  const utilityFilter = sp.utility && sp.utility in UTILITY_LABELS ? (sp.utility as UtilityKind) : "";
  const stateFilter = sp.state && sp.state in UTILITY_STATE_LABELS ? (sp.state as UtilityState) : "";
  const year = /^\d{4}$/.test(sp.year ?? "") ? sp.year! : "";
  // Számlaszám-keresés (szolgáltatói vagy továbbszámlázó számla); a PostgREST-szűrő miatt írásjelek nélkül
  const search = (sp.q ?? "").replace(/[^\p{L}\p{N}\-\/]/gu, "").trim().slice(0, 60);
  const listHref = `/dashboard/finance/utilities?${new URLSearchParams(Object.entries({ company: companyId, lodging: lodgingFilter, utility: utilityFilter, state: stateFilter, year, q: search }).filter(([, v]) => v))}`;

  const supabase = await createClient();
  const [billRes, { data: lodgingRows }] = await Promise.all([
    fetchAll<UtilityBill>(() => {
      let q = supabase.from("finance_utility_bills").select(UTILITY_SELECT).eq("company_id", companyId).order("period_start", { ascending: false, nullsFirst: false });
      if (lodgingFilter) q = q.eq("lodging_id", lodgingFilter);
      if (utilityFilter) q = q.eq("utility", utilityFilter);
      if (year) q = q.gte("period_start", `${year}-01-01`).lte("period_start", `${year}-12-31`);
      if (search) q = q.or(`supplier_invoice.ilike.*${search}*,rebill_invoice_number.ilike.*${search}*`);
      return q;
    }),
    supabase.from("finance_lodgings").select("id, address").eq("company_id", companyId).order("address"),
  ]);
  if (isMissingTable(billRes.error as { code?: string })) return <MigrationNotice file="0054_finance_utility_bills.sql" />;
  if (billRes.error) throw billRes.error;
  const lodgings = (lodgingRows ?? []) as { id: string; address: string }[];
  const address = new Map(lodgings.map((l) => [l.id, l.address]));
  const all = billRes.data;
  const bills = stateFilter ? all.filter((b) => utilityState(b) === stateFilter) : all;
  const editing = sp.edit ? all.find((b) => b.id === sp.edit) ?? null : null;

  const sumOf = (s: UtilityState) => {
    const list = all.filter((b) => utilityState(b) === s);
    return { n: list.length, sum: list.reduce((t, b) => t + Number(b.gross_amount ?? 0), 0) };
  };
  const toRebill = sumOf("to_rebill");
  const openAtTenant = sumOf("rebilled_open");
  const unpaidBySupplier = all.filter((b) => !b.paid_date);
  const stateLink = (s: UtilityState) => `/dashboard/finance/utilities?${new URLSearchParams({ company: companyId, state: s })}`;
  const periodLabel = (b: UtilityBill) =>
    b.period_start ? `${formatDate(b.period_start)}${b.period_end && b.period_end !== b.period_start ? ` – ${formatDate(b.period_end)}` : ""}` : (b.period_text ?? "—");

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Rezsi"
        description="Szállásonként és közművenként a szolgáltatói számlák (fogyasztás, összeg, kifizetés), és a továbbszámlázás: mi van még kiszámlázatlanul, és mit nem fizetett még ki a bérlő."
      />
      {companies.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {companies.map((c) => (
            <Link key={c.id} href={`/dashboard/finance/utilities?company=${c.id}`} className={buttonVariants(c.id === companyId ? "primary" : "secondary", "sm")}>
              {c.name}
            </Link>
          ))}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Link href={stateLink("to_rebill")}>
          <Card className="flex h-full flex-col gap-1 p-4 transition-colors hover:border-accent/40">
            <span className="text-xs text-muted">Továbbszámlázandó</span>
            <span className={`text-xl font-semibold tabular-nums ${toRebill.n ? "text-warning" : ""}`}>{formatMoney(toRebill.sum)}</span>
            <span className="text-[11px] text-muted">{toRebill.n} tétel még nincs kiszámlázva a bérlőnek</span>
          </Card>
        </Link>
        <Link href={stateLink("rebilled_open")}>
          <Card className="flex h-full flex-col gap-1 p-4 transition-colors hover:border-accent/40">
            <span className="text-xs text-muted">Kiszámlázva, a bérlő még nem fizette</span>
            <span className={`text-xl font-semibold tabular-nums ${openAtTenant.n ? "text-danger" : ""}`}>{formatMoney(openAtTenant.sum)}</span>
            <span className="text-[11px] text-muted">{openAtTenant.n} tétel</span>
          </Card>
        </Link>
        <Card className="flex h-full flex-col gap-1 p-4">
          <span className="text-xs text-muted">Szolgáltatónak még nem fizettük</span>
          <span className="text-xl font-semibold tabular-nums">{formatMoney(unpaidBySupplier.reduce((t, b) => t + Number(b.gross_amount ?? 0), 0))}</span>
          <span className="text-[11px] text-muted">{unpaidBySupplier.length} tétel kifizetési dátum nélkül</span>
        </Card>
      </div>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-sm font-semibold">{editing ? "Rezsi-tétel módosítása" : "Új rezsi-tétel"}</h2>
        <UtilityForm key={editing?.id ?? "new"} companyId={companyId} lodgings={lodgings} bill={editing} defaultLodgingId={lodgingFilter || undefined} cancelHref={listHref} />
      </Card>

      <AutoFilterForm action="/dashboard/finance/utilities" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="company" value={companyId} />
        <select name="lodging" defaultValue={lodgingFilter} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Minden szállás</option>
          {lodgings.map((l) => (
            <option key={l.id} value={l.id}>
              {l.address}
            </option>
          ))}
        </select>
        <select name="utility" defaultValue={utilityFilter} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Minden közmű</option>
          {Object.entries(UTILITY_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select name="state" defaultValue={stateFilter} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Minden állapot</option>
          {Object.entries(UTILITY_STATE_LABELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select name="year" defaultValue={year} className={`${inputClass} w-auto py-1.5`}>
          <option value="">Minden év</option>
          {[2027, 2026, 2025].map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <input name="q" defaultValue={search} placeholder="Számlaszám…" className={`${inputClass} w-44 py-1.5`} />
        {(lodgingFilter || utilityFilter || stateFilter || year || search) && (
          <Link href={`/dashboard/finance/utilities?company=${companyId}`} className="text-xs text-muted hover:text-foreground">
            Szűrők törlése
          </Link>
        )}
      </AutoFilterForm>

      {bills.length === 0 ? (
        <EmptyState icon={Zap} title="Nincs rezsi-tétel" description="A fenti űrlappal rögzítheted a szolgáltatói számlákat; a lista megmutatja, mit kell még továbbszámlázni." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <SortableTable
            className="w-full min-w-[1150px] text-sm"
            columns={[
              { label: "Szállás", className: "px-4 py-2 font-medium" },
              { label: "Közmű", className: "px-2 py-2 font-medium" },
              { label: "Időszak", className: "px-2 py-2 font-medium" },
              { label: "Fogyasztás", className: "px-2 py-2 text-right font-medium" },
              { label: "Bruttó", className: "px-2 py-2 text-right font-medium" },
              { label: "Kifizettük", className: "px-2 py-2 font-medium" },
              { label: "Továbbszámlázás", className: "px-2 py-2 font-medium", kind: "text" },
              { label: "", className: "w-16", sortable: false },
            ]}
            rows={bills.map((b) => {
              const st = utilityState(b);
              return {
                key: b.id,
                values: [b.lodging_id ? address.get(b.lodging_id) : null, UTILITY_LABELS[b.utility], b.period_start, b.consumption, b.gross_amount === null ? null : Number(b.gross_amount), b.paid_date, `${["to_rebill", "rebilled_open", "done", "not_rebilled"].indexOf(st)} ${b.rebill_invoice_number ?? ""}`, null],
                node: (
                  <tr className="border-t border-border-subtle align-top hover:bg-background/60">
                    <td className="max-w-[240px] px-4 py-2">
                      {b.lodging_id ? (
                        <Link href={`/dashboard/finance/utilities?company=${companyId}&lodging=${b.lodging_id}`} className="font-medium hover:underline">
                          {address.get(b.lodging_id)}
                        </Link>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                      {b.units && <div className="text-xs text-muted">{b.units}</div>}
                    </td>
                    <td className="px-2 py-2">
                      {UTILITY_LABELS[b.utility]}
                      {b.supplier_invoice && <div className="text-xs text-muted">{b.supplier_invoice}</div>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs tabular-nums">{periodLabel(b)}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-right text-xs tabular-nums">
                      {b.consumption !== null ? `${Number(b.consumption).toLocaleString("hu-HU")} ${b.consumption_unit ?? ""}` : (b.consumption_text ?? "—")}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right font-medium tabular-nums">
                      {b.gross_amount !== null ? formatMoney(Number(b.gross_amount)) : "—"}
                      {b.net_amount !== null && <div className="text-[11px] font-normal text-muted">nettó {formatMoney(Number(b.net_amount))}</div>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-xs tabular-nums">{b.paid_date ? formatDate(b.paid_date) : <span className="text-warning">még nem</span>}</td>
                    <td className="px-2 py-2">
                      <div className={`mb-0.5 text-[11px] font-medium ${STATE_TONE[st]}`}>{UTILITY_STATE_LABELS[st]}</div>
                      <RebillControl bill={b} />
                      {b.notes && <div className="mt-0.5 max-w-[260px] text-[11px] text-muted">{b.notes}</div>}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Link href={`${listHref}&edit=${b.id}`} className="text-xs text-accent hover:underline">
                          Szerk.
                        </Link>
                        <UtilityDelete id={b.id} />
                      </div>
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
