-- Vegyes ÁFA-kulcsú számla: a tétel összege több sorra bontva, soronként saját ÁFA-kulccsal
-- (pl. a díj egy része 27%-os, egy része ÁFA-mentes). Formátum: [{net, rate, vat, gross}, ...],
-- csak 2+ sornál kitöltve. A tétel net_amount / vat_amount / gross_amount mezője a sorok összege,
-- a vat_rate a legnagyobb nettójú sor kulcsa (a régi nézetek így továbbra is értelmes értéket látnak).
alter table public.finance_invoices
  add column if not exists vat_lines jsonb;
