alter table public.ns_profiles
  add column if not exists website_url text,
  add column if not exists theme_key text not null default 'afterdark';
alter table public.ns_profiles
  add constraint ns_profiles_website_https check (website_url is null or (website_url ~ '^https://[^[:space:]]{3,300}$' and length(website_url)<=300)),
  add constraint ns_profiles_theme_known check (theme_key in ('afterdark','subzero','velvet','chrome'));
comment on column public.ns_profiles.website_url is 'Optional public https website, moderated with public profile';
comment on column public.ns_profiles.theme_key is 'Non-privileged appearance setting chosen by account owner';