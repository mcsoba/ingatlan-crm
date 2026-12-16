import Link from "next/link";
import { Building, ChevronLeft, ChevronRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { getSelectedCompanyId, listCompanies } from "@/lib/companies";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { inputClass } from "@/components/ui/styles";
import { loadEurRates } from "@/lib/mnb";

const formatRate = (r: number) => r.toLocaleString("hu-HU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import {
  CATEGORIES,
  INVOICE_SELECT,
  addMonths,
  categoryLabel,
  daysInMonth,
  formatDate,
  formatMoney,
  formatSignedMoney,
  isProfitAndLoss,
  listDate,
  settledAmount,
  szjaAmount,
  todayIso,
  type Currency,
  type InvoiceRow,
} from "@/lib/finance";

export const dynamic = "force-dynamic";

const MONTH_NAMES = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
const SHORT_MONTHS = ["jan", "feb", "márc", "ápr", "máj", "jún", "júl", "aug", "szept", "okt", "nov", "dec"];
const TOTAL = "__total";
// Csak ha az MNB nem érhető el és kézi árfolyam sincs megadva
const FALLBACK_EUR_RATE = 370;

/** Összeg cégenként (+ összesen) egy sorhoz */
type Cells = Map<string, number>;
function add(cells: Cells, companyId: string, amount: number) {
  cells.set(companyId, (cells.get(companyId) ?? 0) + amount);
  cells.set(TOTAL, (cells.get(TOTAL) ?? 0) + amount);
}

type Ledger = {
  income: Map<string, Cells>; // kategória → cellák
  expense: Map<string, Cells>;
  other: Map<string, Cells>; // nem eredmény jellegű pénzmozgás, előjelesen (+ be, − ki)
  szja: Cells; // bérbeadóktól levont / ráfizetett SZJA (a NAV-nak fizetendő)
};
const emptyLedger = (): Ledger => ({ income: new Map(), expense: new Map(), other: new Map(), szja: new Map() });
const cellsOf = (m: Map<string, Cells>, key: string) => {
  let c = m.get(key);
  if (!c) m.set(key, (c = new Map()));
  return c;
};
const sumOf = (m: Map<string, Cells>, col: string) => [...m.values()].reduce((s, c) => s + (c.get(col) ?? 0), 0);

/**
 * Eredmény / összesítő: egy időszak (hónap vagy év) bevételei és költségei kategóriánként,
 * az eredmény, a nem eredmény jellegű pénzmozgások (kölcsön, kaució, osztalék) és ami ezek
 * után marad — cégenként és összesítve. Két nézet: tényleges (kifizetés napja szerint) és
 * várható (az időszak minden tétele, a még ki nem fizetett és a törzsből várható is).
 */
export default async function SummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; company?: string; basis?: string; rate?: string }>;
}) {
  const sp = await searchParams;
  const today = todayIso();
  // Alapból az idei év; „2026-12” = havi nézet
  const raw = sp.month ?? "";
  const month: string = /^\d{4}(-\d{2})?$/.test(raw) ? raw : today.slice(0, 4);
  const yearView = month.length === 4;
  const y = Number(month.slice(0, 4));
  const m = yearView ? 12 : Number(month.slice(5, 7));
  const rangeStart = yearView ? `${y}-01-01` : `${month}-01`;
  const rangeEnd = yearView ? `${y}-12-31` : `${month}-${daysInMonth(y, m)}`;
  const basis = sp.basis === "all" ? "all" : "paid";
  // Euró → forint a közös összesítőhöz (átírható; a pontos könyvelési árfolyam tételenként eltérhet)
  // Alapból az MNB hivatalos napi árfolyama tételenként; kézzel megadott árfolyam felülírja
  const rateNum = Number((sp.rate ?? "").replace(",", "."));
  const manualRate = Number.isFinite(rateNum) && rateNum > 100 && rateNum < 1000 ? rateNum : null;

  const companies = await listCompanies();
  if (!companies.length) return <EmptyState icon={Building} title="Még nincs cég felvéve" description="Előbb vedd fel a cégeket a Cégek fülön." />;
  const companyParam = sp.company ?? (await getSelectedCompanyId()) ?? "all";
  const selected = companies.filter((c) => companyParam === "all" || c.id === companyParam);
  const shown = selected.length ? selected : companies;
  const shownIds = new Set(shown.map((c) => c.id));
  const columns = shown.length > 1 ? [...shown.map((c) => ({ id: c.id, name: c.name })), { id: TOTAL, name: "Összesen" }] : [{ id: shown[0].id, name: shown[0].name }];
  const companyParamOut = shown.length > 1 ? "all" : shown[0].id;
  const link = (patch: Record<string, string>) =>
    `/dashboard/finance/summary?${new URLSearchParams({ month, company: companyParamOut, basis, ...(manualRate ? { rate: String(manualRate) } : {}), ...patch })}`;

  const supabase = await createClient();
  const [invRes, balRes, extras, mnb] = await Promise.all([
    fetchAll<InvoiceRow>(() =>
      supabase
        .from("finance_invoices")
        .select(INVOICE_SELECT)
        .or(
          `and(paid_date.gte.${rangeStart},paid_date.lte.${rangeEnd}),and(issue_date.gte.${addMonths(rangeStart, -3)},issue_date.lte.${rangeEnd})`,
        ),
    ),
    supabase.from("finance_bank_balances").select("company_id, balance_date, balance").lte("balance_date", rangeEnd).order("balance_date", { ascending: false }),
    loadInvoiceExtras(supabase),
    manualRate ? Promise.resolve(null) : loadEurRates(rangeStart, rangeEnd, today),
  ]);
  if (invRes.error) throw invRes.error;
  /** Ft/€ az adott napon: kézi árfolyam, különben az MNB napi árfolyama */
  const eurRate = (day: string) => manualRate ?? mnb?.on(day) ?? FALLBACK_EUR_RATE;
  const eurUsed = { eur: 0, huf: 0 }; // a ténylegesen alkalmazott átlagárfolyamhoz

  // Melyik napra esik a tétel a választott nézetben (null = nem tartozik az időszakba)
  const dayOf = (i: InvoiceRow): string | null => {
    if (basis === "paid") return i.paid_date && i.paid_date >= rangeStart && i.paid_date <= rangeEnd ? i.paid_date : null;
    const d = listDate(i);
    return d >= rangeStart && d <= rangeEnd ? d : null;
  };

  // Devizánként külön kimutatás + egy közös, forintra átszámolt (tételenként a saját napi árfolyamán);
  // év nézetben havi bontás is (forintra átszámolva)
  const ledgers = new Map<Currency, Ledger>();
  const combined = emptyLedger();
  const monthly = new Map<string, { income: number; expense: number; other: number }>();
  for (const i of invRes.data) {
    if (!shownIds.has(i.company_id) || extras.cancelled.has(i.id)) continue;
    const day = dayOf(i);
    if (!day) continue;
    let led = ledgers.get(i.currency);
    if (!led) ledgers.set(i.currency, (led = emptyLedger()));
    const amount = settledAmount(i);
    const mm = monthly.get(day.slice(0, 7)) ?? { income: 0, expense: 0, other: 0 };
    // A kp felvétel / befizetés a bank és a pénztár közti átvezetés: a cég pénzét nem változtatja
    if (i.category === "cash") continue;
    const factor = i.currency === "EUR" ? eurRate(day) : 1;
    const hufAmount = amount * factor;
    if (i.currency === "EUR") {
      eurUsed.eur += Math.abs(amount);
      eurUsed.huf += Math.abs(hufAmount);
    }
    if (!isProfitAndLoss(i) || i.category === "deposit") {
      const signed = i.direction === "out" ? amount : -amount;
      add(cellsOf(led.other, i.category), i.company_id, signed);
      add(cellsOf(combined.other, i.category), i.company_id, signed * factor);
      mm.other += signed * factor;
    } else if (i.direction === "out") {
      add(cellsOf(led.income, i.category), i.company_id, amount);
      add(cellsOf(combined.income, i.category), i.company_id, hufAmount);
      mm.income += hufAmount;
    } else {
      add(cellsOf(led.expense, i.category), i.company_id, amount);
      add(cellsOf(combined.expense, i.category), i.company_id, hufAmount);
      mm.expense += hufAmount;
      if (i.szja_withheld || i.szja_on_top) add(led.szja, i.company_id, szjaAmount(Number(i.gross_amount), i.currency));
    }
    monthly.set(day.slice(0, 7), mm);
  }
  const avgRate = eurUsed.eur > 0 ? eurUsed.huf / eurUsed.eur : null;
  if (!ledgers.has("HUF")) ledgers.set("HUF", emptyLedger());

  // Bankszámla: a legutolsó rögzített egyenleg az időszak végéig (cégenként)
  const lastBalance = new Map<string, { date: string; balance: number }>();
  if (!balRes.error)
    for (const b of balRes.data ?? []) if (!lastBalance.has(b.company_id)) lastBalance.set(b.company_id, { date: b.balance_date, balance: Number(b.balance) });

  const order = (keys: Iterable<string>) => [...keys].sort((a, b) => CATEGORIES.findIndex((c) => c.value === a) - CATEGORIES.findIndex((c) => c.value === b));
  const prev = yearView ? String(y - 1) : addMonths(`${month}-01`, -1).slice(0, 7);
  const next = yearView ? String(y + 1) : addMonths(`${month}-01`, 1).slice(0, 7);
  const periodLabel = yearView ? `${y}. egész év` : `${y}. ${MONTH_NAMES[m - 1]}`;
  const listHref = (kind: "income" | "expenses", companyId: string, cat?: string) =>
    `/dashboard/finance/${kind}?${new URLSearchParams({ month, company: companyId === TOTAL ? "all" : companyId, ...(cat ? { cat } : {}), ...(basis === "paid" ? { [kind === "income" ? "got" : "paid"]: "yes" } : {}) })}`;

  const money = (n: number, cur: Currency) => (Math.abs(n) < 0.5 ? <span className="text-muted-subtle">—</span> : formatMoney(n, cur));
  const signed = (n: number, cur: Currency) =>
    Math.abs(n) < 0.5 ? <span className="text-muted-subtle">—</span> : <span className={n < 0 ? "text-danger" : "text-success"}>{formatSignedMoney(n, cur)}</span>;
  const thClass = "px-3 py-2 text-right font-medium whitespace-nowrap";
  const tdClass = "px-3 py-1.5 text-right tabular-nums whitespace-nowrap";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Eredmény"
        description="Mi jött be, mi ment ki, mi maradt: bevételek és költségek kategóriánként (bérleti díj, rezsi, bér, adók…), az eredmény, majd a kölcsönök, kauciók és osztalék után megmaradó pénz — cégenként és összesítve."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={link({ month: prev })} className={buttonVariants("secondary", "sm")} aria-label="Előző időszak">
            <ChevronLeft className="h-3.5 w-3.5" />
          </Link>
          <span className="min-w-36 text-center text-sm font-semibold">{periodLabel}</span>
          <Link href={link({ month: next })} className={buttonVariants("secondary", "sm")} aria-label="Következő időszak">
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
          <Link href={link({ month: yearView ? (String(y) === today.slice(0, 4) ? today.slice(0, 7) : `${y}-12`) : String(y) })} className="text-xs text-accent hover:underline">
            {yearView ? "Havi nézet" : "Egész év"}
          </Link>
        </div>
        <div className="flex flex-wrap gap-1">
          <Link href={link({ company: "all" })} className={buttonVariants(shown.length > 1 ? "primary" : "secondary", "sm")}>
            Minden cég
          </Link>
          {companies.map((c) => (
            <Link key={c.id} href={link({ company: c.id })} className={buttonVariants(shown.length === 1 && shown[0].id === c.id ? "primary" : "secondary", "sm")}>
              {c.name}
            </Link>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Link href={link({ basis: "paid" })} className={buttonVariants(basis === "paid" ? "primary" : "secondary", "sm")}>
          Tényleges (kifizetés szerint)
        </Link>
        <Link href={link({ basis: "all" })} className={buttonVariants(basis === "all" ? "primary" : "secondary", "sm")}>
          Várható (minden tétel)
        </Link>
        <span className="text-xs text-muted">
          {basis === "paid"
            ? "Csak a ténylegesen kifizetett / befolyt pénz, a kifizetés napja szerint."
            : "Az időszak minden tétele: a kifizetett, a még ki nem fizetett és a törzsből várható is (a tétel időszaka szerint)."}
        </span>
      </div>

      {ledgers.has("EUR") &&
        (() => {
          // Mindkét deviza együtt, forintra átszámolva
          const conv = (pick: (led: Ledger, col: string) => number, col: string) => pick(combined, col);
          const rows: { label: string; pick: (led: Ledger, col: string) => number; tone?: string; signed?: boolean; strong?: boolean }[] = [
            { label: "Bevételek", pick: (l, c) => sumOf(l.income, c), tone: "text-success" },
            { label: "Költségek", pick: (l, c) => sumOf(l.expense, c), tone: "text-danger" },
            { label: "Eredmény", pick: (l, c) => sumOf(l.income, c) - sumOf(l.expense, c), signed: true, strong: true },
            { label: "Egyéb pénzmozgás (kölcsön, kaució, osztalék)", pick: (l, c) => sumOf(l.other, c), signed: true },
            { label: "Maradék pénz", pick: (l, c) => sumOf(l.income, c) - sumOf(l.expense, c) + sumOf(l.other, c), signed: true, strong: true },
          ];
          return (
            <Card className="overflow-x-auto border-accent/40 p-0">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
                <div className="text-sm font-semibold">Mindkét deviza együtt, forintra átszámolva</div>
                <form action="/dashboard/finance/summary" className="flex items-center gap-1.5 text-xs text-muted">
                  <input type="hidden" name="month" value={month} />
                  <input type="hidden" name="company" value={companyParamOut} />
                  <input type="hidden" name="basis" value={basis} />
                  <label htmlFor="eur-rate">1 € =</label>
                  <input
                    id="eur-rate"
                    name="rate"
                    defaultValue={manualRate ? String(manualRate) : ""}
                    placeholder={mnb ? String(Math.round(mnb.latest.rate * 100) / 100).replace(".", ",") : "pl. 370"}
                    inputMode="decimal"
                    className={`${inputClass} w-20 py-1 text-right`}
                  />
                  <span>Ft</span>
                  <button type="submit" className={buttonVariants("secondary", "sm")}>
                    Kézi árfolyammal
                  </button>
                  {manualRate && (
                    <Link href={link({ rate: "" })} className="text-accent hover:underline">
                      vissza az MNB árfolyamra
                    </Link>
                  )}
                </form>
              </div>
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted">
                    <th className="px-4 py-2 text-left font-medium">{periodLabel}</th>
                    {columns.map((c) => (
                      <th key={c.id} className={`${thClass} ${c.id === TOTAL ? "text-foreground" : ""}`}>
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label} className={`border-b border-border-subtle last:border-0 ${r.strong ? "font-semibold" : ""}`}>
                      <td className={`px-4 py-1.5 ${r.tone ?? ""}`}>{r.label}</td>
                      {columns.map((c) => {
                        const v = conv(r.pick, c.id);
                        return (
                          <td key={c.id} className={`${tdClass} ${r.tone ?? ""} ${r.label === "Maradék pénz" ? "text-base" : ""}`}>
                            {r.signed ? signed(v, "HUF") : money(v, "HUF")}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-4 pb-3 text-[11px] text-muted">
                {manualRate
                  ? `Az euró tételek kézi árfolyamon (${formatRate(manualRate)} Ft/€) számolva.`
                  : mnb
                    ? `Az euró tételek tételenként az MNB hivatalos napi árfolyamán számolva (${basis === "paid" ? "a kifizetés napján" : "a tétel napján; jövőbeli tételnél a legutolsó árfolyamon"}) — átlagosan ${avgRate ? formatRate(avgRate) : "–"} Ft/€; legutolsó MNB árfolyam: ${formatRate(mnb.latest.rate)} Ft/€ (${formatDate(mnb.latest.date)}).`
                    : `Az MNB árfolyam most nem érhető el — becsült ${formatRate(FALLBACK_EUR_RATE)} Ft/€ árfolyamon számolva; adj meg kézi árfolyamot.`}{" "}
                A részletek devizánként lent.
              </p>
            </Card>
          );
        })()}

      {[...ledgers.entries()].map(([cur, led]) => {
        const incomeTotal = (col: string) => sumOf(led.income, col);
        const expenseTotal = (col: string) => sumOf(led.expense, col);
        const otherTotal = (col: string) => sumOf(led.other, col);
        const result = (col: string) => incomeTotal(col) - expenseTotal(col);
        const left = (col: string) => result(col) + otherTotal(col);
        const showBank = cur === "HUF" && shown.some((c) => lastBalance.has(c.id));
        return (
          <Card key={cur} className="overflow-x-auto p-0">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="px-4 py-2 text-left font-medium">{cur === "HUF" ? "Forint" : "Euró"} · {periodLabel}</th>
                  {columns.map((c) => (
                    <th key={c.id} className={`${thClass} ${c.id === TOTAL ? "text-foreground" : ""}`}>
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/* Bevételek */}
                <tr className="bg-success-soft/40">
                  <td className="px-4 py-1.5 font-semibold text-success">Bevételek</td>
                  {columns.map((c) => (
                    <td key={c.id} className={`${tdClass} font-semibold text-success`}>
                      {money(incomeTotal(c.id), cur)}
                    </td>
                  ))}
                </tr>
                {order(led.income.keys()).map((cat) => (
                  <tr key={`i${cat}`} className="border-b border-border-subtle">
                    <td className="px-4 py-1.5 pl-8 text-muted">{categoryLabel(cat)}</td>
                    {columns.map((c) => (
                      <td key={c.id} className={tdClass}>
                        <Link href={listHref("income", c.id, cat)} className="hover:underline">
                          {money(led.income.get(cat)?.get(c.id) ?? 0, cur)}
                        </Link>
                      </td>
                    ))}
                  </tr>
                ))}

                {/* Költségek */}
                <tr className="bg-danger-soft/40">
                  <td className="px-4 py-1.5 font-semibold text-danger">Költségek</td>
                  {columns.map((c) => (
                    <td key={c.id} className={`${tdClass} font-semibold text-danger`}>
                      {money(expenseTotal(c.id), cur)}
                    </td>
                  ))}
                </tr>
                {order(led.expense.keys()).map((cat) => (
                  <tr key={`e${cat}`} className="border-b border-border-subtle">
                    <td className="px-4 py-1.5 pl-8 text-muted">{categoryLabel(cat)}</td>
                    {columns.map((c) => (
                      <td key={c.id} className={tdClass}>
                        <Link href={listHref("expenses", c.id, cat)} className="hover:underline">
                          {money(led.expense.get(cat)?.get(c.id) ?? 0, cur)}
                        </Link>
                      </td>
                    ))}
                  </tr>
                ))}

                {/* Eredmény */}
                <tr className="border-y-2 border-border">
                  <td className="px-4 py-2 font-semibold">
                    Eredmény <span className="text-xs font-normal text-muted">(bevétel − költség)</span>
                  </td>
                  {columns.map((c) => {
                    const inc = incomeTotal(c.id);
                    const r = result(c.id);
                    return (
                      <td key={c.id} className={`${tdClass} py-2 font-semibold`}>
                        {signed(r, cur)}
                        {inc > 0 && Math.abs(r) >= 0.5 && <div className="text-[11px] font-normal text-muted">{Math.round((r / inc) * 100)}% a bevételből</div>}
                      </td>
                    );
                  })}
                </tr>

                {/* Nem eredmény jellegű pénzmozgás */}
                {led.other.size > 0 && (
                  <>
                    <tr>
                      <td className="px-4 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-muted" colSpan={columns.length + 1}>
                        Egyéb pénzmozgás (nem bevétel / költség)
                      </td>
                    </tr>
                    {order(led.other.keys()).map((cat) => (
                      <tr key={`o${cat}`} className="border-b border-border-subtle">
                        <td className="px-4 py-1.5 pl-8 text-muted" title="+ = pénz jött be, − = pénz ment ki">
                          {categoryLabel(cat)}
                        </td>
                        {columns.map((c) => (
                          <td key={c.id} className={tdClass}>
                            {signed(led.other.get(cat)?.get(c.id) ?? 0, cur)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </>
                )}

                {/* Maradék */}
                <tr className="border-t-2 border-border bg-accent-soft/40">
                  <td className="px-4 py-2.5 font-semibold">
                    Maradék pénz
                    <div className="text-xs font-normal text-muted">eredmény ± kölcsön, kaució, osztalék — ennyivel nőtt / csökkent a cég pénze</div>
                  </td>
                  {columns.map((c) => (
                    <td key={c.id} className={`${tdClass} py-2.5 text-base font-bold`}>
                      {signed(left(c.id), cur)}
                    </td>
                  ))}
                </tr>

                {(led.szja.get(TOTAL) ?? 0) > 0 && (
                  <tr className="border-t border-border-subtle text-xs">
                    <td className="px-4 py-1.5 text-muted" title="Magánszemély bérbeadóknak fizetett díjnál levont (vagy ráfizetett) SZJA. Amíg nincs befizetve a NAV-nak, ennyivel kevesebb pénz marad valójában.">
                      ebből még a NAV-nak jár: bérbeadóktól levont SZJA
                    </td>
                    {columns.map((c) => (
                      <td key={c.id} className={`${tdClass} text-warning`}>
                        {money(led.szja.get(c.id) ?? 0, cur)}
                      </td>
                    ))}
                  </tr>
                )}

                {showBank && (
                  <tr className="border-t border-border-subtle text-xs">
                    <td className="px-4 py-1.5 text-muted">
                      Bankszámla egyenlege{" "}
                      <Link href="/dashboard/finance/cashflow" className="text-accent hover:underline">
                        (Havi pénzmozgás)
                      </Link>
                    </td>
                    {columns.map((c) => {
                      if (c.id === TOTAL) {
                        const total = shown.reduce((s, co) => s + (lastBalance.get(co.id)?.balance ?? 0), 0);
                        return (
                          <td key={c.id} className={`${tdClass} font-medium`}>
                            {formatMoney(total)}
                          </td>
                        );
                      }
                      const b = lastBalance.get(c.id);
                      return (
                        <td key={c.id} className={tdClass}>
                          {b ? (
                            <>
                              <span className="font-medium">{formatMoney(b.balance)}</span>
                              <div className="text-[11px] text-muted">{formatDate(b.date)}</div>
                            </>
                          ) : (
                            <span className="text-muted-subtle">nincs rögzítve</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          </Card>
        );
      })}

      {yearView && monthly.size > 0 && (
        <Card className="overflow-x-auto p-0">
          <div className="px-4 pt-3 text-sm font-semibold">
            Havi bontás ({shown.length > 1 ? "minden cég együtt" : shown[0].name}, {ledgers.has("EUR") ? "forintra átszámolva, euróval együtt" : "forintban"})
          </div>
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted">
                <th className="px-4 py-2 text-left font-medium">Hónap</th>
                <th className={thClass}>Bevétel</th>
                <th className={thClass}>Költség</th>
                <th className={thClass}>Eredmény</th>
                <th className={thClass}>Egyéb mozgás</th>
                <th className={thClass}>Maradék</th>
                <th className={thClass}>Halmozott maradék</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                let running = 0;
                return Array.from({ length: 12 }, (_, k) => `${y}-${String(k + 1).padStart(2, "0")}`).map((mk, k) => {
                  const v = monthly.get(mk) ?? { income: 0, expense: 0, other: 0 };
                  const r = v.income - v.expense;
                  running += r + v.other;
                  const empty = !v.income && !v.expense && !v.other;
                  return (
                    <tr key={mk} className={`border-b border-border-subtle last:border-0 ${empty ? "opacity-40" : ""}`}>
                      <td className="px-4 py-1.5">
                        <Link href={link({ month: mk })} className="hover:underline">
                          {SHORT_MONTHS[k]}
                        </Link>
                      </td>
                      <td className={`${tdClass} text-success`}>{money(v.income, "HUF")}</td>
                      <td className={`${tdClass} text-danger`}>{money(v.expense, "HUF")}</td>
                      <td className={`${tdClass} font-medium`}>{signed(r, "HUF")}</td>
                      <td className={tdClass}>{signed(v.other, "HUF")}</td>
                      <td className={`${tdClass} font-semibold`}>{signed(r + v.other, "HUF")}</td>
                      <td className={`${tdClass} text-muted`}>{empty ? "" : formatSignedMoney(running, "HUF")}</td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
        </Card>
      )}

      <p className="text-xs text-muted">
        Az összegek bruttók (ÁFA-val), ahogy a pénz ténylegesen mozog; az ÁFA- és adóbefizetés az „Adó” költségsorban jelenik meg, amikor kifizetik. A sztornózott
        tételek kimaradnak, a cégek közötti kölcsön az összesítésben kiegyenlíti egymást. A kategória-összegekre kattintva a tételek listája nyílik meg.
      </p>
    </div>
  );
}
