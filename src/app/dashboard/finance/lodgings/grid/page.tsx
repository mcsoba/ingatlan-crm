import Link from "next/link";
import { Building, ChevronLeft, ChevronRight, Home } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { getSelectedCompanyId, listCompanies } from "@/lib/companies";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { INVOICE_SELECT, formatMoney, todayIso, type Currency, type InvoiceRow } from "@/lib/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export const dynamic = "force-dynamic";

const MONTHS = ["jan.", "febr.", "márc.", "ápr.", "máj.", "jún.", "júl.", "aug.", "szept.", "okt.", "nov.", "dec."];

type Cell = { amount: number; currency: Currency; paid: number; total: number; late: boolean; ids: string[] };

/** Melyik hónapra szól a bérleti díj: az időszak kezdete, ha nincs, a kiállítás napja. */
const monthOf = (r: InvoiceRow) => (r.period_start ?? r.issue_date).slice(0, 7);

/**
 * Bérleti díjak havonta (az Excel „bérleti díj tulaj / bérlő” lapjai helyett): szállásonként két sor —
 * a bérbeadónak fizetett és a bérlőtől kapott díj —, hónaponként kifizetve / nyitott / lejárt jelöléssel.
 */
export default async function RentGridPage({ searchParams }: { searchParams: Promise<{ company?: string; year?: string }> }) {
  const sp = await searchParams;
  const today = todayIso();
  const year = /^\d{4}$/.test(sp.year ?? "") ? Number(sp.year) : Number(today.slice(0, 4));
  const companies = await listCompanies();
  const selected = await getSelectedCompanyId();
  const companyId = [sp.company, selected, companies[0]?.id].find((id) => id && companies.some((c) => c.id === id));
  if (!companyId) return <EmptyState icon={Building} title="Még nincs cég felvéve" description="Előbb vedd fel a cégeket a Cégek fülön." />;
  const link = (patch: Record<string, string>) => `/dashboard/finance/lodgings/grid?${new URLSearchParams({ company: companyId, year: String(year), ...patch })}`;

  const supabase = await createClient();
  const [{ data: lodgingRows }, rentRes, extras] = await Promise.all([
    supabase.from("finance_lodgings").select("id, address, landlord_id, tenant_id").eq("company_id", companyId).order("address"),
    fetchAll<InvoiceRow>(() =>
      supabase
        .from("finance_invoices")
        .select(INVOICE_SELECT)
        .eq("company_id", companyId)
        .eq("category", "rent")
        .not("lodging_id", "is", null)
        .gte("issue_date", `${year - 1}-10-01`)
        .lte("issue_date", `${year}-12-31`),
    ),
    loadInvoiceExtras(supabase),
  ]);
  if (rentRes.error) throw rentRes.error;
  const lodgings = (lodgingRows ?? []) as { id: string; address: string }[];

  // lodging|direction|YYYY-MM → cella
  const cells = new Map<string, Cell>();
  for (const r of rentRes.data) {
    if (extras.cancelled.has(r.id) || r.is_planned) continue;
    const m = monthOf(r);
    if (!m.startsWith(String(year))) continue;
    const key = `${r.lodging_id}|${r.direction}|${m}`;
    const c = cells.get(key) ?? { amount: 0, currency: r.currency, paid: 0, total: 0, late: false, ids: [] };
    c.amount += Number(r.gross_amount);
    c.total++;
    if (r.paid_date) c.paid++;
    else if (r.due_date && r.due_date < today) c.late = true;
    c.ids.push(r.id);
    cells.set(key, c);
  }
  const used = new Set([...cells.keys()].map((k) => k.split("|")[0]));
  const shown = lodgings.filter((l) => used.has(l.id));
  const nowMonth = today.slice(0, 7);

  const renderCell = (lodgingId: string, dir: "in" | "out", mi: number) => {
    const m = `${year}-${String(mi + 1).padStart(2, "0")}`;
    const c = cells.get(`${lodgingId}|${dir}|${m}`);
    if (!c) {
      const missing = m < nowMonth;
      return <span className={`text-xs ${missing ? "text-muted-subtle" : "text-muted-subtle/50"}`}>—</span>;
    }
    const state = c.paid === c.total ? "paid" : c.late ? "late" : "open";
    const tone = state === "paid" ? "bg-success/10 text-success" : state === "late" ? "bg-danger/10 text-danger" : "bg-warning/10 text-warning";
    const href = c.ids.length === 1 ? `/dashboard/finance/invoices/${c.ids[0]}?back=${encodeURIComponent(link({}))}` : `/dashboard/finance/invoices?cat=rent&year=${year}&month=${mi + 1}`;
    return (
      <Link href={href} className={`block whitespace-nowrap rounded px-1.5 py-1 text-right text-xs tabular-nums hover:opacity-80 ${tone}`} title={state === "paid" ? "kifizetve" : state === "late" ? "lejárt, nincs kifizetve" : "nincs még kifizetve"}>
        {state === "paid" ? "✓ " : state === "late" ? "✗ " : ""}
        {c.currency === "HUF" ? `${Math.round(c.amount / 1000).toLocaleString("hu-HU")} e` : formatMoney(c.amount, c.currency)}
        {c.total > 1 && <span className="opacity-70"> ({c.total})</span>}
      </Link>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Bérleti díjak havonta"
        description="Szállásonként: a bérbeadónak fizetett (felső sor) és a bérlőtől kapott (alsó sor) bérleti díj hónaponként. Zöld = kifizetve, sárga = még nyitott, piros = lejárt. Ezer forintban; a hónap az időszak kezdete szerint."
        action={
          <Link href="/dashboard/finance/lodgings" className={buttonVariants("secondary", "sm")}>
            Szállások listája
          </Link>
        }
      />
      {companies.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {companies.map((c) => (
            <Link key={c.id} href={`/dashboard/finance/lodgings/grid?company=${c.id}&year=${year}`} className={buttonVariants(c.id === companyId ? "primary" : "secondary", "sm")}>
              {c.name}
            </Link>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <Link href={link({ year: String(year - 1) })} className={buttonVariants("secondary", "sm")} aria-label="Előző év">
          <ChevronLeft className="h-3.5 w-3.5" />
        </Link>
        <span className="min-w-16 text-center text-sm font-semibold">{year}</span>
        <Link href={link({ year: String(year + 1) })} className={buttonVariants("secondary", "sm")} aria-label="Következő év">
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={Home} title="Nincs szálláshoz kötött bérleti díj ebben az évben" description="A bérleti díj tételeknél add meg a szállást (Számlák → tétel adatlapja), vagy vegyél fel számla-törzset a szálláshoz." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[1200px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted">
                <th className="sticky left-0 z-10 bg-surface px-4 py-2 font-medium">Szállás</th>
                <th className="px-1 py-2 font-medium" />
                {MONTHS.map((m, i) => (
                  <th key={m} className={`px-1 py-2 text-right font-medium ${`${year}-${String(i + 1).padStart(2, "0")}` === nowMonth ? "text-foreground" : ""}`}>
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((l) =>
                (["in", "out"] as const).map((dir) => (
                  <tr key={`${l.id}${dir}`} className={dir === "in" ? "border-t border-border-subtle" : ""}>
                    {dir === "in" && (
                      <td rowSpan={2} className="sticky left-0 z-10 max-w-[260px] bg-surface px-4 py-1.5 align-top">
                        <Link href={`/dashboard/finance/lodgings/${l.id}`} className="font-medium hover:underline">
                          {l.address}
                        </Link>
                      </td>
                    )}
                    <td className="whitespace-nowrap px-1 py-1 text-[11px] text-muted">{dir === "in" ? "bérbeadónak" : "bérlőtől"}</td>
                    {MONTHS.map((_, i) => (
                      <td key={i} className="px-0.5 py-0.5">
                        {renderCell(l.id, dir, i)}
                      </td>
                    ))}
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
