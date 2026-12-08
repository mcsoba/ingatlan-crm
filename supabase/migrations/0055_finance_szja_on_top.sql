-- Bérleti díj utáni SZJA, amit a cég a díjon FELÜL fizet a NAV-nak (a magánszemély bérbeadó a teljes
-- díjat megkapja). A meglévő szja_withheld = a díjból vonjuk le. A kettő egyszerre nem lehet igaz.

alter table public.finance_invoices
  add column szja_on_top boolean not null default false;
alter table public.finance_invoices
  add constraint finance_invoices_szja_mode_check check (not (szja_withheld and szja_on_top));

alter table public.finance_schedules
  add column szja_on_top boolean not null default false;
alter table public.finance_schedules
  add constraint finance_schedules_szja_mode_check check (not (szja_withheld and szja_on_top));
