-- Számla-törzs → személy: az ismétlődő (pl. a cégtulajdonosnak járó havi) tételek személyhez köthetők.
-- A törzsből készülő havi tételek örökli a személyt (finance_invoices.person_id, lásd 0047),
-- így a Kiadások / Bevételek listája személyre szűrve a havi ismétlődő tételeket is mutatja.

alter table public.finance_schedules
  add column if not exists person_id uuid references public.finance_company_people (id) on delete set null;

create index if not exists finance_schedules_person_idx on public.finance_schedules (person_id);
