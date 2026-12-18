import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Repeat } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { deleteInvoice } from "../../actions";
import { IrrelevantButton, PaymentStatus, UndoButton } from "../../payment-status";
import { loadFormOptions } from "../../data";
import { InvoiceForm } from "../../invoice-form";
import { SzamlazzPanel, type SzamlazzAuto } from "../../szamlazz-panel";
import { loadSzamlazzSettings } from "@/lib/szamlazz-server";
import { defaultVatCode, parseHungarianAddress } from "@/lib/szamlazz";
import { ConfirmDelete } from "../../confirm-delete";
import { CorrectionPanel, PaymentsPanel, type LinkedInvoice, type PaymentRow } from "../../storno-panels";
import { ReceiptsPanel, type Receipt } from "../../receipts-panel";
import { ensureCurrentUserProfile } from "@/lib/agency";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import {
  INVOICE_SELECT,
  PAYMENT_METHOD_LABELS,
  STATUS_VARIANT,
  formatDate,
  formatMoney,
  formatPeriod,
  invoiceStatus,
  payableAmount,
  statusLabel,
  parseVatLines,
  todayIso,
  vatLinesText,
  vatRateText,
  type InvoiceRow,
} from "@/lib/finance";

export default async function InvoiceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string; issued?: string }>;
}) {
  const { id } = await params;
  const { back, issued } = await searchParams;
  const backHref = back?.startsWith("/dashboard/finance") ? back : "/dashboard/finance/invoices";
  const supabase = await createClient();

  const [{ data }, options, { data: receiptRows }, { profile }] = await Promise.all([
    supabase.from("finance_invoices").select(INVOICE_SELECT).eq("id", id).maybeSingle(),
    loadFormOptions(supabase),
    // A 0044-es migráció előtt a tábla nem létezik — ilyenkor üres lista
    supabase.from("finance_receipts").select("id, filename, content_type").eq("invoice_id", id).order("created_at"),
    ensureCurrentUserProfile(),
  ]);
  if (!data) notFound();
  const inv = data as InvoiceRow;
  const today = todayIso();
  // Sztornó-kapcsolat és részletfizetés (0050) — a migráció előtt ezek a lekérdezések hibát adnak, ilyenkor nincs panel
  const LINKED = "id, invoice_number, issue_date, gross_amount, description";
  const [payRes, selfRes, byRes, irrRes, linesRes] = await Promise.all([
    supabase.from("finance_payments").select("id, paid_date, amount, payment_method, note").eq("invoice_id", id).order("paid_date"),
    supabase.from("finance_invoices").select("corrects_invoice_id").eq("id", id).maybeSingle(),
    supabase.from("finance_invoices").select(LINKED).eq("corrects_invoice_id", id).order("issue_date"),
    // „nem releváns” jelölés (0058) — a migráció előtt hiba, ilyenkor nincs jelölés
    supabase.from("finance_invoices").select("not_relevant").eq("id", id).maybeSingle(),
    // vegyes ÁFA-kulcsú sorok (0059) — a migráció előtt hiba, ilyenkor egy sor
    supabase.from("finance_invoices").select("vat_lines").eq("id", id).maybeSingle(),
  ]);
  const vatLines = linesRes.error ? null : parseVatLines((linesRes.data as { vat_lines?: unknown } | null)?.vat_lines);
  const extrasReady = !payRes.error && !selfRes.error;
  const payments = (payRes.data ?? []) as PaymentRow[];
  const correctedBy = (byRes.data ?? []) as LinkedInvoice[];
  const correctsId = (selfRes.data?.corrects_invoice_id as string | null | undefined) ?? null;
  const [{ data: correctsRow }, { data: candidateRows }] = await Promise.all([
    correctsId ? supabase.from("finance_invoices").select(LINKED).eq("id", correctsId).maybeSingle() : Promise.resolve({ data: null }),
    extrasReady && !correctsId && Number(inv.gross_amount) <= 0
      ? supabase.from("finance_invoices").select(LINKED).eq("direction", inv.direction).eq("counterparty_name", inv.counterparty_name).gt("gross_amount", 0).neq("id", id).order("issue_date", { ascending: false }).limit(30)
      : Promise.resolve({ data: [] }),
  ]);
  const gross = Number(inv.gross_amount);
  // Sztornózott eredeti; a sztornó maga csak rendezve lezárt (kifizetett eredetinél nyitott: visszajár a pénz)
  const cancelled = correctedBy.some((c) => Number(c.gross_amount) < 0) || (Boolean(correctsId) && (gross === 0 || (gross < 0 && Boolean(inv.paid_date))));
  const paidSoFar = payments.reduce((s, p) => s + Number(p.amount), 0);
  const irrelevantReady = !irrRes.error;
  const irrelevant = irrelevantReady && Boolean((irrRes.data as { not_relevant?: boolean } | null)?.not_relevant);
  const status = invoiceStatus(inv, today, {
    cancelled: new Set(cancelled ? [inv.id] : []),
    paidSoFar: new Map([[inv.id, paidSoFar]]),
    irrelevant: new Set(irrelevant ? [inv.id] : []),
  });
  const { data: partner } = inv.partner_id
    ? await supabase.from("finance_partners").select("kind, tax_number, address, contact_email").eq("id", inv.partner_id).maybeSingle()
    : { data: null };

  // Számlázz.hu Agent: csak kiállítandó kimenő számlánál / díjbekérőnél
  const canIssue = inv.is_planned && inv.direction === "out" && (inv.doc_type === "invoice" || inv.doc_type === "proforma");
  let szamlazzAuto: SzamlazzAuto | null = null;
  let showSetupHint = false;
  if (canIssue) {
    const settings = await loadSzamlazzSettings(profile.agency_id);
    const companySettings = settings?.get(inv.company_id);
    showSetupHint = Boolean(settings) && !companySettings;
    if (companySettings) {
      const [{ data: company }, { data: lock }] = await Promise.all([
        supabase.from("finance_companies").select("name").eq("id", inv.company_id).maybeSingle(),
        supabase.from("finance_invoices").select("szamlazz_requested_at").eq("id", inv.id).maybeSingle(),
      ]);
      const partnerAddress = (partner?.address as string | null) ?? null;
      const addr = parseHungarianAddress(partnerAddress);
      szamlazzAuto = {
        companyName: company?.name ?? "",
        eInvoice: companySettings.e_invoice,
        locked: Boolean(lock?.szamlazz_requested_at),
        docLabel: inv.doc_type === "proforma" ? "díjbekérő" : "számla",
        grossText: formatMoney(Number(inv.gross_amount), inv.currency),
        defaults: {
          buyerName: inv.counterparty_name,
          zip: addr?.zip ?? "",
          city: addr?.city ?? "",
          // Fel nem ismert címnél a teljes szöveg az utca mezőbe kerül, kézzel szétbontható
          street: addr?.street ?? partnerAddress ?? "",
          taxNumber: (partner?.tax_number as string | null) ?? inv.counterparty_tax_number ?? "",
          email: (partner?.contact_email as string | null) ?? "",
          isPerson: partner?.kind === "person",
          vatCode: defaultVatCode(inv.vat_rate === null ? null : Number(inv.vat_rate)),
        },
        lines: vatLines?.map((l) => ({
          text: `Nettó ${formatMoney(l.net, inv.currency)} · ${vatRateText(l.rate)} · bruttó ${formatMoney(l.gross, inv.currency)}`,
          vatCode: defaultVatCode(l.rate),
        })),
      };
    }
  }

  const vatText = vatLines ? `Vegyes: ${vatLinesText(vatLines)}` : vatRateText(inv.vat_rate === null ? null : Number(inv.vat_rate));
  const szamlazzFields = [
    { label: "Vevő", value: inv.counterparty_name },
    { label: "Vevő adószáma", value: partner?.tax_number ?? inv.counterparty_tax_number ?? "" },
    ...(partner?.address ? [{ label: "Vevő címe", value: partner.address as string }] : []),
    { label: "Megnevezés", value: [inv.description, inv.location].filter(Boolean).join(" ") },
    { label: "Időszak", value: formatPeriod(inv.period_start, inv.period_end) },
    ...(vatLines
      ? vatLines.map((l, i) => ({ label: `${i + 1}. sor (${vatRateText(l.rate)})`, value: `nettó ${Number(l.net)}` }))
      : [{ label: "Nettó egységár", value: String(Number(inv.net_amount)) }]),
    { label: "ÁFA-kulcs", value: vatText },
    { label: "Bruttó", value: formatMoney(Number(inv.gross_amount), inv.currency) },
    { label: "Teljesítés", value: formatDate(inv.fulfillment_date) },
    { label: "Fizetési határidő", value: formatDate(inv.due_date) },
    { label: "Fizetés módja", value: PAYMENT_METHOD_LABELS[inv.payment_method] },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Link href={backHref} className="inline-flex w-fit items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" />
        Vissza a listához
      </Link>
      <PageHeader
        title={inv.invoice_number || (inv.direction === "out" ? "Kiállítandó számla" : "Tétel")}
        description={`${inv.counterparty_name} · ${inv.description}`}
        action={<Badge variant={STATUS_VARIANT[status]}>{statusLabel(status, inv.direction)}</Badge>}
      />

      {inv.schedule_id && (
        <p className="inline-flex items-center gap-1.5 text-xs text-muted">
          <Repeat className="h-3.5 w-3.5" />
          Számla-törzsből készült —{" "}
          <Link href={`/dashboard/finance/schedules/${inv.schedule_id}`} className="text-accent hover:underline">
            törzs megnyitása
          </Link>
        </p>
      )}

      {irrelevant ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm text-muted">
          <span className="flex-1">
            <strong className="text-foreground">Nem releváns</strong> — információként a rendszerben marad, de nem lesz kifizetve: nem jelez
            lejártként, és kimarad minden összegből.
          </span>
          <UndoButton id={inv.id} action="undo_irrelevant" label="Jelölés visszavonása" />
        </div>
      ) : (
        <>
          {/* Lezárt sztornó-pár: csak a tény (a nyitott sztornónál a fizetési kártya „Visszajár…” szöveggel látszik) */}
          {cancelled ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm text-muted">
              <span className="flex-1">
                <strong className="text-foreground">Sztornózva</strong> — az eredeti és a sztornó kiegyenlíti egymást, nyitott fizetés nincs.
              </span>
              {gross < 0 && inv.paid_date && <UndoButton id={inv.id} action="undo_paid" label="Rendezés visszavonása" />}
            </div>
          ) : (
            <PaymentStatus inv={inv} today={today} />
          )}
          {irrelevantReady && !cancelled && !inv.paid_date && !(inv.is_planned && inv.direction === "out") && (
            <div className="flex justify-end">
              <IrrelevantButton id={inv.id} />
            </div>
          )}
        </>
      )}

      {extrasReady && !irrelevant && !(inv.is_planned && inv.direction === "out") && !cancelled && gross > 0 && (
        <PaymentsPanel
          invoiceId={inv.id}
          payable={payableAmount(inv)}
          currency={inv.currency}
          payments={payments}
          defaultMethod={inv.payment_method}
          today={today}
          settledWithoutParts={Boolean(inv.paid_date) && payments.length === 0}
        />
      )}

      {extrasReady && (
        <CorrectionPanel
          invoiceId={inv.id}
          gross={gross}
          currency={inv.currency}
          isPlanned={inv.is_planned}
          correctedBy={correctedBy}
          corrects={(correctsRow as LinkedInvoice | null) ?? null}
          candidates={(candidateRows ?? []) as LinkedInvoice[]}
          today={today}
          back={backHref}
        />
      )}

      {issued && !inv.is_planned && (
        <p className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-success-soft px-3 py-1.5 text-sm text-success">
          <Check className="h-4 w-4" />
          Kiállítva a Számlázz.hu-n: {issued} — a PDF lent, a csatolmányok között
        </p>
      )}

      {inv.is_planned && inv.direction === "out" && (
        <SzamlazzPanel
          invoiceId={inv.id}
          fields={szamlazzFields}
          today={today}
          back={backHref}
          auto={szamlazzAuto}
          showSetupHint={showSetupHint}
          companyId={inv.company_id}
        />
      )}

      <ReceiptsPanel agencyId={profile.agency_id} invoiceId={inv.id} receipts={(receiptRows ?? []) as Receipt[]} />


      {/* A key miatt pipálás / kiállítás után az űrlap a friss adatokkal épül újra (különben egy
          Mentés visszaírná a régi dátumokat) */}
      <InvoiceForm
        key={[inv.invoice_number, inv.is_planned, inv.issue_date, inv.paid_date, inv.paid_amount, inv.bank_booked_date, JSON.stringify(vatLines), irrelevant].join("|")}
        invoice={inv}
        vatLines={vatLines}
        notRelevant={irrelevant}
        {...options}
        defaultDirection={inv.direction}
        returnTo={backHref}
      />

      <ConfirmDelete
        action={deleteInvoice}
        fields={{ id: inv.id, return_to: backHref }}
        label="Tétel törlése"
        question="Biztosan törlöd? Ez végleges."
      />
    </div>
  );
}
