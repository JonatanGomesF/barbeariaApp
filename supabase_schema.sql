-- ============================================================================
-- BarberPro SaaS Multi-Tenant — Script SQL Completo (Supabase / PostgreSQL)
-- ============================================================================
-- Execute este script no SQL Editor do seu projeto Supabase.

create extension if not exists "pgcrypto";

-- 1. TABELA PROFILES (Master / Admins Revendedores / Barbeiros)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  barbershop_name text not null default 'Minha Barbearia',
  slug text unique not null,
  phone text not null default '',
  role text not null default 'barber' check (role in ('master', 'admin', 'barber')),
  parent_admin_id uuid references public.profiles(id) on delete set null,
  referral_code text unique,
  is_suspended boolean not null default false,
  mp_connected boolean not null default false,
  mp_user_id text,
  mp_token_expires_at timestamptz,
  barber_subscription_price numeric(10, 2) not null default 49.90,
  split_fee_amount numeric(10, 2) not null default 15.00,
  custom_subscription_price numeric(10, 2),
  default_slot_minutes integer not null default 30 check (default_slot_minutes in (15, 20, 30, 45, 60)),
  created_at timestamptz not null default now()
);

create index if not exists idx_profiles_slug on public.profiles(slug);
create index if not exists idx_profiles_parent_admin on public.profiles(parent_admin_id);

-- Garante colunas necessárias caso public.profiles já exista previamente
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add column if not exists email text not null default '';
alter table public.profiles add column if not exists barbershop_name text not null default 'Minha Barbearia';
alter table public.profiles add column if not exists slug text;
alter table public.profiles add column if not exists phone text not null default '';
alter table public.profiles add column if not exists role text not null default 'barber';
alter table public.profiles add column if not exists parent_admin_id uuid references public.profiles(id) on delete set null;
alter table public.profiles add column if not exists referral_code text;
alter table public.profiles add column if not exists is_suspended boolean not null default false;
alter table public.profiles add column if not exists mp_connected boolean not null default false;
alter table public.profiles add column if not exists mp_user_id text;
alter table public.profiles add column if not exists mp_token_expires_at timestamptz;
alter table public.profiles add column if not exists barber_subscription_price numeric(10, 2) not null default 49.90;
alter table public.profiles add column if not exists split_fee_amount numeric(10, 2) not null default 15.00;
alter table public.profiles add column if not exists custom_subscription_price numeric(10, 2);
alter table public.profiles add column if not exists default_slot_minutes integer not null default 30;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.profiles add constraint profiles_role_check check (role in ('master', 'admin', 'barber'));

-- Tabela privada de tokens OAuth (somente service_role no servidor, nunca exposta ao frontend)
create table if not exists public.mp_oauth_credentials (
  admin_id uuid primary key references public.profiles(id) on delete cascade,
  mp_access_token text not null,
  mp_refresh_token text not null,
  mp_user_id text,
  mp_token_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Configurações globais de Split e preço do Master
create table if not exists public.platform_settings (
  id text primary key default 'global',
  split_fee_amount numeric(10, 2) not null default 15.00 check (split_fee_amount >= 0),
  master_subscription_price numeric(10, 2) not null default 49.90 check (master_subscription_price >= 1),
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (id, split_fee_amount, master_subscription_price)
values ('global', 15.00, 49.90)
on conflict (id) do nothing;

-- 2. TABELA SUBSCRIPTIONS (Controle de Assinatura & Pix Mercado Pago)
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique not null references auth.users(id) on delete cascade,
  email text not null,
  status text not null default 'trial' check (status in ('trial', 'active', 'expired')),
  trial_ends_at timestamptz not null default (now() + interval '3 days'),
  paid_at timestamptz,
  subscription_expires_at timestamptz,
  amount_paid numeric(10, 2),
  collector_admin_id uuid references public.profiles(id) on delete set null,
  is_split_payment boolean not null default false,
  split_fee_amount numeric(10, 2) not null default 0,
  mp_payment_id text,
  mp_qr_code text,
  mp_qr_code_base64 text,
  mp_ticket_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_user on public.subscriptions(user_id);
create index if not exists idx_subscriptions_status on public.subscriptions(status);

-- 3. TABELA WORKING_HOURS (Disponibilidade semanal por barbearia)
create table if not exists public.working_hours (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.profiles(id) on delete cascade,
  day_of_week integer not null check (day_of_week between 0 and 6),
  is_open boolean not null default true,
  start_time text not null default '09:00',
  end_time text not null default '19:00',
  break_start text default '12:00',
  break_end text default '13:00',
  unique (barber_id, day_of_week)
);

alter table public.working_hours add column if not exists barber_id uuid references public.profiles(id) on delete cascade;
create index if not exists idx_working_hours_barber on public.working_hours(barber_id);

-- 4. TABELA SERVICES (Serviços oferecidos por barbearia)
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  price numeric(10, 2) not null default 0 check (price >= 0),
  duration_minutes integer not null default 30 check (duration_minutes > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.services add column if not exists barber_id uuid references public.profiles(id) on delete cascade;
create index if not exists idx_services_barber on public.services(barber_id);

-- 5. TABELA CLIENTS (Cadastro de clientes isolado por barbearia)
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  phone text not null default '',
  notes text default '',
  created_at timestamptz not null default now()
);

alter table public.clients add column if not exists barber_id uuid references public.profiles(id) on delete cascade;
create index if not exists idx_clients_barber on public.clients(barber_id);

-- 6. TABELA APPOINTMENTS (Agendamentos multi-tenant + autoagendamento público)
create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.profiles(id) on delete cascade,
  service_id uuid references public.services(id) on delete set null,
  client_name text not null,
  client_phone text not null default '',
  appointment_date date not null,
  start_time text not null,
  end_time text not null,
  status text not null default 'scheduled' check (
    status in ('scheduled', 'completed', 'canceled')
  ),
  notes text default '',
  created_at timestamptz not null default now()
);

alter table public.appointments add column if not exists barber_id uuid references public.profiles(id) on delete cascade;
create index if not exists idx_appointments_barber_date
  on public.appointments(barber_id, appointment_date);

-- 7. TABELA PUSH_SUBSCRIPTIONS (Notificações Push na barra do celular do barbeiro)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  barber_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text unique not null,
  p256dh text not null,
  auth text not null,
  user_agent text default '',
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions add column if not exists barber_id uuid references public.profiles(id) on delete cascade;
create index if not exists idx_push_subscriptions_barber
  on public.push_subscriptions(barber_id);

-- ============================================================================
-- FUNÇÕES AUXILIARES ANTI-RECURSÃO PARA MASTER E ADMIN
-- ============================================================================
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

-- ============================================================================
-- TRIGGER AUTOMÁTICO DE SEED AO CRIAR USUÁRIO NO AUTH
-- ============================================================================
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
begin
  shop_name := coalesce(nullif(new.raw_user_meta_data->>'barbershop_name', ''), 'Barbearia ' || split_part(new.email, '@', 1));
  base_slug := regexp_replace(lower(shop_name), '[^a-z0-9]+', '-', 'g');
  base_slug := trim(both '-' from base_slug);
  if base_slug = '' then
    base_slug := 'barbearia';
  end if;
  final_slug := base_slug || '-' || substr(replace(new.id::text, '-', ''), 1, 5);

  insert into public.profiles (
    id,
    email,
    barbershop_name,
    slug,
    phone,
    role
  )
  values (
    new.id,
    new.email,
    shop_name,
    final_slug,
    coalesce(new.raw_user_meta_data->>'phone', ''),
    'barber'
  )
  on conflict (id) do nothing;

  -- Seed inicial da assinatura (trial de 3 dias)
  insert into public.subscriptions (
    user_id,
    email,
    status,
    trial_ends_at
  )
  values (
    new.id,
    new.email,
    'trial',
    now() + interval '3 days'
  )
  on conflict (user_id) do nothing;

  -- Seed inicial de horários (Seg-Sáb aberto, Dom fechado)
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

  -- Seed inicial de serviços padrão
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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_barber_user();

-- ============================================================================
-- TRAVA ANTI-CONFLITO (IMPEDE AGENDAMENTO DUPLICADO NO MESMO DIA E HORÁRIO)
-- ============================================================================
create or replace function public.prevent_double_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'canceled' then
    return new;
  end if;

  -- Trava transacional por barbeiro + data para evitar race conditions
  perform pg_advisory_xact_lock(
    hashtext(new.barber_id::text || ':' || new.appointment_date::text)
  );

  if exists (
    select 1
    from public.appointments a
    where a.barber_id = new.barber_id
      and a.appointment_date = new.appointment_date
      and a.status <> 'canceled'
      and a.id <> new.id
      and a.start_time < new.end_time
      and a.end_time > new.start_time
  ) then
    raise exception 'HORARIO_INDISPONIVEL: Este horário já foi reservado por outro cliente.'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_prevent_double_booking on public.appointments;
create trigger trg_prevent_double_booking
  before insert or update on public.appointments
  for each row execute function public.prevent_double_booking();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.mp_oauth_credentials enable row level security;
alter table public.platform_settings enable row level security;
alter table public.subscriptions enable row level security;
alter table public.working_hours enable row level security;
alter table public.services enable row level security;
alter table public.clients enable row level security;
alter table public.appointments enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on table public.mp_oauth_credentials from anon, authenticated;
grant all on table public.mp_oauth_credentials to service_role;

drop policy if exists "platform_settings_read_authenticated" on public.platform_settings;
create policy "platform_settings_read_authenticated"
  on public.platform_settings for select
  using (true);
grant select on table public.platform_settings to anon, authenticated;
grant all on table public.platform_settings to service_role;

-- PROFILES
drop policy if exists "profiles_select_own_or_admin_or_public_slug" on public.profiles;
create policy "profiles_select_own_or_admin_or_public_slug"
  on public.profiles for select
  using (
    auth.uid() = id
    or public.is_admin()
    or slug is not null
  );

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id or public.is_admin());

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

-- SUBSCRIPTIONS (Leitura própria; escrita via servidor / service role ou insert inicial do próprio usuário)
drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own"
  on public.subscriptions for select
  using (auth.uid() = user_id or public.is_admin());

drop policy if exists "subscriptions_insert_own" on public.subscriptions;
create policy "subscriptions_insert_own"
  on public.subscriptions for insert
  with check (auth.uid() = user_id and status = 'trial');

-- WORKING_HOURS
drop policy if exists "working_hours_public_read" on public.working_hours;
create policy "working_hours_public_read"
  on public.working_hours for select
  using (true);

drop policy if exists "working_hours_barber_manage" on public.working_hours;
create policy "working_hours_barber_manage"
  on public.working_hours for all
  using (auth.uid() = barber_id)
  with check (auth.uid() = barber_id);

-- SERVICES
drop policy if exists "services_public_read_active" on public.services;
create policy "services_public_read_active"
  on public.services for select
  using (active = true or auth.uid() = barber_id);

drop policy if exists "services_barber_manage" on public.services;
create policy "services_barber_manage"
  on public.services for all
  using (auth.uid() = barber_id)
  with check (auth.uid() = barber_id);

-- CLIENTS
drop policy if exists "clients_barber_manage" on public.clients;
create policy "clients_barber_manage"
  on public.clients for all
  using (auth.uid() = barber_id)
  with check (auth.uid() = barber_id);

-- APPOINTMENTS (remove quaisquer políticas antigas antes de recriar)
do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public' and tablename = 'appointments'
  loop
    execute format('drop policy if exists %I on public.appointments', pol.policyname);
  end loop;
end $$;

create policy "appointments_barber_or_public_read"
  on public.appointments for select
  using (
    auth.uid() = barber_id
    or status <> 'canceled'
  );

create policy "appointments_public_or_barber_insert"
  on public.appointments for insert
  with check (
    auth.uid() = barber_id
    or status = 'scheduled'
  );

create policy "appointments_barber_update"
  on public.appointments for update
  using (auth.uid() = barber_id)
  with check (auth.uid() = barber_id);

create policy "appointments_barber_delete"
  on public.appointments for delete
  using (auth.uid() = barber_id);

-- PUSH_SUBSCRIPTIONS
drop policy if exists "push_subscriptions_barber_manage" on public.push_subscriptions;
create policy "push_subscriptions_barber_manage"
  on public.push_subscriptions for all
  using (auth.uid() = barber_id)
  with check (auth.uid() = barber_id);

-- ============================================================================
-- PERMISSÕES DE ACESSO (GRANTS) PARA ANON, AUTHENTICATED E SERVICE_ROLE
-- ============================================================================
grant usage on schema public to anon, authenticated, service_role;
grant all on table public.profiles to anon, authenticated, service_role;
grant all on table public.subscriptions to anon, authenticated, service_role;
grant all on table public.working_hours to anon, authenticated, service_role;
grant all on table public.services to anon, authenticated, service_role;
grant all on table public.clients to anon, authenticated, service_role;
grant all on table public.appointments to anon, authenticated, service_role;
grant all on table public.push_subscriptions to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;

-- ============================================================================
-- REALTIME (NOTIFICAÇÕES INSTANTÂNEAS DE NOVOS AGENDAMENTOS)
-- ============================================================================
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'appointments'
  ) then
    alter publication supabase_realtime add table public.appointments;
  end if;
end $$;
