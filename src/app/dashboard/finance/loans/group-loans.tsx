import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { formatDate, formatMoney, formatSignedMoney } from "@/lib/finance";
import { deleteGroupLoanMove } from "../loan-actions";
import { RowDelete } from "../row-delete";
import { SortableTable } from "@/components/ui/sortable-table";
import { Card } from "@/components/ui/card";

type Row = {
  id: string;
  company_id: string;
  direction: "in" | "out";
  counterparty_name: string;
  description: string;
  paid_date: string | null;
  issue_date: string;
  gross_amount: number;
  notes: string | null;
};

/**
 * Cégek közötti kölcsön a kiválasztott cég szemszögéből: amit mi adtunk másik cégnek (a mi
 * nyilvántartásunkban) és amit más cégtől kaptunk (az ő nyilvántartásukban, a mi nevünkre).
 */
export async function GroupLoans({ companyId, companies }: { companyId: string; companies: { id: string; name: string }[] }) {
  const supabase = await createClient();
  const { data, error } = await fetchAll<Row>(() =>
    supabase
      .from("finance_invoices")
      .select("id, company_id, direction, counterparty_name, description, paid_date, issue_date, gross_amount, notes")
      .eq("category", "group_loan")
      .order("issue_date", { ascending: false }),
  );
  if (error) throw error;
  const me = companies.find((c) => c.id === companyId)!;
  const nameOf = new Map(companies.map((c) => [c.id, c.name]));
  // A partner-cég felismerése a névből (pl. „Bluegate Housing” → a „Bluegate” cég)
  const companyByName = (name: string) => companies.find((c) => name.toLowerCase().includes(c.name.toLowerCase()) || c.name.toLowerCase().includes(name.toLowerCase()));
  const mine = data.filter((r) => r.company_id === companyId);
  // Ha egy cégpárról nekünk is van saját nyilvántartásunk, azt használjuk (különben a kölcsön kétszer számítana);
  // a másik cég rekordjait csak akkor mutatjuk, ha nálunk nincs rögzítve semmi az adott céggel.
  const ownPartners = new Set(mine.map((r) => companyByName(r.counterparty_name)?.id).filter(Boolean));
  const toMe = data.filter((r) => r.company_id !== companyId && companyByName(r.counterparty_name)?.id === companyId && !ownPartners.has(r.company_id));

  // Egyenleg partner-cégenként: + = ők tartoznak nekünk, − = mi tartozunk nekik
  const balance = new Map<string, number>();
  const add = (k: string, v: number) => balance.set(k, (balance.get(k) ?? 0) + v);
  for (const r of mine) if (r.paid_date) add(companyByName(r.counterparty_name)?.name ?? r.counterparty_name, r.direction === "in" ? Number(r.gross_amount) : -Number(r.gross_amount));
  for (const r of toMe) if (r.paid_date) add(nameOf.get(r.company_id) ?? "?", r.direction === "in" ? -Number(r.gross_amount) : Number(r.gross_amount));

  const rows = [
    ...mine.map((r) => ({ r, other: companyByName(r.counterparty_name)?.name ?? r.counterparty_name, effect: r.direction === "in" ? Number(r.gross_amount) : -Number(r.gross_amount), own: true })),
    ...toMe.map((r) => ({ r, other: nameOf.get(r.company_id) ?? "?", effect: r.direction === "in" ? -Number(r.gross_amount) : Number(r.gross_amount), own: false })),
  ];

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div>
        <h2 className="text-sm font-semibold">Cégek közötti kölcsön</h2>
        <p className="text-xs text-muted">
          A {me.name} és a többi saját cég közötti kölcsönök. Az új mozgások mindkét cégnél rögzülnek (törléskor mindkét helyről törlődnek). Nem bevétel / költség, csak pénzmozgás — a Havi pénzmozgásban külön sorban látszik.
        </p>
      </div>
      {balance.size > 0 && (
        <div className="flex flex-wrap gap-3">
          {[...balance.entries()].map(([name, v]) => (
            <div key={name} className="rounded-lg border border-border px-3 py-2">
              <div className="text-xs text-muted">{name}</div>
              <div className={`text-lg font-semibold tabular-nums ${v < 0 ? "text-danger" : ""}`}>{formatMoney(Math.abs(v))}</div>
              <div className="text-[11px] text-muted">{v > 0 ? `${name} tartozik nekünk` : v < 0 ? `mi tartozunk a(z) ${name} cégnek` : "rendezve"}</div>
            </div>
          ))}
        </div>
      )}
      {rows.length === 0 && <p className="text-sm text-muted">Még nincs cégek közötti kölcsön — a fenti űrlapon a „Kivel?” mezőben válaszd a céget.</p>}
      {rows.length > 0 && (
        <SortableTable
          className="w-full min-w-[640px] text-sm"
          columns={[
            { label: "Dátum", className: "px-2 py-2 font-medium" },
            { label: "Cég", className: "px-2 py-2 font-medium" },
            { label: "Mi", className: "px-2 py-2 font-medium" },
            { label: "Egyenleg változása", className: "px-2 py-2 text-right font-medium", money: true },
            { label: "", className: "w-8", sortable: false },
          ]}
          rows={rows.map(({ r, other, effect, own }) => ({
            key: r.id,
            values: [r.paid_date ?? r.issue_date, other, r.description, effect, null],
            node: (
              <tr className="border-t border-border-subtle">
                <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{formatDate(r.paid_date ?? r.issue_date)}</td>
                <td className="px-2 py-1.5">{other}</td>
                <td className="px-2 py-1.5">
                  {own ? (
                    <Link href={`/dashboard/finance/invoices/${r.id}`} className="hover:underline">
                      {r.description}
                    </Link>
                  ) : (
                    <span>{r.direction === "in" ? `kölcsönt kaptunk tőle` : "visszafizettük"}</span>
                  )}
                  {!own && <div className="text-xs text-muted">a(z) {other} nyilvántartásából</div>}
                  {r.notes && own && <div className="max-w-[360px] truncate text-xs text-muted">{r.notes.replace(/;?\s*Excel-import \([^)]*\)/, "")}</div>}
                </td>
                <td className={`whitespace-nowrap px-2 py-1.5 text-right font-medium tabular-nums ${effect < 0 ? "text-danger" : ""}`}>{formatSignedMoney(effect)}</td>
                <td className="px-2 py-1.5 text-right">{own && <RowDelete id={r.id} action={deleteGroupLoanMove} title="Törlés mindkét cégnél" />}</td>
              </tr>
            ),
          }))}
        />
      )}
    </Card>
  );
}
