// Pénzügyek modul: közös típusok, feliratok és tiszta (szerver-import nélküli)
// számítások — a kliens-űrlapok élő előnézete és a szerver ugyanezt használja.
// Dátumok mindenhol "YYYY-MM-DD" szövegként (date oszlopok), időzóna-mentesen.

export type Direction = "out" | "in";
export type DocType = "invoice" | "proforma" | "none";
export type PaymentMethod = "transfer" | "card" | "cash";
export type Currency = "HUF" | "EUR";
export type Frequency = "monthly" | "bimonthly" | "quarterly" | "yearly" | "once";
export type InvoiceStatus = "planned" | "open" | "partial" | "overdue" | "paid" | "done" | "cancelled" | "irrelevant";

export const DIRECTION_LABELS: Record<Direction, string> = {
  out: "Kimenő (bevétel)",
  in: "Bejövő (kiadás)",
};

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  invoice: "Számla",
  proforma: "Díjbekérő",
  none: "Bizonylat nélkül",
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  transfer: "Átutalás",
  card: "Bankkártya",
  cash: "Készpénz",
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  monthly: "Havonta",
  bimonthly: "Kéthavonta",
  quarterly: "Negyedévente",
  yearly: "Évente",
  once: "Egyszer (megadott napon)",
};

export const CATEGORIES: { value: string; label: string }[] = [
  { value: "rent", label: "Bérleti díj" },
  { value: "utility", label: "Rezsi / továbbszámlázott rezsi" },
  { value: "deposit", label: "Kaució" },
  { value: "service", label: "Szolgáltatás, díj" },
  { value: "machine", label: "Gépbérlés" },
  { value: "supplies", label: "Beszerzés, eszköz, anyag" },
  { value: "salary", label: "Bér és járulék" },
  { value: "tax", label: "Adó (NAV, SZJA, TB, szocho)" },
  { value: "bank", label: "Bankköltség" },
  { value: "cash", label: "Készpénz felvétel / befizetés" },
  { value: "loan", label: "Tagi kölcsön" },
  { value: "group_loan", label: "Cégek közötti kölcsön" },
  { value: "dividend", label: "Osztalék / osztalékelőleg" },
  { value: "commission", label: "Jutalék" },
  { value: "other", label: "Egyéb" },
];

// A Kiadások fül minden kiadást mutat (bérleti díjat, rezsit, kauciót, bért és adót is) —
// egy helyen, partnerre / szállásra szűrhetően.
export const EXPENSE_CATEGORY_VALUES = ["rent", "utility", "deposit", "salary", "tax", "supplies", "service", "machine", "bank", "cash", "loan", "group_loan", "dividend", "commission", "other"] as const;

// Bevételek (a Bevételek fül gyors rögzítése) — számlával vagy anélkül befolyó pénz
export const INCOME_CATEGORY_VALUES = ["rent", "utility", "deposit", "commission", "service", "machine", "loan", "group_loan", "other"] as const;

/**
 * A Bevételek / Kiadások gyors rögzítésében választható kategóriák: ami saját fülön rögzíthető,
 * itt nem szerepel (Gépbérlés → Gépbérlés fül, kp felvétel / befizetés → Pénztár, tagi kölcsön →
 * Tagi kölcsön, bér és adó → Bér és adók). A listák és összesítők továbbra is mindet mutatják.
 */
export const EXPENSE_ENTRY_CATEGORY_VALUES = ["supplies", "service", "rent", "utility", "deposit", "bank", "commission", "other"] as const;
/** Szálláshoz köthető kategóriák: a gyorsrögzítőben ilyenkor a szállás és az időszak is megadható. */
export const LODGING_CATEGORY_VALUES = ["rent", "utility", "deposit"] as const;
export const INCOME_ENTRY_CATEGORY_VALUES = ["rent", "utility", "deposit", "commission", "service", "other"] as const;

/**
 * Nem bevétel / költség, csak pénzmozgás: a kp felvétel / befizetés belső átvezetés (bank ↔ pénztár,
 * a belőle fizetett blokkok már költségek), a tagi kölcsön pedig követelés a taggal szemben, az
 * osztalék (előleg) pedig a nyereség felosztása, nem költség.
 * Az összesítők (Áttekintés, Kiadások) ezeket nem számolják bele a bevételbe / kiadásba.
 */
export const NON_PL_CATEGORIES = ["cash", "loan", "group_loan", "dividend"] as const;
export function isProfitAndLoss(inv: { category: string }): boolean {
  return !(NON_PL_CATEGORIES as readonly string[]).includes(inv.category);
}

export function categoryLabel(value: string): string {
  return CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

export const VAT_OPTIONS: { value: string; label: string }[] = [
  { value: "27", label: "27%" },
  { value: "18", label: "18%" },
  { value: "5", label: "5%" },
  { value: "0", label: "0% / mentes (AAM, TAM)" },
  { value: "", label: "Nincs ÁFA" },
];

// A bemutató (minta) tételek jelölője — ez alapján törölhetők egy kattintással
export const SAMPLE_MARKER = "Mintaadat — a Pénzügyek áttekintésén egy kattintással törölhető";

// Magánszemély bérbeadótól bérelt lakásnál a kifizető vonja le az SZJA-t:
// a bérleti díj 90%-a (10% költséghányad) után 15%.
export const SZJA_BASE_RATIO = 0.9;
export const SZJA_RATE = 0.15;

export type InvoiceRow = {
  id: string;
  company_id: string;
  schedule_id: string | null;
  partner_id: string | null;
  lodging_id: string | null;
  // Opcionális személy (cégtulajdonos, tag, munkatárs) — kategóriától független szűréshez
  person_id: string | null;
  /** Bér- és adótételeknél (0047): wage, efo, szja … */
  payroll_kind?: string | null;
  direction: Direction;
  doc_type: DocType;
  category: string;
  is_planned: boolean;
  invoice_number: string | null;
  counterparty_name: string;
  counterparty_tax_number: string | null;
  contact_id: string | null;
  property_id: string | null;
  location: string | null;
  description: string;
  period_start: string | null;
  period_end: string | null;
  issue_date: string;
  fulfillment_date: string | null;
  due_date: string | null;
  paid_date: string | null;
  bank_booked_date: string | null;
  payment_method: PaymentMethod;
  currency: Currency;
  net_amount: number;
  vat_rate: number | null;
  vat_amount: number;
  gross_amount: number;
  szja_withheld: boolean;
  /** SZJA a díjon felül (a bérbeadó a teljes díjat kapja, a cég külön fizeti a NAV-nak). */
  szja_on_top: boolean;
  paid_amount: number | null;
  notes: string | null;
};

export const INVOICE_SELECT =
  "id, company_id, schedule_id, partner_id, lodging_id, direction, doc_type, category, is_planned, invoice_number, counterparty_name, counterparty_tax_number, contact_id, property_id, location, description, period_start, period_end, issue_date, fulfillment_date, due_date, paid_date, bank_booked_date, payment_method, currency, net_amount, vat_rate, vat_amount, gross_amount, szja_withheld, szja_on_top, paid_amount, notes, person_id, payroll_kind";

export type ScheduleRow = {
  id: string;
  company_id: string;
  partner_id: string | null;
  lodging_id: string | null;
  direction: Direction;
  doc_type: DocType;
  category: string;
  counterparty_name: string;
  counterparty_tax_number: string | null;
  contact_id: string | null;
  property_id: string | null;
  location: string | null;
  description: string;
  currency: Currency;
  net_amount: number;
  vat_rate: number | null;
  szja_withheld: boolean;
  szja_on_top: boolean;
  payment_method: PaymentMethod;
  frequency: Frequency;
  start_date: string;
  end_date: string | null;
  issue_day: number;
  payment_days: number;
  prorate: boolean;
  lead_days: number;
  active: boolean;
  next_period_start: string;
  notes: string | null;
  /** A 0056-os migráció után: a törzsből készülő tételek személye */
  person_id?: string | null;
  /** A 0057-es migráció után: az időszak kezdőnapja (1–28, alapból 1) */
  period_day?: number | null;
};

export const SCHEDULE_SELECT =
  "id, company_id, partner_id, lodging_id, direction, doc_type, category, counterparty_name, counterparty_tax_number, contact_id, property_id, location, description, currency, net_amount, vat_rate, szja_withheld, szja_on_top, payment_method, frequency, start_date, end_date, issue_day, payment_days, prorate, lead_days, active, next_period_start, notes";

export type CompanyRow = {
  id: string;
  name: string;
  tax_number: string | null;
  address: string | null;
  bank_account: string | null;
  color: string | null;
};

/** A cég-adatlap teljes adatai (0046). */
export type CompanyDetail = CompanyRow & {
  registration_number: string | null;
  eu_vat_number: string | null;
  founded_date: string | null;
  main_activity: string | null;
  office_address: string | null;
  mailing_address: string | null;
  bank_name: string | null;
  iban: string | null;
  swift: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  accountant: string | null;
  notes: string | null;
};

export const COMPANY_BASIC_SELECT = "id, name, tax_number, address, bank_account, color";
export const COMPANY_DETAIL_SELECT = `${COMPANY_BASIC_SELECT}, registration_number, eu_vat_number, founded_date, main_activity, office_address, mailing_address, bank_name, iban, swift, email, phone, website, accountant, notes`;

export type CompanyPersonRole = "director" | "owner" | "employee" | "accountant" | "other";
export const COMPANY_PERSON_ROLE_LABELS: Record<CompanyPersonRole, string> = {
  director: "Ügyvezető",
  owner: "Tulajdonos / tag",
  employee: "Munkatárs",
  accountant: "Könyvelő",
  other: "Egyéb",
};
export const COMPANY_PERSON_ROLES = Object.keys(COMPANY_PERSON_ROLE_LABELS) as CompanyPersonRole[];

export type CompanyPersonRow = {
  id: string;
  company_id: string;
  profile_id: string | null;
  name: string;
  role: CompanyPersonRole;
  position: string | null;
  email: string | null;
  phone: string | null;
  birth_name: string | null;
  birth_place: string | null;
  birth_date: string | null;
  mother_name: string | null;
  address: string | null;
  tax_id: string | null;
  ownership_percent: number | null;
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
};

export const COMPANY_PERSON_SELECT =
  "id, company_id, profile_id, name, role, position, email, phone, birth_name, birth_place, birth_date, mother_name, address, tax_id, ownership_percent, start_date, end_date, notes";

// ---------- pénz ----------

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Forint egészre, euró 2 tizedesre kerekítve. */
export function roundMoney(n: number, currency: Currency): number {
  return currency === "HUF" ? Math.round(n) : round2(n);
}

/** "1 234 567,5" / "1234567.5" / "1 234 567 Ft" → szám; üres/hibás → null. */
export function parseAmount(raw: unknown): number | null {
  const s = String(raw ?? "")
    .replace(/\s|Ft|€|EUR|HUF/gi, "")
    .replace(",", ".")
    .trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function formatMoney(n: number | null | undefined, currency: Currency = "HUF"): string {
  if (n === null || n === undefined) return "—";
  return currency === "HUF"
    ? `${Math.round(n).toLocaleString("hu-HU")} Ft`
    : `${n.toLocaleString("hu-HU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

/**
 * Melyik hónapban látszik a tétel a Bevételek / Kiadások havi listáján: előre kiállított számlánál
 * (az időszak a kiállítás után kezdődik, pl. szept. 25-én az októberi bérleti díj) az időszak
 * kezdete, egyébként a kiállítás napja — a visszamenőleg kiszámlázott rezsi így nem ugrik régi hónapba.
 */
export function listDate(inv: { issue_date: string; period_start: string | null }): string {
  return inv.period_start && inv.period_start > inv.issue_date ? inv.period_start : inv.issue_date;
}

/** Előjeles összeg: „+1 000 Ft” / „−1 000 Ft” (negatív értéknél nem lesz „+-”). */
export function formatSignedMoney(n: number, currency: Currency = "HUF"): string {
  return `${n < 0 ? "−" : "+"}${formatMoney(Math.abs(n), currency)}`;
}

/** Bruttó és ÁFA a nettóból (a kulcs null = nincs ÁFA). */
export function computeGross(net: number, vatRate: number | null, currency: Currency) {
  const vat = vatRate ? roundMoney((net * vatRate) / 100, currency) : 0;
  return { vat, gross: roundMoney(net + vat, currency) };
}

/**
 * Vegyes ÁFA-kulcsú számla egy sora (0059, `finance_invoices.vat_lines`): pl. a díj egy része 27%-os,
 * egy része ÁFA-mentes. Csak 2+ sornál tárolódik; a tétel nettó / ÁFA / bruttó összege a sorok összege.
 */
export type VatLine = { net: number; rate: number | null; vat: number; gross: number };

/** Az adatbázisból jövő `vat_lines` ellenőrzése — hibás / 2-nél kevesebb sor esetén null. */
export function parseVatLines(raw: unknown): VatLine[] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const lines: VatLine[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const o = r as Record<string, unknown>;
    const net = Number(o.net);
    const vat = Number(o.vat);
    const gross = Number(o.gross);
    const rate = o.rate === null || o.rate === undefined ? null : Number(o.rate);
    if (![net, vat, gross].every(Number.isFinite) || (rate !== null && !Number.isFinite(rate))) return null;
    lines.push({ net, rate, vat, gross });
  }
  return lines;
}

/** ÁFA-kulcs szövegesen: 27% · 0% / mentes · Nincs ÁFA. */
export function vatRateText(rate: number | null): string {
  if (rate === null) return "Nincs ÁFA";
  return Number(rate) === 0 ? "0% / mentes" : `${Number(rate)}%`;
}

/** Vegyes kulcsnál a sorok kulcsai: „27% + 0% / mentes”. */
export function vatLinesText(lines: VatLine[]): string {
  return [...new Set(lines.map((l) => vatRateText(l.rate)))].join(" + ");
}

export function szjaAmount(gross: number, currency: Currency = "HUF"): number {
  return roundMoney(gross * SZJA_BASE_RATIO * SZJA_RATE, currency);
}

/** Ténylegesen fizetendő összeg: SZJA-levonásnál a bruttó mínusz a levont adó. */
export type SzjaMode = "none" | "withheld" | "on_top";
export const SZJA_MODE_LABELS: Record<SzjaMode, string> = {
  none: "Nincs SZJA",
  withheld: "Magánszemély — SZJA-t a díjból levonjuk (90% × 15%)",
  on_top: "Magánszemély — a teljes díjat kapja, az SZJA-t felül fizetjük (90% × 15%)",
};
export const szjaMode = (x: { szja_withheld: boolean; szja_on_top?: boolean | null }): SzjaMode => (x.szja_withheld ? "withheld" : x.szja_on_top ? "on_top" : "none");
/** A NAV-nak fizetendő SZJA egy bérleti díj után (levont vagy felül fizetett), különben 0. */
export function szjaDue(inv: { gross_amount: number | string; szja_withheld: boolean; szja_on_top?: boolean | null; currency?: Currency }): number {
  return inv.szja_withheld || inv.szja_on_top ? szjaAmount(Number(inv.gross_amount), inv.currency ?? "HUF") : 0;
}

export function payableAmount(inv: Pick<InvoiceRow, "gross_amount" | "szja_withheld" | "currency">): number {
  const gross = Number(inv.gross_amount);
  return inv.szja_withheld ? gross - szjaAmount(gross, inv.currency) : gross;
}

/** A pénzmozgásban szereplő összeg: a ténylegesen fizetett, különben a fizetendő. */
export function settledAmount(inv: Pick<InvoiceRow, "gross_amount" | "szja_withheld" | "currency" | "paid_amount">): number {
  return inv.paid_amount !== null && inv.paid_amount !== undefined ? Number(inv.paid_amount) : payableAmount(inv);
}

// ---------- dátum ----------

export function todayIso(): string {
  // Budapesti naptári nap (a szerver UTC-ben fut)
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Budapest" });
}

function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [y, m, d];
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDays(dateIso: string, days: number): string {
  const [y, m, d] = parts(dateIso);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function addMonths(dateIso: string, months: number): string {
  const [y, m] = parts(dateIso);
  const total = y * 12 + (m - 1) + months;
  return iso(Math.floor(total / 12), (total % 12) + 1, 1);
}

function dayDiff(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return "";
  return d.replaceAll("-", ".");
}

export function formatPeriod(start: string | null, end: string | null): string {
  if (!start) return "";
  return end && end !== start ? `${formatDate(start)}–${formatDate(end)}` : formatDate(start);
}

// ---------- státusz ----------

/** A sztornó-kapcsolatok / részletfizetések (lib/finance-extras) — opcionális, nélküle a régi működés. */
export type StatusExtras = { cancelled: Set<string>; paidSoFar: Map<string, number>; irrelevant?: Set<string> };

export function invoiceStatus(
  inv: Pick<InvoiceRow, "is_planned" | "paid_date" | "bank_booked_date" | "payment_method" | "due_date"> & { id?: string },
  today = todayIso(),
  extras?: StatusExtras,
): InvoiceStatus {
  if (inv.id && extras?.irrelevant?.has(inv.id)) return "irrelevant";
  if (inv.id && extras?.cancelled.has(inv.id)) return "cancelled";
  if (inv.is_planned) return "planned";
  if (inv.paid_date) {
    // Készpénznél nincs banki könyvelés, a kifizetés a végállapot
    return inv.bank_booked_date || inv.payment_method === "cash" ? "done" : "paid";
  }
  if (inv.id && (extras?.paidSoFar.get(inv.id) ?? 0) > 0) return "partial";
  if (inv.due_date && inv.due_date < today) return "overdue";
  return "open";
}

export function statusLabel(status: InvoiceStatus, direction: Direction): string {
  switch (status) {
    case "planned":
      return direction === "out" ? "Számlázandó" : "Várható";
    case "open":
      return direction === "out" ? "Kiállítva, nincs fizetve" : "Fizetendő";
    case "overdue":
      return "Lejárt";
    case "paid":
      return "Fizetve, könyvelésre vár";
    case "done":
      return "Rendezve";
    case "partial":
      return "Részben fizetve";
    case "cancelled":
      return "Sztornózva";
    case "irrelevant":
      return "Nem releváns";
  }
}

export const STATUS_VARIANT: Record<InvoiceStatus, "neutral" | "accent" | "success" | "warning" | "danger"> = {
  planned: "accent",
  open: "warning",
  overdue: "danger",
  paid: "neutral",
  done: "success",
  partial: "warning",
  cancelled: "neutral",
  irrelevant: "neutral",
};

// ---------- számla-törzs időszakai ----------

export type Occurrence = {
  periodStart: string;
  periodEnd: string;
  issueDate: string;
  dueDate: string;
  net: number;
  /** Törthavi arányosításnál: napok / teljes időszak napjai */
  ratio: number;
};

const FREQ_MONTHS: Record<Exclude<Frequency, "once">, number> = { monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 };

type ScheduleTiming = Pick<
  ScheduleRow,
  "frequency" | "start_date" | "end_date" | "issue_day" | "payment_days" | "prorate" | "net_amount" | "currency" | "period_day"
>;

/**
 * Egy időszak a `from` napon kezdődőtől: a naptári hónap(ok)hoz igazított
 * teljes időszakot a szerződés kezdetével / végével metszi. Törthavi
 * arányosításnál a nettó a lefedett napok arányában csökken. A kiállítás
 * napja az időszak első hónapjának `issue_day`-e, de nem korábbi az időszak
 * kezdeténél (hó közepén induló bérletnél a kezdőnap).
 */
export function occurrenceFrom(s: ScheduleTiming, from: string): Occurrence | null {
  if (s.end_date && from > s.end_date) return null;
  const net = Number(s.net_amount);

  if (s.frequency === "once") {
    if (from > s.start_date) return null;
    const end = s.end_date ?? s.start_date;
    return {
      periodStart: s.start_date,
      periodEnd: end,
      issueDate: s.start_date,
      dueDate: addDays(s.start_date, s.payment_days),
      net: roundMoney(net, s.currency),
      ratio: 1,
    };
  }

  const months = FREQ_MONTHS[s.frequency];
  // Az időszak kezdőnapja (alapból 1-je; pl. 19 → 19-étől a következő időszak 18-áig)
  const day = Math.min(28, Math.max(1, Number(s.period_day ?? 1) || 1));
  const [sy, sm] = parts(s.start_date);
  const anchor = iso(sy, sm, day);
  // Melyik teljes időszakba esik a `from`?
  const [fy, fm, fd] = parts(from);
  const offset = fy * 12 + fm - (sy * 12 + sm) - (fd < day ? 1 : 0);
  const shift = Math.floor(offset / months) * months;
  const withDay = (base: string, n: number) => {
    const [by, bm] = parts(addMonths(base, n));
    return iso(by, bm, day);
  };
  const fullStart = withDay(anchor, shift);
  const fullEnd = addDays(withDay(fullStart, months), -1);

  const periodStart = from > fullStart ? from : fullStart;
  const periodEnd = s.end_date && s.end_date < fullEnd ? s.end_date : fullEnd;
  if (periodEnd < periodStart) return null;

  const fullDays = dayDiff(fullStart, fullEnd) + 1;
  const coveredDays = dayDiff(periodStart, periodEnd) + 1;
  const ratio = s.prorate ? coveredDays / fullDays : 1;

  const [py, pm] = parts(fullStart);
  const nominalIssue = iso(py, pm, Math.min(s.issue_day, daysInMonth(py, pm)));
  const issueDate = periodStart > nominalIssue ? periodStart : nominalIssue;

  return {
    periodStart,
    periodEnd,
    issueDate,
    dueDate: addDays(issueDate, s.payment_days),
    net: roundMoney(net * ratio, s.currency),
    ratio,
  };
}

/** A következő időszak kezdete egy adott időszak után. */
export function nextPeriodStart(occ: Occurrence): string {
  return addDays(occ.periodEnd, 1);
}

/** Előnézet: a következő `count` esedékesség a megadott naptól. */
export function previewOccurrences(s: ScheduleTiming, from: string, count: number): Occurrence[] {
  const out: Occurrence[] = [];
  let cursor = from;
  for (let i = 0; i < count; i++) {
    const occ = occurrenceFrom(s, cursor);
    if (!occ) break;
    out.push(occ);
    if (s.frequency === "once") break;
    cursor = nextPeriodStart(occ);
  }
  return out;
}

// ---------- partnerek és szállások ----------

export type PartnerKind = "company" | "person";
export type LeaseFrequency = "monthly" | "quarterly" | "yearly";

export const PARTNER_KIND_LABELS: Record<PartnerKind, string> = {
  company: "Cég",
  person: "Magánszemély",
};

export const LEASE_FREQUENCY_LABELS: Record<LeaseFrequency, string> = {
  monthly: "Havonta",
  quarterly: "Negyedévente",
  yearly: "Évente",
};

const LEASE_MONTHS: Record<LeaseFrequency, number> = { monthly: 1, quarterly: 3, yearly: 12 };

export type PartnerRow = {
  id: string;
  name: string;
  kind: PartnerKind;
  is_landlord: boolean;
  is_tenant: boolean;
  tax_number: string | null;
  address: string | null;
  bank_account: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  notes: string | null;
};

export const PARTNER_SELECT =
  "id, name, kind, is_landlord, is_tenant, tax_number, address, bank_account, contact_name, contact_email, contact_phone, notes";

export type LodgingRow = {
  id: string;
  company_id: string | null;
  address: string;
  area_sqm: number | null;
  capacity: number | null;
  occupants: number | null;
  landlord_id: string | null;
  lease_signed_date: string | null;
  lease_handover_date: string | null;
  lease_start: string | null;
  lease_end: string | null;
  lease_fee: number | null;
  lease_frequency: LeaseFrequency;
  lease_deposit: number | null;
  lease_includes: string | null;
  lease_terms: string | null;
  lease_extension: string | null;
  tenant_id: string | null;
  sublease_signed_date: string | null;
  sublease_start: string | null;
  sublease_end: string | null;
  sublease_fee: number | null;
  sublease_frequency: LeaseFrequency;
  sublease_deposit: number | null;
  sublease_includes: string | null;
  notes: string | null;
};

export const LODGING_SELECT =
  "id, company_id, address, area_sqm, capacity, occupants, landlord_id, lease_signed_date, lease_handover_date, lease_start, lease_end, lease_fee, lease_frequency, lease_deposit, lease_includes, lease_terms, lease_extension, tenant_id, sublease_signed_date, sublease_start, sublease_end, sublease_fee, sublease_frequency, sublease_deposit, sublease_includes, notes";

/** Havi összegre átszámítva (negyedéves / éves díjnál), összehasonlításhoz. */
export function monthlyEquivalent(fee: number | null | undefined, frequency: LeaseFrequency): number | null {
  if (fee === null || fee === undefined) return null;
  return Math.round(Number(fee) / LEASE_MONTHS[frequency]);
}

/** Szerződés vége a kezdetből és az időtartamból (hónap): a kezdet előtti nap N hónappal később. */
export function leaseEndFrom(start: string, months: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d - 1));
  return dt.toISOString().slice(0, 10);
}

/** Hátralévő napok a szerződés végéig (negatív: lejárt), vagy null. */
export function daysUntil(dateIso: string | null, today = todayIso()): number | null {
  if (!dateIso) return null;
  return Math.round((Date.parse(dateIso) - Date.parse(today)) / 86400000);
}

// ---------- bér, járulék, adók (0047) ----------

export type PayrollKind = "wage" | "efo" | "car_tax" | "szja" | "szocho" | "tb" | "vat" | "tao" | "other_tax";

/** A havi bérlista sorai: munkabér munkatársanként, alatta a cég havi adói / járulékai. */
export const PAYROLL_TAX_KINDS: { kind: Exclude<PayrollKind, "wage">; label: string; hint: string }[] = [
  { kind: "efo", label: "EFO (egyszerűsített foglalkoztatás)", hint: "alkalmi munkavállalók közterhe" },
  { kind: "car_tax", label: "Cégautó adó", hint: "negyedévente vagy havonta" },
  { kind: "szja", label: "SZJA", hint: "bérek + bérleti díjakból levont SZJA" },
  { kind: "szocho", label: "Szocho", hint: "szociális hozzájárulási adó" },
  { kind: "tb", label: "TB járulék", hint: "társadalombiztosítási járulék" },
  { kind: "vat", label: "ÁFA", hint: "befizetendő ÁFA (havi / negyedéves bevallás)" },
  { kind: "tao", label: "TAO (társasági adó)", hint: "előleg vagy éves befizetés" },
  { kind: "other_tax", label: "Egyéb adó / járulék", hint: "pl. iparűzési adó, KATA" },
];

export const PAYROLL_KIND_LABELS: Record<PayrollKind, string> = {
  wage: "Munkabér",
  ...Object.fromEntries(PAYROLL_TAX_KINDS.map((k) => [k.kind, k.label])),
} as Record<PayrollKind, string>;

export const PAYROLL_KINDS = Object.keys(PAYROLL_KIND_LABELS) as PayrollKind[];

/** Bér a tárgyhót követő hó 10-ig, ÁFA / TAO 20-ig, a többi adó / járulék 12-ig (NAV). Átírható. */
export function payrollDueDate(kind: PayrollKind, month: string): string {
  const next = addMonths(`${month}-01`, 1).slice(0, 7);
  return `${next}-${kind === "wage" ? "10" : kind === "vat" || kind === "tao" ? "20" : "12"}`;
}

export type PayrollRow = {
  id: string;
  company_id: string;
  payroll_kind: PayrollKind;
  person_id: string | null;
  counterparty_name: string;
  period_start: string | null;
  due_date: string | null;
  paid_date: string | null;
  gross_amount: number;
  notes: string | null;
};

export const PAYROLL_SELECT = "id, company_id, payroll_kind, person_id, counterparty_name, period_start, due_date, paid_date, gross_amount, notes";

/** Személyválasztó „+ Új tag” értéke — mentéskor a cégnél létrejön a személy (finance_company_people). */
export const NEW_PERSON = "__new__";
