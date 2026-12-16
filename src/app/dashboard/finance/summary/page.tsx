import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, Building, CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { getSelectedCompanyId, listCompanies } from "@/lib/companies";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { bankMoves, monthlyFlows, type Checkpoint, type FlowInvoice } from "@/lib/finance-flow";
import { loadEurRates } from "@/lib/mnb";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { inputClass } from "@/components/ui/styles";
import { ExpandRow } from "./expand";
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
  payableAmount,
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
// Ennyi tételt mutatunk egy kategórián belül (a többi a listában)
const ITEM_LIMIT = 150;
const formatRate = (r: number) => r.toLocaleString("hu-HU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Kind = "income" | "expense" | "other";
/** Egy tétel az eredményben: eredeti összeg és forintra átszámolva (egyéb mozgásnál előjelesen) */
type Entry = { inv: InvoiceRow; day: string; kind: Kind; amount: number; huf: number; rate: number | null };
type Cells = Map<string, number>;
const addCell = (c: Cells, companyId: string, v: number) => {
  c.set(companyId, (c.get(companyId) ?? 0) + v);
  c.set(TOTAL, (c.get(TOTAL) ?? 0) + v);
};
const cellsOfEntries = (list: Entry[], pick: (e: Entry) => number) => {
  const c: Cells = new Map();
  for (const e of list) addCell(c, e.inv.company_id, pick(e));
  return c;
};
const catOrder = (a: string, b: string) => CATEGORIES.findIndex((c) => c.value === a) - CATEGORIES.findIndex((c) => c.value === b);

/**
 * Eredmény: egy időszak (hónap vagy év) bevételei és költségei kategóriánként, az eredmény, a nem
 * eredmény jellegű pénzmozgások és a maradék pénz — cégenként és összesítve, forintra átszámolva
 * (EUR: tételenként az MNB napi árfolyamán). Minden sor lenyitható a tételekig; alul havi bontás és
 * ellenőrzés (lejárt tartozás, részfizetés, eltérő összeg, duplikáció, kölcsönpár, bankegyeztetés).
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
  const rateNum = Number((sp.rate ?? "").replace(",", "."));
  const manualRate = Number.isFinite(rateNum) && rateNum > 100 && rateNum < 1000 ? rateNum : null;

  const companies = await listCompanies();
  if (!companies.length) return <EmptyState icon={Building} title="Még nincs cég felvéve" description="Előbb vedd fel a cégeket a Cégek fülön." />;
  const companyParam = sp.company ?? (await getSelectedCompanyId()) ?? "all";
  const selected = companies.filter((c) => companyParam === "all" || c.id === companyParam);
  const shown = selected.length ? selected : companies;
  const shownIds = new Set(shown.map((c) => c.id));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const columns = shown.length > 1 ? [...shown.map((c) => ({ id: c.id, name: c.name })), { id: TOTAL, name: "Összesen" }] : [{ id: shown[0].id, name: shown[0].name }];
  const companyParamOut = shown.length > 1 ? "all" : shown[0].id;
  const link = (patch: Record<string, string>) =>
    `/dashboard/finance/summary?${new URLSearchParams({ month, company: companyParamOut, basis, ...(manualRate ? { rate: String(manualRate) } : {}), ...patch })}`;
  const back = encodeURIComponent(link({}));
  const invHref = (id: string) => `/dashboard/finance/invoices/${id}?back=${back}`;

  const supabase = await createClient();
  const [invRes, balRes, extras, mnb] = await Promise.all([
    fetchAll<InvoiceRow>(() =>
      supabase
        .from("finance_invoices")
        .select(INVOICE_SELECT)
        .or(`and(paid_date.gte.${rangeStart},paid_date.lte.${rangeEnd}),and(issue_date.gte.${addMonths(rangeStart, -3)},issue_date.lte.${rangeEnd})`),
    ),
    supabase.from("finance_bank_balances").select("id, company_id, balance_date, balance, note").lte("balance_date", rangeEnd).order("balance_date"),
    loadInvoiceExtras(supabase),
    manualRate ? Promise.resolve(null) : loadEurRates(rangeStart, rangeEnd, today),
  ]);
  if (invRes.error) throw invRes.error;
  const eurRate = (day: string) => manualRate ?? mnb?.on(day) ?? FALLBACK_EUR_RATE;
  const toHuf = (i: InvoiceRow, amount: number, day: string) => (i.currency === "EUR" ? amount * eurRate(day) : amount);
  const inRange = (d: string | null | undefined) => !!d && d >= rangeStart && d <= rangeEnd;

  // A kiválasztott cégek érvényes (nem sztornózott) tételei, amelyek az időszakhoz tartoznak
  const live = invRes.data.filter((i) => shownIds.has(i.company_id) && !extras.cancelled.has(i.id));
  const dayOf = (i: InvoiceRow): string | null => (basis === "paid" ? (inRange(i.paid_date) ? i.paid_date : null) : inRange(listDate(i)) ? listDate(i) : null);
  const kindOf = (i: InvoiceRow): Kind => (!isProfitAndLoss(i) || i.category === "deposit" ? "other" : i.direction === "out" ? "income" : "expense");

  const entries: Entry[] = [];
  for (const i of live) {
    // A kp felvétel / befizetés a bank és a pénztár közti átvezetés: a cég pénzét nem változtatja
    if (i.category === "cash") continue;
    const day = dayOf(i);
    if (!day) continue;
    const kind = kindOf(i);
    const base = settledAmount(i);
    const amount = kind === "other" ? (i.direction === "out" ? base : -base) : base;
    entries.push({ inv: i, day, kind, amount, huf: toHuf(i, amount, day), rate: i.currency === "EUR" ? eurRate(day) : null });
  }
  entries.sort((a, b) => a.day.localeCompare(b.day));
  const byKind = (k: Kind) => entries.filter((e) => e.kind === k);
  const byCat = (list: Entry[]) => {
    const g = new Map<string, Entry[]>();
    for (const e of list) g.set(e.inv.category, [...(g.get(e.inv.category) ?? []), e]);
    return [...g.entries()].sort((a, b) => catOrder(a[0], b[0]));
  };
  const income = byKind("income");
  const expense = byKind("expense");
  const other = byKind("other");
  const total = (list: Entry[]) => cellsOfEntries(list, (e) => e.huf);
  const incomeT = total(income);
  const expenseT = total(expense);
  const otherT = total(other);
  const val = (c: Cells, col: string) => c.get(col) ?? 0;
  const result = (col: string) => val(incomeT, col) - val(expenseT, col);
  const left = (col: string) => result(col) + val(otherT, col);
  const szja = cellsOfEntries(
    expense.filter((e) => e.inv.szja_withheld || e.inv.szja_on_top),
    (e) => toHuf(e.inv, szjaAmount(Number(e.inv.gross_amount), e.inv.currency), e.day),
  );
  const eurEntries = entries.filter((e) => e.inv.currency === "EUR");
  const eurSum = eurEntries.reduce((s, e) => s + Math.abs(e.amount), 0);
  const avgRate = eurSum > 0 ? eurEntries.reduce((s, e) => s + Math.abs(e.huf), 0) / eurSum : null;

  // Eredeti devizában (ellenőrzéshez): devizánként bevétel / költség / egyéb / maradék
  const perCurrency = new Map<Currency, { income: Cells; expense: Cells; other: Cells }>();
  for (const e of entries) {
    const p = perCurrency.get(e.inv.currency) ?? { income: new Map(), expense: new Map(), other: new Map() };
    addCell(p[e.kind], e.inv.company_id, e.amount);
    perCurrency.set(e.inv.currency, p);
  }

  // Bankszámla: a legutolsó rögzített egyenleg az időszak végéig
  const checkpoints = ((balRes.error ? [] : balRes.data) ?? []) as (Checkpoint & { company_id: string })[];
  const lastBalance = new Map<string, { date: string; balance: number }>();
  for (const b of checkpoints) lastBalance.set(b.company_id, { date: b.balance_date, balance: Number(b.balance) });

  // ---- Havi bontás (év nézet): a választott nézet szerint, forintra átszámolva; + a hónap még nyitott tételei
  const monthKeys = Array.from({ length: 12 }, (_, k) => `${y}-${String(k + 1).padStart(2, "0")}`);
  const monthly = new Map(monthKeys.map((mk) => [mk, { income: 0, expense: 0, other: 0, cats: new Map<string, number>(), openIn: 0, openOut: 0 }]));
  for (const e of entries) {
    const mm = monthly.get(e.day.slice(0, 7));
    if (!mm) continue;
    mm[e.kind] += e.huf;
    const key = `${e.kind}:${e.inv.category}`;
    mm.cats.set(key, (mm.cats.get(key) ?? 0) + e.huf);
  }
  for (const i of live) {
    if (i.paid_date || i.category === "cash" || kindOf(i) === "other") continue;
    const d = listDate(i);
    const mm = monthly.get(d.slice(0, 7));
    if (!mm || !d.startsWith(String(y))) continue;
    const open = toHuf(i, payableAmount(i) - (extras.paidSoFar.get(i.id) ?? 0), d);
    if (i.direction === "out") mm.openIn += open;
    else mm.openOut += open;
  }

  // ---- Ellenőrzés: ami eltérhet / félremehetett az időszak tételeiben
  const periodItems = live.filter((i) => inRange(listDate(i)) || inRange(i.paid_date));
  type Check = { key: string; title: string; hint: string; items: InvoiceRow[]; amount?: (i: InvoiceRow) => number; tone: "danger" | "warning" | "muted" };
  const remaining = (i: InvoiceRow) => payableAmount(i) - (extras.paidSoFar.get(i.id) ?? 0);
  // Duplikáció: azonos cég, irány, partner, összeg, dátum (és bértípus, szállás, időszak), azonos (vagy üres)
  // számlaszám és lényegében azonos tartalom. Nem gyanús: bankköltség, kp felvétel (több ATM-felvétel egy
  // napon), tagi kölcsön részletekben, egy számla több sora (más-más tartalom).
  const normText = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9áéíóöőúüű]+/g, " ").trim();
  const sameItem = (a: InvoiceRow, b: InvoiceRow) => {
    const da = normText(a.description);
    const db = normText(b.description);
    return (a.invoice_number ?? "") === (b.invoice_number ?? "") && (da.includes(db) || db.includes(da));
  };
  const dupGroups = new Map<string, InvoiceRow[]>();
  for (const i of periodItems) {
    // „nem duplikátum” a megjegyzésben: ellenőrizve, két külön tétel (pl. két tulajdonosnak / két részletben)
    if (i.is_planned || ["bank", "cash", "loan"].includes(i.category) || Number(i.gross_amount) === 0 || /nem duplik/i.test(i.notes ?? "")) continue;
    const k = [i.company_id, i.direction, i.partner_id ?? i.counterparty_name, i.currency, Number(i.gross_amount), i.issue_date, i.payroll_kind ?? "", i.lodging_id ?? "", i.period_start ?? ""].join("|");
    dupGroups.set(k, [...(dupGroups.get(k) ?? []), i]);
  }
  const duplicates = [...dupGroups.values()].flatMap((g) => g.filter((a) => g.some((b) => b !== a && sameItem(a, b))));
  // Cégek közötti kölcsön: a másik cégnél ugyanazon a napon, ugyanakkora összeggel, ellentétes iránnyal kell lennie
  const allGroupLoans = invRes.data.filter((i) => i.category === "group_loan" && !extras.cancelled.has(i.id));
  const missingMirror = periodItems.filter(
    (i) =>
      i.category === "group_loan" &&
      !allGroupLoans.some((o) => o.id !== i.id && o.company_id !== i.company_id && o.issue_date === i.issue_date && Number(o.gross_amount) === Number(i.gross_amount) && o.direction !== i.direction),
  );
  const checks: Check[] = [
    {
      key: "overdue-in",
      title: "Lejárt, még be nem folyt bevétel",
      hint: "Kiállított számla, aminek a határideje elmúlt, és nincs kifizetve — vagy tényleg nem fizettek, vagy a befizetést nem jelölték.",
      items: periodItems.filter((i) => i.direction === "out" && !i.paid_date && !i.is_planned && i.due_date && i.due_date < today && kindOf(i) !== "other" && remaining(i) !== 0),
      amount: remaining,
      tone: "danger",
    },
    {
      key: "overdue-out",
      title: "Lejárt, még ki nem fizetett kiadás",
      hint: "Kapott számla / esedékes tétel, aminek a határideje elmúlt, és nincs kifizetve.",
      items: periodItems.filter((i) => i.direction === "in" && !i.paid_date && i.due_date && i.due_date < today && i.category !== "cash" && remaining(i) !== 0),
      amount: remaining,
      tone: "danger",
    },
    {
      key: "to-issue",
      title: "Ki nem állított számla (törzsből)",
      hint: "A törzs szerint már ki kellett volna állítani — a bevétel addig csak várható.",
      items: periodItems.filter((i) => i.direction === "out" && i.is_planned && i.issue_date <= today),
      amount: (i) => payableAmount(i),
      tone: "warning",
    },
    {
      key: "partial",
      title: "Részben kifizetett tétel",
      hint: "Részletek érkeztek / mentek, de még nincs teljesen rendezve — a hátralék látszik.",
      items: periodItems.filter((i) => !i.paid_date && (extras.paidSoFar.get(i.id) ?? 0) > 0),
      amount: remaining,
      tone: "warning",
    },
    {
      key: "paid-diff",
      title: "Eltérő kifizetett összeg",
      hint: "A ténylegesen fizetett összeg nem egyezik a számla szerinti fizetendővel (kerekítés, árfolyam, levonás vagy elírás).",
      items: periodItems.filter((i) => i.paid_amount !== null && i.paid_date && Math.abs(Number(i.paid_amount) - payableAmount(i)) >= (i.currency === "EUR" ? 0.01 : 1)),
      amount: (i) => Number(i.paid_amount) - payableAmount(i),
      tone: "warning",
    },
    {
      key: "duplicates",
      title: "Lehetséges duplikáció",
      hint: "Ugyanaz a cég, partner, összeg, dátum, számlaszám és tartalom kétszer szerepel — ha nem két külön tétel, az egyiket töröld (vagy sztornózd). Ha mégis két külön tétel, írd a megjegyzésükbe: „nem duplikátum”, és többé nem jelzi.",
      items: duplicates,
      amount: (i) => Number(i.gross_amount),
      tone: "warning",
    },
    {
      key: "group-loan",
      title: "Cégek közötti kölcsön párja hiányzik",
      hint: "A kölcsönnek mindkét cégnél szerepelnie kell (az egyiknél ki, a másiknál be, ugyanazon a napon).",
      items: missingMirror,
      amount: (i) => Number(i.gross_amount),
      tone: "danger",
    },
    {
      key: "not-booked",
      title: "Kifizetve, de nincs banki könyvelés jelölve",
      hint: "Átutalás / kártya, kifizetve, de a bankkivonattal még nincs egyeztetve (banki könyvelés dátuma üres).",
      items: periodItems.filter((i) => i.paid_date && !i.bank_booked_date && i.payment_method !== "cash" && !i.is_planned),
      amount: (i) => settledAmount(i),
      tone: "muted",
    },
    {
      key: "uncategorized",
      title: "„Egyéb” kategóriás tétel",
      hint: "Kategória nélkül nem látszik pontosan, mire ment / miből jött a pénz — érdemes besorolni.",
      items: periodItems.filter((i) => i.category === "other"),
      amount: (i) => settledAmount(i),
      tone: "muted",
    },
  ];

  // Bankegyeztetés: a rögzített egyenleg és a tételekből számolt egyenleg eltérése (cégenként, forint)
  const cpCompanies = [...new Set(checkpoints.filter((c) => shownIds.has(c.company_id)).map((c) => c.company_id))];
  const bankChecks: { company: string; date: string; recorded: number; computed: number; diff: number }[] = [];
  if (cpCompanies.length) {
    const flowRes = await fetchAll<FlowInvoice & { company_id: string }>(() =>
      supabase
        .from("finance_invoices")
        .select("id, company_id, direction, category, payment_method, paid_date, bank_booked_date, gross_amount, paid_amount, szja_withheld, currency, counterparty_name")
        .in("company_id", cpCompanies)
        .not("paid_date", "is", null)
        .lte("paid_date", rangeEnd),
    );
    if (!flowRes.error)
      for (const cid of cpCompanies) {
        const moves = bankMoves(flowRes.data.filter((r) => r.company_id === cid), extras.cancelled);
        const cps = checkpoints.filter((c) => c.company_id === cid);
        const months = yearView ? monthKeys.filter((mk) => mk <= today.slice(0, 7)) : [month];
        for (const f of monthlyFlows(moves, cps, months))
          for (const c of f.checks) bankChecks.push({ company: cid, date: c.checkpoint.balance_date, recorded: Number(c.checkpoint.balance), computed: c.computed, diff: c.diff });
      }
  }

  const prev = yearView ? String(y - 1) : addMonths(`${month}-01`, -1).slice(0, 7);
  const next = yearView ? String(y + 1) : addMonths(`${month}-01`, 1).slice(0, 7);
  const periodLabel = yearView ? `${y}. egész év` : `${y}. ${MONTH_NAMES[m - 1]}`;
  const listHref = (kind: "income" | "expenses", cat?: string) =>
    `/dashboard/finance/${kind}?${new URLSearchParams({ month, company: companyParamOut, ...(cat ? { cat } : {}), ...(basis === "paid" ? { [kind === "income" ? "got" : "paid"]: "yes" } : {}) })}`;

  const money = (n: number, cur: Currency = "HUF") => (Math.abs(n) < 0.5 ? <span className="text-muted-subtle">—</span> : formatMoney(n, cur));
  const signed = (n: number, cur: Currency = "HUF") =>
    Math.abs(n) < 0.5 ? <span className="text-muted-subtle">—</span> : <span className={n < 0 ? "text-danger" : "text-success"}>{formatSignedMoney(n, cur)}</span>;
  const thClass = "px-3 py-2 text-right font-medium whitespace-nowrap";
  const tdClass = "px-3 py-1.5 text-right tabular-nums whitespace-nowrap";
  const cellRow = (c: Cells, fmt: (n: number) => ReactNode, extra = "") =>
    columns.map((col) => (
      <td key={col.id} className={`${tdClass} ${extra}`}>
        {fmt(val(c, col.id))}
      </td>
    ));

  // Egy tétel sora: a cég oszlopában (és az összesenben) az összeg; EUR-nál az eredeti összeg és az árfolyam
  const itemRows = (list: Entry[], level: number, kindForList: "income" | "expenses" | null, cat: string) => {
    const shownList = list.slice(0, ITEM_LIMIT);
    return (
      <>
        {shownList.map((e) => (
          <ExpandRow
            key={e.inv.id}
            level={level}
            className="border-b border-border-subtle/50 text-xs text-muted"
            label={
              <Link href={invHref(e.inv.id)} className="hover:text-foreground hover:underline">
                <span className="tabular-nums">{formatDate(e.day)}</span> · <span className="text-foreground">{e.inv.counterparty_name}</span>
                {e.inv.invoice_number && <span className="tabular-nums"> · {e.inv.invoice_number}</span>}
                <span> · {e.inv.description}</span>
                {e.rate && (
                  <span className="tabular-nums">
                    {" "}
                    ({formatMoney(e.amount, "EUR")} × {formatRate(e.rate)})
                  </span>
                )}
                {basis === "all" && !e.inv.paid_date && <span className={e.inv.is_planned ? "text-warning" : "text-danger"}> · {e.inv.is_planned ? "várható" : "nincs kifizetve"}</span>}
              </Link>
            }
            cells={columns.map((col) => (
              <td key={col.id} className={`${tdClass} text-xs`}>
                {col.id === TOTAL || col.id === e.inv.company_id ? (e.kind === "other" ? signed(e.huf) : money(e.huf)) : ""}
              </td>
            ))}
          />
        ))}
        {list.length > ITEM_LIMIT && (
          <tr className="text-xs">
            <td colSpan={columns.length + 1} className="py-1.5 text-muted" style={{ paddingLeft: 12 + level * 18 + 18 }}>
              … és még {list.length - ITEM_LIMIT} tétel
              {kindForList && (
                <>
                  {" — "}
                  <Link href={listHref(kindForList, cat)} className="text-accent hover:underline">
                    teljes lista
                  </Link>
                </>
              )}
            </td>
          </tr>
        )}
      </>
    );
  };
  const categoryRows = (list: Entry[], kindForList: "income" | "expenses" | null, signedFmt = false) =>
    byCat(list).map(([cat, items]) => (
      <ExpandRow
        key={cat}
        level={1}
        className="border-b border-border-subtle"
        labelClassName="text-muted"
        label={
          <>
            {categoryLabel(cat)} <span className="text-[11px] text-muted-subtle">({items.length} tétel)</span>
          </>
        }
        cells={cellRow(total(items), (n) => (signedFmt ? signed(n) : money(n)))}
      >
        {itemRows(items, 2, kindForList, cat)}
      </ExpandRow>
    ));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Eredmény"
        description="Mi jött be, mi ment ki, mi maradt — cégenként és összesítve, forintra átszámolva (euró: tételenként az MNB napi árfolyamán). Minden sor lenyitható a tételekig; alul havi bontás és ellenőrzés: ha valahol eltérés van, ott látszik, melyik tételnél."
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

      {/* Fő kimutatás: lenyitható kategóriák és tételek */}
      <Card className="overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
          <div className="text-sm font-semibold">
            {periodLabel} — forintban{eurEntries.length > 0 ? ", az euró tételek átszámolva" : ""}
          </div>
          <form action="/dashboard/finance/summary" className="flex items-center gap-1.5 text-xs text-muted">
            <input type="hidden" name="month" value={month} />
            <input type="hidden" name="company" value={companyParamOut} />
            <input type="hidden" name="basis" value={basis} />
            <label htmlFor="eur-rate">1 € =</label>
            <input
              id="eur-rate"
              name="rate"
              defaultValue={manualRate ? String(manualRate) : ""}
              placeholder={mnb ? formatRate(mnb.latest.rate) : "pl. 370"}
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
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted">
              <th className="px-4 py-2 text-left font-medium">Kattints egy sorra a részletekért</th>
              {columns.map((c) => (
                <th key={c.id} className={`${thClass} ${c.id === TOTAL ? "text-foreground" : ""}`}>
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <ExpandRow
              className="bg-success-soft/40"
              labelClassName="font-semibold text-success"
              label={<>Bevételek <span className="text-[11px] font-normal text-muted">({income.length} tétel)</span></>}
              cells={cellRow(incomeT, (n) => money(n), "font-semibold text-success")}
              defaultOpen
            >
              {income.length ? categoryRows(income, "income") : undefined}
            </ExpandRow>
            <ExpandRow
              className="bg-danger-soft/40"
              labelClassName="font-semibold text-danger"
              label={<>Költségek <span className="text-[11px] font-normal text-muted">({expense.length} tétel)</span></>}
              cells={cellRow(expenseT, (n) => money(n), "font-semibold text-danger")}
              defaultOpen
            >
              {expense.length ? categoryRows(expense, "expenses") : undefined}
            </ExpandRow>
            <tr className="border-y-2 border-border">
              <td className="px-4 py-2 font-semibold">
                Eredmény <span className="text-xs font-normal text-muted">(bevétel − költség)</span>
              </td>
              {columns.map((c) => {
                const inc = val(incomeT, c.id);
                const r = result(c.id);
                return (
                  <td key={c.id} className={`${tdClass} py-2 font-semibold`}>
                    {signed(r)}
                    {inc > 0 && Math.abs(r) >= 0.5 && <div className="text-[11px] font-normal text-muted">{Math.round((r / inc) * 100)}% a bevételből</div>}
                  </td>
                );
              })}
            </tr>
            <ExpandRow
              labelClassName="font-medium"
              label={
                <>
                  Egyéb pénzmozgás <span className="text-[11px] font-normal text-muted">(kölcsön, kaució, osztalék — {other.length} tétel; + be, − ki)</span>
                </>
              }
              cells={cellRow(otherT, (n) => signed(n))}
            >
              {other.length ? categoryRows(other, null, true) : undefined}
            </ExpandRow>
            <tr className="border-t-2 border-border bg-accent-soft/40">
              <td className="px-4 py-2.5 font-semibold">
                Maradék pénz
                <div className="text-xs font-normal text-muted">eredmény ± egyéb mozgás — ennyivel nőtt / csökkent a cég pénze</div>
              </td>
              {columns.map((c) => (
                <td key={c.id} className={`${tdClass} py-2.5 text-base font-bold`}>
                  {signed(left(c.id))}
                </td>
              ))}
            </tr>
            {val(szja, TOTAL) > 0 && (
              <tr className="border-t border-border-subtle text-xs">
                <td className="px-4 py-1.5 text-muted" title="Magánszemély bérbeadóknak fizetett díjnál levont (vagy ráfizetett) SZJA. Amíg nincs befizetve a NAV-nak, ennyivel kevesebb pénz marad valójában.">
                  ebből még a NAV-nak jár: bérbeadóktól levont SZJA
                </td>
                {cellRow(szja, (n) => money(n), "text-warning")}
              </tr>
            )}
            {shown.some((c) => lastBalance.has(c.id)) && (
              <tr className="border-t border-border-subtle text-xs">
                <td className="px-4 py-1.5 text-muted">
                  Bankszámla egyenlege{" "}
                  <Link href="/dashboard/finance/cashflow" className="text-accent hover:underline">
                    (Havi pénzmozgás)
                  </Link>
                </td>
                {columns.map((c) => {
                  if (c.id === TOTAL)
                    return (
                      <td key={c.id} className={`${tdClass} font-medium`}>
                        {formatMoney(shown.reduce((s, co) => s + (lastBalance.get(co.id)?.balance ?? 0), 0))}
                      </td>
                    );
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
        <p className="px-4 py-3 text-[11px] text-muted">
          {eurEntries.length === 0
            ? "Ebben az időszakban nincs euró tétel."
            : manualRate
              ? `Az euró tételek kézi árfolyamon (${formatRate(manualRate)} Ft/€) számolva.`
              : mnb
                ? `Az euró tételek tételenként az MNB hivatalos napi árfolyamán számolva (${basis === "paid" ? "a kifizetés napján" : "a tétel napján; jövőbeli tételnél a legutolsó árfolyamon"}) — átlagosan ${avgRate ? formatRate(avgRate) : "–"} Ft/€; legutolsó MNB árfolyam: ${formatRate(mnb.latest.rate)} Ft/€ (${formatDate(mnb.latest.date)}).`
                : `Az MNB árfolyam most nem érhető el — becsült ${formatRate(FALLBACK_EUR_RATE)} Ft/€ árfolyamon számolva; adj meg kézi árfolyamot.`}{" "}
          A kp felvétel / befizetés (bank ↔ pénztár) nem változtatja a cég pénzét, ezért nem szerepel; a sztornózott tételek kimaradnak; a cégek közötti kölcsön az összesenben kiegyenlíti egymást.
        </p>
      </Card>

      {/* Eredeti devizában — az átszámolás ellenőrzéséhez */}
      {perCurrency.size > 1 && (
        <details className="rounded-lg border border-border bg-surface">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium">Eredeti devizában (átszámolás nélkül)</summary>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted">
                  <th className="px-4 py-2 text-left font-medium">Deviza</th>
                  {columns.map((c) => (
                    <th key={c.id} className={thClass}>
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...perCurrency.entries()].flatMap(([cur, p]) =>
                  (
                    [
                      ["Bevétel", p.income, false],
                      ["Költség", p.expense, false],
                      ["Egyéb mozgás", p.other, true],
                    ] as const
                  ).map(([label, cells, isSigned]) => (
                    <tr key={`${cur}${label}`} className="border-b border-border-subtle last:border-0">
                      <td className="px-4 py-1.5 text-muted">
                        {cur === "HUF" ? "Forint" : "Euró"} · {label}
                      </td>
                      {cellRow(cells, (n) => (isSigned ? signed(n, cur) : money(n, cur)))}
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {/* Havi bontás */}
      {yearView && (
        <Card className="overflow-x-auto p-0">
          <div className="px-4 pt-3 text-sm font-semibold">
            Havi bontás ({shown.length > 1 ? "minden cég együtt" : shown[0].name}, forintban) — kattints egy hónapra a kategóriákért
          </div>
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted">
                <th className="px-4 py-2 text-left font-medium">Hónap</th>
                <th className={thClass}>Bevétel</th>
                <th className={thClass}>Költség</th>
                <th className={thClass}>Eredmény</th>
                <th className={thClass}>Egyéb mozgás</th>
                <th className={thClass}>Maradék</th>
                <th className={thClass}>Halmozott</th>
                <th className={thClass} title="A hónap tételeiből még ki nem fizetett / be nem folyt összeg (a hónapra eső számlák szerint)">
                  Még nyitott (be / ki)
                </th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                let running = 0;
                return monthKeys.map((mk, k) => {
                  const v = monthly.get(mk)!;
                  const r = v.income - v.expense;
                  running += r + v.other;
                  const empty = !v.income && !v.expense && !v.other && !v.openIn && !v.openOut;
                  const catRows = [...v.cats.entries()]
                    .map(([key, amount]) => ({ kind: key.split(":")[0] as Kind, cat: key.split(":")[1], amount }))
                    .sort((a, b) => ["income", "expense", "other"].indexOf(a.kind) - ["income", "expense", "other"].indexOf(b.kind) || catOrder(a.cat, b.cat));
                  return (
                    <ExpandRow
                      key={mk}
                      className={`border-b border-border-subtle ${empty ? "opacity-40" : ""}`}
                      label={<span className="font-medium">{SHORT_MONTHS[k]}</span>}
                      cells={
                        <>
                          <td className={`${tdClass} text-success`}>{money(v.income)}</td>
                          <td className={`${tdClass} text-danger`}>{money(v.expense)}</td>
                          <td className={`${tdClass} font-medium`}>{signed(r)}</td>
                          <td className={tdClass}>{signed(v.other)}</td>
                          <td className={`${tdClass} font-semibold`}>{signed(r + v.other)}</td>
                          <td className={`${tdClass} text-muted`}>{empty ? "" : formatSignedMoney(running)}</td>
                          <td className={`${tdClass} text-xs`}>
                            {v.openIn >= 0.5 && <span className="text-warning">{formatMoney(v.openIn)}</span>}
                            {v.openIn >= 0.5 && v.openOut >= 0.5 && " / "}
                            {v.openOut >= 0.5 && <span className="text-danger">{formatMoney(v.openOut)}</span>}
                          </td>
                        </>
                      }
                    >
                      {catRows.length ? (
                        <>
                          {catRows.map((c) => (
                            <tr key={`${c.kind}${c.cat}`} className="border-b border-border-subtle/50 text-xs text-muted">
                              <td className="py-1" style={{ paddingLeft: 48 }}>
                                {c.kind === "income" ? "Bevétel" : c.kind === "expense" ? "Költség" : "Egyéb"} · {categoryLabel(c.cat)}
                              </td>
                              <td className={`${tdClass} py-1`}>{c.kind === "income" ? money(c.amount) : ""}</td>
                              <td className={`${tdClass} py-1`}>{c.kind === "expense" ? money(c.amount) : ""}</td>
                              <td />
                              <td className={`${tdClass} py-1`}>{c.kind === "other" ? signed(c.amount) : ""}</td>
                              <td colSpan={3} />
                            </tr>
                          ))}
                          <tr className="border-b border-border-subtle/50 text-xs">
                            <td colSpan={8} className="py-1.5" style={{ paddingLeft: 48 }}>
                              <Link href={link({ month: mk })} className="text-accent hover:underline">
                                {MONTH_NAMES[k]} részletesen, tételenként →
                              </Link>
                            </td>
                          </tr>
                        </>
                      ) : undefined}
                    </ExpandRow>
                  );
                });
              })()}
            </tbody>
          </table>
        </Card>
      )}

      {/* Ellenőrzés: ahol eltérés lehet */}
      <Card className="flex flex-col gap-2 p-4">
        <div className="text-sm font-semibold">Ellenőrzés — hol mehetett félre valami ({periodLabel})</div>
        <p className="text-xs text-muted">
          Minden pontnál lenyitható, melyik tételről van szó; a tételre kattintva az adatlapján javítható. A zöld pipa azt jelenti, hogy ott nincs eltérés.
        </p>

        {/* Bankegyeztetés */}
        <details className="rounded-md border border-border-subtle" open={bankChecks.some((b) => Math.abs(b.diff) >= 1)}>
          <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
            {cpCompanies.length === 0 ? (
              <span className="text-muted">ℹ</span>
            ) : bankChecks.some((b) => Math.abs(b.diff) >= 1) ? (
              <AlertTriangle className="h-4 w-4 text-danger" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-success" />
            )}
            <span className="font-medium">Bankegyeztetés</span>
            <span className="text-xs text-muted">
              {cpCompanies.length === 0
                ? "nincs rögzített bankegyenleg — a Havi pénzmozgás fülön add meg a hónap végi egyenleget, és itt látszik, ha a tételekből számolt egyenleg eltér"
                : `${bankChecks.length} rögzített egyenleg az időszakban, ebből ${bankChecks.filter((b) => Math.abs(b.diff) >= 1).length} tér el`}
            </span>
          </summary>
          {bankChecks.length > 0 && (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-border-subtle text-muted">
                  <th className="px-3 py-1.5 text-left font-medium">Cég</th>
                  <th className="px-3 py-1.5 text-left font-medium">Nap</th>
                  <th className="px-3 py-1.5 text-right font-medium">Bank szerint</th>
                  <th className="px-3 py-1.5 text-right font-medium">Tételekből számolva</th>
                  <th className="px-3 py-1.5 text-right font-medium">Eltérés</th>
                </tr>
              </thead>
              <tbody>
                {bankChecks.map((b) => (
                  <tr key={`${b.company}${b.date}`} className="border-b border-border-subtle/50 last:border-0">
                    <td className="px-3 py-1.5">{companyName.get(b.company)}</td>
                    <td className="px-3 py-1.5 tabular-nums">{formatDate(b.date)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(b.recorded)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(b.computed)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {Math.abs(b.diff) < 1 ? (
                        <span className="text-success">✓ egyezik</span>
                      ) : (
                        <Link href={`/dashboard/finance/cashflow?company=${b.company}&year=${b.date.slice(0, 4)}`} className="text-danger hover:underline">
                          {formatSignedMoney(b.diff)} →
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </details>

        {checks.map((c) => {
          const sumBy = new Map<Currency, number>();
          for (const i of c.items) sumBy.set(i.currency, (sumBy.get(i.currency) ?? 0) + (c.amount ? c.amount(i) : 0));
          const icon =
            c.items.length === 0 ? (
              <CheckCircle2 className="h-4 w-4 text-success" />
            ) : (
              <AlertTriangle className={`h-4 w-4 ${c.tone === "danger" ? "text-danger" : c.tone === "warning" ? "text-warning" : "text-muted"}`} />
            );
          return (
            <details key={c.key} className="rounded-md border border-border-subtle">
              <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
                {icon}
                <span className="font-medium">{c.title}</span>
                <span className="text-xs text-muted">
                  {c.items.length === 0
                    ? "nincs ilyen tétel"
                    : `${c.items.length} tétel · ${[...sumBy.entries()].map(([cur, s]) => formatMoney(s, cur)).join(" + ")}`}
                </span>
              </summary>
              <p className="px-3 pb-2 text-xs text-muted">{c.hint}</p>
              {c.items.length > 0 && (
                <table className="w-full text-xs">
                  <tbody>
                    {[...c.items]
                      .sort((a, b) => (a.due_date ?? a.issue_date).localeCompare(b.due_date ?? b.issue_date))
                      .slice(0, 300)
                      .map((i) => (
                        <tr key={`${c.key}${i.id}`} className="border-t border-border-subtle/50">
                          <td className="px-3 py-1.5 tabular-nums text-muted">{formatDate(listDate(i))}</td>
                          <td className="px-3 py-1.5">{companyName.get(i.company_id)}</td>
                          <td className="px-3 py-1.5">
                            <Link href={invHref(i.id)} className="hover:underline">
                              <span className="font-medium">{i.counterparty_name}</span>
                              {i.invoice_number && <span className="tabular-nums text-muted"> · {i.invoice_number}</span>}
                              <span className="text-muted"> · {i.description}</span>
                            </Link>
                          </td>
                          <td className="px-3 py-1.5 text-muted">{categoryLabel(i.category)}</td>
                          <td className="px-3 py-1.5 tabular-nums text-muted">{i.due_date ? `határidő ${formatDate(i.due_date)}` : ""}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{c.amount ? (c.key === "paid-diff" ? formatSignedMoney(c.amount(i), i.currency) : formatMoney(c.amount(i), i.currency)) : ""}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </details>
          );
        })}
      </Card>
    </div>
  );
}
