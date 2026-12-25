-- Email-only Early Access signups. AI client and use case move to the first follow-up email.

alter table public.waitlist_leads
  alter column primary_ai_client drop not null,
  alter column use_case drop not null;

alter table public.waitlist_leads
  drop constraint if exists waitlist_leads_ai_client_check,
  drop constraint if exists waitlist_leads_use_case_check;

alter table public.waitlist_leads
  add constraint waitlist_leads_ai_client_check check (
    primary_ai_client is null
    or primary_ai_client in ('ChatGPT', 'Claude', 'Grok', 'Gemini', 'Cursor', 'Other')
  ),
  add constraint waitlist_leads_use_case_check check (
    use_case is null
    or use_case in ('Solo creator', 'Small business', 'Agency managing multiple brands')
  );
