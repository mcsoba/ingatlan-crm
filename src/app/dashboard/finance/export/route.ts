import { createClient } from "@/lib/supabase/server";
import { requireOwnerOrAdmin } from "@/lib/agency";
import { loadInvoices, type InvoiceFilters } from "../data";
import { loadInvoiceExtras } from "@/lib/finance-extras";
import { getSelectedCompanyId } from "@/lib/companies";
import {
  DOC_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  categoryLabel,
  formatDate,
  invoiceStatus,
  parseVatLines,
  payableAmount,
  vatLinesText,
  statusLabel,
  todayIso,
} from "@/lib/finance";

// A magyar Excel pontosvesszős CSV-t vár, BOM-mal (különben az ékezetek elromlanak),
// és tizedesvesszőt — így dupla kattintásra jól nyílik meg.
function cell(value: unknown): string {
  const s = value == null ? "" : String(value);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function num(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : String(Number(n)).replace(".", ",");
}

export async function GET(request: Request) {
  await requireOwnerOrAdmin();
  const supabase = await createClient();
  const params = Object.fromEntries(new URL(request.url).searchParams) as InvoiceFilters;
  const filters = {
    ...params,
    company: params.company ?? (await getSelectedCompanyId()) ?? undefined,
    year: params.year ?? String(new Date().getFullYear()),
  };
  const extras = await loadInvoiceExtras(supabase);
  const [invoices, { data: companies }] = await Promise.all([
    loadInvoices(supabase, filters, extras),
    supabase.from("finance_companies").select("id, name"),
  ]);
  const companyName = new Map((companies ?? []).map((c) => [c.id as string, c.name as string]));
  // Vegyes ÁFA-kulcsú tételek (0059) — a migráció előtt hiba, ilyenkor üres
  const { data: lineRows, error: linesError } = await supabase.from("finance_invoices").select("id, vat_lines").not("vat_lines", "is", null);
  const vatLinesById = new Map(
    (linesError ? [] : (lineRows ?? [])).map((r) => [r.id as string, parseVatLines(r.vat_lines)] as const).filter(([, l]) => l !== null),
  );
  const today = todayIso();

  const headers = [
    "Cég", "Irány", "Bizonylat", "Kategória", "Számla száma", "Partner", "Partner adószáma", "Számla tartalma", "Helyszín",
    "Időszak kezdete", "Időszak vége", "Kelte", "Teljesítés", "Fizetési határidő", "Kifizetés dátuma", "Bank könyvelés dátuma",
    "Fizetés módja", "Pénznem", "Nettó", "ÁFA-kulcs", "ÁFA", "Bruttó", "SZJA-levonás", "Fizetendő", "Ténylegesen fizetett",
    "Állapot", "Megjegyzés",
  ];
  const rows = invoices.map((inv) => [
    companyName.get(inv.company_id) ?? "",
    inv.direction === "out" ? "Kimenő" : "Bejövő",
    DOC_TYPE_LABELS[inv.doc_type],
    categoryLabel(inv.category),
    inv.invoice_number,
    inv.counterparty_name,
    inv.counterparty_tax_number,
    inv.description,
    inv.location,
    formatDate(inv.period_start),
    formatDate(inv.period_end),
    formatDate(inv.issue_date),
    formatDate(inv.fulfillment_date),
    formatDate(inv.due_date),
    formatDate(inv.paid_date),
    formatDate(inv.bank_booked_date),
    PAYMENT_METHOD_LABELS[inv.payment_method],
    inv.currency,
    num(inv.net_amount),
    vatLinesById.has(inv.id)
      ? `Vegyes: ${vatLinesText(vatLinesById.get(inv.id)!)}`
      : inv.vat_rate === null
        ? ""
        : `${Number(inv.vat_rate)}%`,
    num(inv.vat_amount),
    num(inv.gross_amount),
    inv.szja_withheld ? "igen" : "",
    num(payableAmount(inv)),
    num(inv.paid_amount),
    statusLabel(invoiceStatus(inv, today, extras), inv.direction),
    inv.notes,
  ]);

  const csv = "﻿" + [headers, ...rows].map((r) => r.map(cell).join(";")).join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="penzugyek-${filters.year}${filters.month ? `-${filters.month}` : ""}.csv"`,
    },
  });
}
