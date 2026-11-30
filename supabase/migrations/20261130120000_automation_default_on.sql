-- Automation is ON by default: new organizations start with automatic sending and team alerts switched on, and the
-- ready-made automations are created switched on (once per organization, recorded in recipes_seeded_at).
-- Safe to run again. It does not touch any existing organization's current settings.
alter table public.wf_settings add column if not exists recipes_seeded_at timestamptz;
alter table public.wf_settings alter column sending_enabled set default true;
alter table public.wf_settings alter column alerts_enabled set default true;
