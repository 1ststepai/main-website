-- Shared waitlist table for PostPath and later portfolio brands.
-- Apply with the service role. Browser clients must not write this table.

create extension if not exists pgcrypto;

create table if not exists public.waitlist_leads (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  email text not null,
  primary_ai_client text not null,
  use_case text not null,
  referrer text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  created_at timestamptz not null default now(),
  constraint waitlist_leads_brand_check check (brand in ('postpath')),
  constraint waitlist_leads_email_check check (char_length(email) between 3 and 254),
  constraint waitlist_leads_ai_client_check check (
    primary_ai_client in ('ChatGPT', 'Claude', 'Grok', 'Gemini', 'Cursor', 'Other')
  ),
  constraint waitlist_leads_use_case_check check (
    use_case in ('Solo creator', 'Small business', 'Agency managing multiple brands')
  )
);

create unique index if not exists waitlist_leads_brand_email_uidx
  on public.waitlist_leads (brand, lower(email));

alter table public.waitlist_leads enable row level security;

revoke all on table public.waitlist_leads from anon, authenticated, public;
grant select, insert on table public.waitlist_leads to service_role;

comment on table public.waitlist_leads is
  'Early-access leads. RLS is enabled with no anon/authenticated policies; only the service role writes.';
