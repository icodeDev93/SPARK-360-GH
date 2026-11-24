-- Rebrand: Bizzy App -> GeoStella Business Management System.
-- Only replaces values that still hold one of the old default names;
-- store and business names people chose themselves are left untouched.

alter table public.store_settings
  alter column store_name set default 'GeoStella Business Management System';

update public.store_settings
set store_name = 'GeoStella Business Management System'
where store_name in (
  'Bizzy App Business Management System',
  'Bizzy App Business Management System Store'
);

notify pgrst, 'reload schema';
