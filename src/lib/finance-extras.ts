import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "@/lib/supabase/fetch-all";

/**
 * Sztornó-kapcsolatok és részletfizetések — külön lekérdezve, hogy a 0050-es migráció
 * előtt (amikor a mezők / tábla még nem léteznek) se törjön el egyetlen oldal sem:
 * ilyenkor egyszerűen üres.
 */
export type InvoiceExtras = {
  /** sztornózott eredeti + maga a sztornó számla + a „nem releváns” tételek (mind kimarad az összegekből) */
  cancelled: Set<string>;
  /** „nem releváns”-nak jelölt tételek (0058): információ, de soha nem lesz kifizetve */
  irrelevant: Set<string>;
  /** eredeti → az őt javító (sztornó / helyesbítő) tételek */
  correctedBy: Map<string, string[]>;
  /** javító tétel → az eredeti */
  corrects: Map<string, string>;
  /** részben fizetett tételek: eddig befizetett összeg */
  paidSoFar: Map<string, number>;
  available: boolean;
};

export const NO_EXTRAS: InvoiceExtras = { cancelled: new Set(), irrelevant: new Set(), correctedBy: new Map(), corrects: new Map(), paidSoFar: new Map(), available: false };

export async function loadInvoiceExtras(supabase: SupabaseClient): Promise<InvoiceExtras> {
  const [links, payments, irrelevantRes] = await Promise.all([
    fetchAll<{ id: string; corrects_invoice_id: string; gross_amount: number; paid_date: string | null }>(() =>
      supabase.from("finance_invoices").select("id, corrects_invoice_id, gross_amount, paid_date").not("corrects_invoice_id", "is", null),
    ),
    fetchAll<{ invoice_id: string; amount: number }>(() => supabase.from("finance_payments").select("id, invoice_id, amount")),
    // a 0058 előtt a mező nincs — ilyenkor hiba, nincs „nem releváns” tétel
    fetchAll<{ id: string }>(() => supabase.from("finance_invoices").select("id").eq("not_relevant", true)),
  ]);
  if (links.error) return NO_EXTRAS;
  // A sztornózott eredetik fizetési állapota: ha az eredeti nincs kifizetve, a sztornó sem nyitott tétel
  const originalIds = [...new Set(links.data.filter((l) => Number(l.gross_amount) < 0).map((l) => l.corrects_invoice_id))];
  const originalPaid = new Map<string, boolean>();
  for (let i = 0; i < originalIds.length; i += 200) {
    const { data } = await supabase.from("finance_invoices").select("id, paid_date").in("id", originalIds.slice(i, i + 200));
    for (const o of (data ?? []) as { id: string; paid_date: string | null }[]) originalPaid.set(o.id, !!o.paid_date);
  }
  const extras: InvoiceExtras = { cancelled: new Set(), irrelevant: new Set(), correctedBy: new Map(), corrects: new Map(), paidSoFar: new Map(), available: true };
  for (const l of links.data) {
    extras.corrects.set(l.id, l.corrects_invoice_id);
    extras.correctedBy.set(l.corrects_invoice_id, [...(extras.correctedBy.get(l.corrects_invoice_id) ?? []), l.id]);
    // Negatív (sztornó) számla: az eredeti érvénytelen. Maga a sztornó lezárt, ha rendezett, vagy ha az
    // eredetit sem fizették ki (nincs mit visszaadni) — ha az eredeti ki van fizetve, a sztornó nyitott
    // marad (a pénz visszajár). 0 Ft-os helyesbítő: csak önmaga.
    if (Number(l.gross_amount) < 0) extras.cancelled.add(l.corrects_invoice_id);
    if (Number(l.gross_amount) === 0 || (Number(l.gross_amount) < 0 && (l.paid_date || originalPaid.get(l.corrects_invoice_id) === false))) extras.cancelled.add(l.id);
  }
  if (!irrelevantRes.error)
    for (const r of irrelevantRes.data) {
      extras.irrelevant.add(r.id);
      extras.cancelled.add(r.id);
    }
  if (!payments.error) for (const p of payments.data) extras.paidSoFar.set(p.invoice_id, (extras.paidSoFar.get(p.invoice_id) ?? 0) + Number(p.amount));
  return extras;
}
