-- Bér és adók fül: ÁFA és TAO (társasági adó) befizetése is rögzíthető havi sorként.
alter table public.finance_invoices drop constraint if exists finance_invoices_payroll_kind_check;
alter table public.finance_invoices
  add constraint finance_invoices_payroll_kind_check
  check (payroll_kind is null or payroll_kind in ('wage', 'efo', 'car_tax', 'szja', 'szocho', 'tb', 'vat', 'tao', 'other_tax'));
