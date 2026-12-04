-- Customers' WhatsApp profile pictures are copied into our own storage (WhatsApp's picture links stop working after a while).
-- avatar_path is where the copy lives (inside the private «crm-files» bucket, shown through short-lived signed links);
-- avatar_checked_at is when we last asked WhatsApp for the picture (so a customer with a hidden picture is not asked again every minute).
-- Safe to run again. Changes no existing value.
alter table public.crm_contacts add column if not exists avatar_path text;
alter table public.crm_contacts add column if not exists avatar_checked_at timestamptz;
create index if not exists crm_contacts_avatar_due on public.crm_contacts(avatar_checked_at nulls first);
