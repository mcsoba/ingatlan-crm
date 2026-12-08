import Link from "next/link";
import { Building, KeyRound } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { getSelectedCompanyId, listCompanies } from "@/lib/companies";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { INVOICE_SELECT, LODGING_SELECT, formatDate, formatMoney, settledAmount, type Currency, type InvoiceRow, type LodgingRow } from "@/lib/finance";
import { SortableTable } from "@/components/ui/sortable-table";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export const dynamic = "force-dynamic";

type Line = {
  key: string;
  label: string;
  sub: string;
  lodgingId: string | null;
  currency: Currency;
  paid: number; // mi fizettük (bérbeadónak)
  received: number; // nekünk fizették (bérlő)
  open: number; // még nem rendezett kaució-tétel
  last: string | null;
  declaredPaid: number | null; // a szállás adatlapján rögzített kaució
  declaredReceived: number | null;
};

/**
 * Kauciók: a „Kaució” kategóriájú tételekből szállásonként / partnerenként — mennyit fizettünk a
 * bérbeadóknak, mennyit kaptunk a bérlőktől, és mi a szállás adatlapján rögzített összeg.
 */
export default async function DepositsPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const sp = await searchParams;
  const companies = await listCompanies();
  const selected = await getSelectedCompanyId();
  const companyId = [sp.company, selected, companies[0]?.id].find((id) => id && companies.some((c) => c.id === id));
  if (!companyId) return <EmptyState icon={Building} title="Még nincs cég felvéve" description="Előbb vedd fel a cégeket a Cégek fülön." />;

  const supabase = await createClient();
  const [depRes, lodgRes, extras] = await Promise.all([
    fetchAll<InvoiceRow>(() => supabase.from("finance_invoices").select(INVOICE_SELECT).eq("company_id", companyId).eq("category", "deposit").order("issue_date", { ascending: false })),
    supabase.from("finance_lodgings").select(LODGING_SELECT).eq("company_id", companyId),
    loadInvoiceExtras(supabase),
  ]);
  if (depRes.error) throw depRes.error;
  const lodgings = (lodgRes.data ?? []) as LodgingRow[];
  const lodgingById = new Map(lodgings.map((l) => [l.id, l]));

  const lines = new Map<string, Line>();
  const line = (key: string, init: () => Omit<Line, "paid" | "received" | "open" | "last">) => {
    if (!lines.has(key)) lines.set(key, { ...init(), paid: 0, received: 0, open: 0, last: null });
    return lines.get(key)!;
  };
  for (const r of depRes.data) {
    if (extras.cancelled.has(r.id)) continue;
    const lodging = r.lodging_id ? lodgingById.get(r.lodging_id) : undefined;
    const key = `${lodging ? lodging.id : `p:${r.counterparty_name.toLowerCase()}`}|${r.currency}`;
    const l = line(key, () => ({
      key,
      label: lodging?.address ?? r.counterparty_name,
      sub: lodging ? r.counterparty_name : (r.location ?? ""),
      lodgingId: lodging?.id ?? null,
      currency: r.currency,
      declaredPaid: lodging && r.currency === "HUF" ? lodging.lease_deposit : null,
      declaredReceived: lodging && r.currency === "HUF" ? lodging.sublease_deposit : null,
    }));
    if (lodging && !l.sub.includes(r.counterparty_name)) l.sub = [l.sub, r.counterparty_name].filter(Boolean).join(", ");
    if (!r.paid_date) {
      l.open += Number(r.gross_amount);
      continue;
    }
    if (r.direction === "in") l.paid += settledAmount(r);
    else l.received += settledAmount(r);
    if (!l.last || r.paid_date > l.last) l.last = r.paid_date;
  }
  // Szállás, amelynél csak az adatlapon van kaució (tétel nélkül)
  for (const lg of lodgings) {
    if (!lg.lease_deposit && !lg.sublease_deposit) continue;
    if ([...lines.values()].some((l) => l.lodgingId === lg.id)) continue;
    lines.set(`${lg.id}|HUF`, {
      key: `${lg.id}|HUF`, label: lg.address, sub: "csak a szállás adatlapján", lodgingId: lg.id, currency: "HUF",
      paid: 0, received: 0, open: 0, last: null, declaredPaid: lg.lease_deposit, declaredReceived: lg.sublease_deposit,
    });
  }
  const list = [...lines.values()];
  const sum = (cur: Currency, f: (l: Line) => number) => list.filter((l) => l.currency === cur).reduce((s, l) => s + f(l), 0);
  const currencies = [...new Set(list.map((l) => l.currency))].sort((a) => (a === "HUF" ? -1 : 1));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Kauciók"
        description="Szállásonként: mennyi kauciót fizettünk a bérbeadóknak (ez visszajár nekünk), mennyit kaptunk a bérlőktől (ezt mi tartjuk), és mi van a szállás adatlapján rögzítve. A „Kaució” kategóriájú tételekből."
      />
      {companies.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {companies.map((c) => (
            <Link key={c.id} href={`/dashboard/finance/deposits?company=${c.id}`} className={buttonVariants(c.id === companyId ? "primary" : "secondary", "sm")}>
              {c.name}
            </Link>
          ))}
        </div>
      )}

      {list.length === 0 ? (
        <EmptyState icon={KeyRound} title="Ennél a cégnél nincs kaució" description="Kaució-tételt a Bevételek / Kiadások / Számlák oldalon „Kaució” kategóriával rögzíthetsz, vagy a szállás adatlapján add meg." />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {currencies.flatMap((cur) => [
              <Card key={`p${cur}`} className="flex flex-col gap-1 p-4">
                <span className="text-xs text-muted">Bérbeadóknál (visszajár nekünk){cur === "EUR" ? " — euró" : ""}</span>
                <span className="text-xl font-semibold tabular-nums">{formatMoney(sum(cur, (l) => l.paid), cur)}</span>
              </Card>,
              <Card key={`r${cur}`} className="flex flex-col gap-1 p-4">
                <span className="text-xs text-muted">Bérlőktől kapott (mi tartjuk){cur === "EUR" ? " — euró" : ""}</span>
                <span className="text-xl font-semibold tabular-nums">{formatMoney(sum(cur, (l) => l.received), cur)}</span>
              </Card>,
            ])}
          </div>
          <Card className="overflow-x-auto p-0">
            <SortableTable
              className="w-full min-w-[860px] text-sm"
              columns={[
                { label: ["Szállás", "partner"], className: "px-4 py-2 font-medium" },
                { label: "Mi fizettük", className: "px-2 py-2 text-right font-medium", money: true },
                { label: "Nekünk fizették", className: "px-2 py-2 text-right font-medium", money: true },
                { label: "Nincs rendezve", className: "px-2 py-2 text-right font-medium", money: true },
                { label: "Adatlapon (fizettük / kaptuk)", className: "px-2 py-2 text-right font-medium", sortable: false },
                { label: "Utolsó mozgás", className: "px-4 py-2 font-medium" },
              ]}
              rows={list.map((l) => ({
                key: l.key,
                currency: l.currency,
                values: [[l.label, l.sub], l.paid || null, l.received || null, l.open || null, null, l.last],
                node: (
                  <tr className="border-t border-border-subtle align-top">
                    <td className="px-4 py-2">
                      {l.lodgingId ? (
                        <Link href={`/dashboard/finance/lodgings/${l.lodgingId}`} className="font-medium hover:underline">
                          {l.label}
                        </Link>
                      ) : (
                        <Link href={`/dashboard/finance/invoices?q=${encodeURIComponent(l.label)}&cat=deposit`} className="font-medium hover:underline">
                          {l.label}
                        </Link>
                      )}
                      <div className="text-xs text-muted">{l.sub}</div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{l.paid ? formatMoney(l.paid, l.currency) : "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{l.received ? formatMoney(l.received, l.currency) : "—"}</td>
                    <td className={`whitespace-nowrap px-2 py-2 text-right tabular-nums ${l.open ? "text-warning" : "text-muted"}`}>{l.open ? formatMoney(l.open, l.currency) : "—"}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-right text-xs tabular-nums text-muted">
                      {l.declaredPaid || l.declaredReceived ? `${l.declaredPaid ? formatMoney(Number(l.declaredPaid)) : "—"} / ${l.declaredReceived ? formatMoney(Number(l.declaredReceived)) : "—"}` : "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 tabular-nums text-muted">{l.last ? formatDate(l.last) : "—"}</td>
                  </tr>
                ),
              }))}
            />
          </Card>
        </>
      )}
    </div>
  );
}
