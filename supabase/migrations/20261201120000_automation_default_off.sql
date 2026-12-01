-- Automatic sending and team alerts are OFF by default again (this undoes the defaults of 20261130120000_automation_default_on.sql
-- for organizations created from now on). It changes NO existing organization's settings and creates/switches no automation.
-- The unused column recipes_seeded_at is left in place (harmless). Safe to run again.
alter table public.wf_settings alter column sending_enabled set default false;
alter table public.wf_settings alter column alerts_enabled set default false;
