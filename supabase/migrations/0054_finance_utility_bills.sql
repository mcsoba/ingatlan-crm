-- Rezsi-nyilvántartás (az Interprop „bérleti díjak és rezsik nyomon követése” Excel helyett):
-- szállásonként és közművenként a szolgáltató számlája (időszak, fogyasztás, összeg, kifizetés),
-- és hogy továbbszámláztuk-e a bérlőnek (melyik számlán), illetve kiegyenlítette-e.

create table public.finance_utility_bills (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references public.agencies (id) on delete cascade,
  company_id uuid not null references public.finance_companies (id) on delete cascade,
  lodging_id uuid references public.finance_lodgings (id) on delete set null,
  utility text not null check (utility in ('water', 'heating', 'electricity', 'gas', 'internet', 'waste', 'common', 'cleaning', 'other')),
  period_start date,
  period_end date,
  period_text text,                          -- ha az időszak nem egyértelmű (pl. „2026.07.04.-09.30. és 08.17.-09.30.”)
  consumption numeric(14,3),
  consumption_unit text,                     -- m3, kWh, hó …
  consumption_text text,                     -- pl. „átalány”, „?”
  net_amount numeric(14,2),
  vat_rate numeric(5,2),
  gross_amount numeric(14,2),
  supplier_invoice text,                     -- a befogadott (szolgáltatói) számla sorszáma
  paid_date date,                            -- mikor fizettük ki a szolgáltatónak
  rebill_invoice_number text,                -- a továbbszámlázó (saját) számlánk száma
  rebill_paid_date date,                     -- mikor egyenlítette ki a bérlő
  not_rebilled boolean not null default false, -- szándékosan nem számlázzuk tovább
  units text,                                -- melyik lakásokra / egységekre vonatkozik
  notes text,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end is null or period_start is null or period_end >= period_start)
);

create index finance_utility_bills_company_idx on public.finance_utility_bills (company_id, lodging_id, period_start);

alter table public.finance_utility_bills enable row level security;

create policy "finance_utility_bills_manager" on public.finance_utility_bills for all
  using (agency_id = public.current_agency_id() and public.is_finance_manager())
  with check (
    agency_id = public.current_agency_id() and public.is_finance_manager()
    and exists (select 1 from public.finance_companies c where c.id = company_id and c.agency_id = public.current_agency_id())
  );
