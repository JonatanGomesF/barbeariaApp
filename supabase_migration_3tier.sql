-- ============================================================================
-- MIGRAÇÃO: Hierarquia 3 Níveis (MASTER -> ADMIN -> BARBEIRO) + OAuth Split MP
-- ============================================================================
-- Execute este script no SQL Editor do Supabase sobre o banco existente.

create extension if not exists "pgcrypto";

-- 1. ATUALIZAÇÃO DA TABELA PROFILES
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add column if not exists parent_admin_id uuid references public.profiles(id) on delete set null,
  add column if not exists referral_code text,
  add column if not exists is_suspended boolean not null default false,
  add column if not exists mp_connected boolean not null default false,
  add column if not exists mp_user_id text,
  add column if not exists mp_token_expires_at timestamptz,
  add column if not exists barber_subscription_price numeric(10, 2) not null default 49.90,
  add column if not exists split_fee_amount numeric(10, 2) not null default 15.00,
  add column if not exists custom_subscription_price numeric(10, 2);

alter table public.profiles
  add constraint profiles_role_check check (role in ('master', 'admin', 'barber'));

create unique index if not exists idx_profiles_referral_code
  on public.profiles(referral_code)
  where referral_code is not null;

create index if not exists idx_profiles_parent_admin
  on public.profiles(parent_admin_id);

-- Preenche referral_code automático para perfis existentes que ainda não possuem
update public.profiles
set referral_code = upper(substr(replace(id::text, '-', ''), 1, 8))
where referral_code is null;

-- Promove jonatan.jc1919@gmail.com para role = 'master'
update public.profiles
set role = 'master',
    is_suspended = false,
    referral_code = coalesce(nullif(referral_code, ''), 'MASTER')
where lower(email) = 'jonatan.jc1919@gmail.com';

-- 2. TABELA PRIVADA DE TOKENS OAUTH MERCADO PAGO (NUNCA EXPOSTA AO FRONTEND)
-- Fica com RLS habilitado e SEM políticas para anon/authenticated: apenas service_role lê/grava.
create table if not exists public.mp_oauth_credentials (
  admin_id uuid primary key references public.profiles(id) on delete cascade,
  mp_access_token text not null,
  mp_refresh_token text not null,
  mp_user_id text,
  mp_token_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.mp_oauth_credentials enable row level security;
revoke all on table public.mp_oauth_credentials from anon, authenticated;
grant all on table public.mp_oauth_credentials to service_role;

-- 3. CONFIGURAÇÕES GLOBAIS DA PLATAFORMA (SPLIT R$ 15,00 & PREÇO DIRETO DO MASTER)
create table if not exists public.platform_settings (
  id text primary key default 'global',
  split_fee_amount numeric(10, 2) not null default 15.00 check (split_fee_amount >= 0),
  master_subscription_price numeric(10, 2) not null default 49.90 check (master_subscription_price >= 1),
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (id, split_fee_amount, master_subscription_price)
values ('global', 15.00, 49.90)
on conflict (id) do nothing;

alter table public.platform_settings enable row level security;
drop policy if exists "platform_settings_read_authenticated" on public.platform_settings;
create policy "platform_settings_read_authenticated"
  on public.platform_settings for select
  using (true);

grant select on table public.platform_settings to anon, authenticated;
grant all on table public.platform_settings to service_role;

-- 4. ATUALIZAÇÃO DA TABELA SUBSCRIPTIONS (RASTREAMENTO DO RECEBEDOR / SPLIT)
alter table public.subscriptions
  add column if not exists collector_admin_id uuid references public.profiles(id) on delete set null,
  add column if not exists is_split_payment boolean not null default false,
  add column if not exists split_fee_amount numeric(10, 2) not null default 0;

-- 5. FUNÇÕES AUXILIARES DE PERMISSÃO ANTI-RECURSÃO
create or replace function public.is_master()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and (role = 'master' or lower(email) = 'jonatan.jc1919@gmail.com')
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and (
        role = 'master'
        or lower(email) = 'jonatan.jc1919@gmail.com'
        or (role = 'admin' and is_suspended = false)
      )
  );
$$;

-- 6. ATUALIZAÇÃO DO TRIGGER DE NOVO USUÁRIO COM REFERRAL E ROLE
create or replace function public.handle_new_barber_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_slug text;
  final_slug text;
  shop_name text;
  master_id uuid;
  ref_parent_id uuid;
  ref_code_input text;
  assigned_role text;
  own_ref_code text;
begin
  shop_name := coalesce(nullif(new.raw_user_meta_data->>'barbershop_name', ''), 'Barbearia ' || split_part(new.email, '@', 1));
  base_slug := regexp_replace(lower(shop_name), '[^a-z0-9]+', '-', 'g');
  base_slug := trim(both '-' from base_slug);
  if base_slug = '' then
    base_slug := 'barbearia';
  end if;
  final_slug := base_slug || '-' || substr(replace(new.id::text, '-', ''), 1, 5);
  own_ref_code := upper(substr(replace(new.id::text, '-', ''), 1, 8));

  if lower(new.email) = 'jonatan.jc1919@gmail.com' then
    assigned_role := 'master';
    ref_parent_id := null;
  else
    assigned_role := coalesce(nullif(new.raw_user_meta_data->>'role', ''), 'barber');
    if assigned_role not in ('admin', 'barber') then
      assigned_role := 'barber';
    end if;

    -- Tenta resolver parent_admin_id direto dos metadados ou via referral_code
    if nullif(new.raw_user_meta_data->>'parent_admin_id', '') is not null then
      ref_parent_id := (new.raw_user_meta_data->>'parent_admin_id')::uuid;
    else
      ref_code_input := upper(trim(coalesce(new.raw_user_meta_data->>'referral_code', '')));
      if ref_code_input <> '' then
        select id into ref_parent_id
        from public.profiles
        where upper(referral_code) = ref_code_input
          and role in ('master', 'admin')
          and is_suspended = false
        limit 1;
      end if;
    end if;

    -- Sem código válido, vincula ao Master
    if ref_parent_id is null then
      select id into master_id
      from public.profiles
      where role = 'master' or lower(email) = 'jonatan.jc1919@gmail.com'
      limit 1;
      ref_parent_id := master_id;
    end if;
  end if;

  insert into public.profiles (
    id,
    email,
    barbershop_name,
    slug,
    phone,
    role,
    parent_admin_id,
    referral_code
  )
  values (
    new.id,
    new.email,
    shop_name,
    final_slug,
    coalesce(new.raw_user_meta_data->>'phone', ''),
    assigned_role,
    ref_parent_id,
    own_ref_code
  )
  on conflict (id) do nothing;

  insert into public.subscriptions (
    user_id,
    email,
    status,
    trial_ends_at,
    collector_admin_id
  )
  values (
    new.id,
    new.email,
    case when assigned_role = 'master' then 'active' else 'trial' end,
    case when assigned_role = 'master' then now() + interval '100 years' else now() + interval '3 days' end,
    ref_parent_id
  )
  on conflict (user_id) do nothing;

  insert into public.working_hours (barber_id, day_of_week, is_open, start_time, end_time, break_start, break_end)
  values
    (new.id, 0, false, '09:00', '14:00', null, null),
    (new.id, 1, true, '09:00', '19:00', '12:00', '13:00'),
    (new.id, 2, true, '09:00', '19:00', '12:00', '13:00'),
    (new.id, 3, true, '09:00', '19:00', '12:00', '13:00'),
    (new.id, 4, true, '09:00', '19:00', '12:00', '13:00'),
    (new.id, 5, true, '09:00', '20:00', '12:00', '13:00'),
    (new.id, 6, true, '08:30', '18:00', '12:30', '13:30')
  on conflict (barber_id, day_of_week) do nothing;

  insert into public.services (barber_id, name, price, duration_minutes, active)
  select new.id, s.name, s.price, s.duration_minutes, true
  from (
    values
      ('Corte Masculino', 45.00, 30),
      ('Barba Navalhada', 35.00, 30),
      ('Combo Corte + Barba', 70.00, 60),
      ('Sobrancelha', 15.00, 15)
  ) as s(name, price, duration_minutes)
  where not exists (
    select 1 from public.services where barber_id = new.id
  );

  return new;
end;
$$;

-- 7. ATUALIZA POLÍTICAS RLS DE PROFILES E SUBSCRIPTIONS PARA HIERARQUIA 3 NÍVEIS
drop policy if exists "profiles_select_own_or_admin_or_public_slug" on public.profiles;
create policy "profiles_select_own_or_admin_or_public_slug"
  on public.profiles for select
  using (
    auth.uid() = id
    or public.is_master()
    or (public.is_admin() and parent_admin_id = auth.uid())
    or slug is not null
  );

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin"
  on public.profiles for update
  using (
    auth.uid() = id
    or public.is_master()
    or (public.is_admin() and parent_admin_id = auth.uid())
  )
  with check (
    auth.uid() = id
    or public.is_master()
    or (public.is_admin() and parent_admin_id = auth.uid())
  );

-- Trigger de segurança: impede alteração indevida de role, split_fee_amount e custom_subscription_price
create or replace function public.protect_profile_role_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $protect_role$
declare
  jwt_role text;
  parent_split numeric(10, 2);
begin
  jwt_role := coalesce(current_setting('request.jwt.claim.role', true), '');

  if lower(coalesce(old.email, '')) = 'jonatan.jc1919@gmail.com' or old.role = 'master' then
    if new.role is distinct from old.role then
      raise exception 'Nao e permitido alterar a role da conta Master (jonatan.jc1919@gmail.com).';
    end if;
  elsif new.role = 'master' and lower(coalesce(new.email, '')) <> 'jonatan.jc1919@gmail.com' then
    raise exception 'A role master e exclusiva de jonatan.jc1919@gmail.com.';
  elsif jwt_role <> 'service_role' and auth.uid() is not null and not public.is_master() then
    if (
      new.role is distinct from old.role
      or new.is_suspended is distinct from old.is_suspended
      or new.parent_admin_id is distinct from old.parent_admin_id
      or new.split_fee_amount is distinct from old.split_fee_amount
    ) then
      raise exception 'Apenas o usuario Master (jonatan.jc1919@gmail.com) pode alterar roles, suspensao ou taxa de split.';
    end if;

    if new.custom_subscription_price is distinct from old.custom_subscription_price then
      if not (public.is_admin() and old.parent_admin_id = auth.uid() and old.role = 'barber') then
        raise exception 'Apenas o Master ou o Admin responsavel pode definir valor personalizado para este barbeiro.';
      end if;

      if new.custom_subscription_price is not null then
        select coalesce(p.split_fee_amount, 15.00) into parent_split
        from public.profiles p
        where p.id = auth.uid();

        if new.custom_subscription_price <= coalesce(parent_split, 15.00) then
          raise exception 'O valor mensal personalizado deve ser maior que o repasse Master (split_fee_amount).';
        end if;
      end if;
    end if;
  end if;

  return new;
end;
$protect_role$;

drop trigger if exists trg_protect_profile_role_changes on public.profiles;
create trigger trg_protect_profile_role_changes
  before update on public.profiles
  for each row
  execute function public.protect_profile_role_changes();

drop policy if exists "profiles_delete_admin" on public.profiles;
create policy "profiles_delete_admin"
  on public.profiles for delete
  using (public.is_master());

drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own"
  on public.subscriptions for select
  using (
    auth.uid() = user_id
    or public.is_master()
    or exists (
      select 1 from public.profiles p
      where p.id = subscriptions.user_id
        and p.parent_admin_id = auth.uid()
        and public.is_admin()
    )
  );
