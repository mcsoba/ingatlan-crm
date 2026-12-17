-- „Nem releváns” tétel: információként a rendszerben marad, de soha nem lesz kifizetve —
-- nem jelez lejártként, és kimarad minden összegből (bevétel, költség, kintlévőség, terv).
alter table public.finance_invoices
  add column if not exists not_relevant boolean not null default false;

create index if not exists finance_invoices_not_relevant_idx
  on public.finance_invoices (id) where not_relevant;
