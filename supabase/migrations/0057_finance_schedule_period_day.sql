-- Számla-törzs: kéthavi gyakoriság és nem elsejei időszak-kezdőnap.
-- Pl. az EcoPro (Komlóssy 52 Fsz. A/3) 19-étől a második hónap 18-áig, két hónapra előre fizet.
-- period_day = 1 (alapértelmezés) mellett minden meglévő törzs ugyanúgy működik, mint eddig.

alter table public.finance_schedules drop constraint if exists finance_schedules_frequency_check;
alter table public.finance_schedules
  add constraint finance_schedules_frequency_check check (frequency in ('monthly', 'bimonthly', 'quarterly', 'yearly', 'once'));

alter table public.finance_schedules
  add column if not exists period_day smallint not null default 1 check (period_day between 1 and 28);
