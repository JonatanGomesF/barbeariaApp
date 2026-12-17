import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { notifyBarberAboutPublicBooking } from '../utils/notifications';
import { isMasterEmail } from './subscriptionService';
import type {
  Appointment,
  AppointmentStatus,
  Client,
  Profile,
  ScheduleSettings,
  Service,
} from '../types/database';
import {
  DEMO_PROFILE,
  DEMO_SCHEDULE_SETTINGS,
  DEMO_SERVICES,
  buildDemoAppointments,
} from './demoData';

function slugify(value: string): string {
  const base = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'barbearia';
}

export function timeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addMinutesToTime(timeStr: string, minutesToAdd: number): string {
  return minutesToTime(timeToMinutes(timeStr) + minutesToAdd);
}

export interface TenantCacheSnapshot {
  profile: Profile;
  workingHours: ScheduleSettings[];
  services: Service[];
  clients: Client[];
  appointments: Appointment[];
  cachedAt: number;
}

const TENANT_CACHE_PREFIX = 'barberpro_tenant_v1_';

export function readTenantCache(userId: string): TenantCacheSnapshot | null {
  try {
    const raw = localStorage.getItem(`${TENANT_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as TenantCacheSnapshot;
  } catch {
    return null;
  }
}

export function writeTenantCache(
  userId: string,
  snapshot: Omit<TenantCacheSnapshot, 'cachedAt'>
): void {
  try {
    localStorage.setItem(
      `${TENANT_CACHE_PREFIX}${userId}`,
      JSON.stringify({ ...snapshot, cachedAt: Date.now() })
    );
  } catch {
    // Ignora caso localStorage esteja cheio ou indisponível
  }
}

/**
 * Garante que um barbeiro recém-cadastrado tenha perfil, horários e serviços iniciais no Supabase.
 */
export async function ensureProfileAndSeed(
  userId: string,
  email: string,
  metadata?: { barbershop_name?: string; phone?: string }
): Promise<Profile> {
  const [{ data: existingProfile }, { data: existingSub }] = await Promise.all([
    supabase
      .from('profiles')
      .select(
        'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, mp_user_id, mp_token_expires_at, barber_subscription_price, split_fee_amount, custom_subscription_price, default_slot_minutes, created_at'
      )
      .eq('id', userId)
      .maybeSingle(),
    supabase.from('subscriptions').select('id').eq('user_id', userId).maybeSingle(),
  ]);

  const isMaster = isMasterEmail(email);

  if (!existingSub) {
    await supabase.from('subscriptions').insert({
      user_id: userId,
      email,
      status: isMaster ? 'active' : 'trial',
      trial_ends_at: isMaster
        ? new Date(Date.now() + 100 * 365 * 86400_000).toISOString()
        : new Date(Date.now() + 3 * 86400_000).toISOString(),
    });
  }

  if (existingProfile) {
    if (isMaster && existingProfile.role !== 'master') {
      const { data: promoted } = await supabase
        .from('profiles')
        .update({ role: 'master', is_suspended: false })
        .eq('id', userId)
        .select(
          'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, mp_user_id, mp_token_expires_at, barber_subscription_price, split_fee_amount, custom_subscription_price, default_slot_minutes, created_at'
        )
        .single();
      if (promoted) return promoted as Profile;
    }
    return existingProfile as Profile;
  }

  const shopName =
    metadata?.barbershop_name?.trim() ||
    `Barbearia ${email.split('@')[0] || 'Nova'}`;
  const slug = `${slugify(shopName)}-${userId.replace(/-/g, '').slice(0, 5)}`;

  const { data: createdProfile, error: profileError } = await supabase
    .from('profiles')
    .upsert({
      id: userId,
      email,
      barbershop_name: shopName,
      slug,
      phone: metadata?.phone || '',
      role: isMaster ? 'master' : 'barber',
      referral_code: isMaster
        ? 'MASTER'
        : userId.replace(/-/g, '').slice(0, 8).toUpperCase(),
      default_slot_minutes: 30,
    })
    .select(
      'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, mp_user_id, mp_token_expires_at, barber_subscription_price, split_fee_amount, custom_subscription_price, default_slot_minutes, created_at'
    )
    .single();

  if (profileError || !createdProfile) {
    throw new Error(profileError?.message || 'Erro ao inicializar perfil da barbearia.');
  }

  // Seed de horários e serviços padrão em paralelo
  const [{ data: existingHours }, { data: existingServices }] = await Promise.all([
    supabase.from('working_hours').select('id').eq('barber_id', userId).limit(1),
    supabase.from('services').select('id').eq('barber_id', userId).limit(1),
  ]);

  const seedOps: PromiseLike<unknown>[] = [];

  if (!existingHours || existingHours.length === 0) {
    const defaultHours = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      barber_id: userId,
      day_of_week: day,
      is_open: day !== 0,
      start_time: day === 6 ? '08:30' : '09:00',
      end_time: day === 5 ? '20:00' : day === 6 ? '18:00' : '19:00',
      break_start: day === 0 ? null : '12:00',
      break_end: day === 0 ? null : '13:00',
    }));
    seedOps.push(supabase.from('working_hours').insert(defaultHours));
  }

  if (!existingServices || existingServices.length === 0) {
    seedOps.push(
      supabase.from('services').insert([
        { barber_id: userId, name: 'Corte Masculino', price: 45, duration_minutes: 30, active: true },
        { barber_id: userId, name: 'Barba Navalhada', price: 35, duration_minutes: 30, active: true },
        { barber_id: userId, name: 'Combo Corte + Barba', price: 70, duration_minutes: 60, active: true },
        { barber_id: userId, name: 'Sobrancelha', price: 15, duration_minutes: 15, active: true },
      ])
    );
  }

  if (seedOps.length > 0) {
    await Promise.all(seedOps);
  }

  return createdProfile as Profile;
}

export async function updateBarbershopProfile(
  barberId: string,
  updates: Partial<Pick<Profile, 'barbershop_name' | 'slug' | 'phone' | 'default_slot_minutes'>>
): Promise<Profile> {
  const payload = { ...updates };
  if (payload.slug) {
    payload.slug = slugify(payload.slug);
  }
  const { data, error } = await supabase
    .from('profiles')
    .update(payload)
    .eq('id', barberId)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }
  return data as Profile;
}

// ============================================================================
// WORKING HOURS (DISPONIBILIDADE)
// ============================================================================

export async function getWorkingHours(barberId: string): Promise<ScheduleSettings[]> {
  const { data, error } = await supabase
    .from('working_hours')
    .select('*')
    .eq('barber_id', barberId)
    .order('day_of_week', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as ScheduleSettings[];
}

export async function saveWorkingHours(
  barberId: string,
  hours: ScheduleSettings[],
  defaultSlotMinutes?: number
): Promise<ScheduleSettings[]> {
  const payload = hours.map((h) => ({
    barber_id: barberId,
    day_of_week: h.day_of_week,
    is_open: h.is_open,
    start_time: h.start_time,
    end_time: h.end_time,
    break_start: h.break_start || null,
    break_end: h.break_end || null,
  }));

  const { data, error } = await supabase
    .from('working_hours')
    .upsert(payload, { onConflict: 'barber_id,day_of_week' })
    .select()
    .order('day_of_week', { ascending: true });

  if (error) throw new Error(error.message);

  if (defaultSlotMinutes) {
    await supabase
      .from('profiles')
      .update({ default_slot_minutes: defaultSlotMinutes })
      .eq('id', barberId);
  }

  return (data ?? []) as ScheduleSettings[];
}

// ============================================================================
// SERVICES (SERVIÇOS)
// ============================================================================

export async function getServices(barberId: string): Promise<Service[]> {
  const { data, error } = await supabase
    .from('services')
    .select('*')
    .eq('barber_id', barberId)
    .order('created_at', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as Service[];
}

export async function createService(
  barberId: string,
  input: Omit<Service, 'id' | 'barber_id' | 'created_at'>
): Promise<Service> {
  const { data, error } = await supabase
    .from('services')
    .insert({ ...input, barber_id: barberId })
    .select()
    .single();

  if (error) throw new Error(error.message);
  return data as Service;
}

export async function updateService(
  barberId: string,
  serviceId: string,
  input: Partial<Omit<Service, 'id' | 'barber_id' | 'created_at'>>
): Promise<Service> {
  const { data, error } = await supabase
    .from('services')
    .update(input)
    .eq('id', serviceId)
    .eq('barber_id', barberId)
    .select()
    .single();

  if (error) throw new Error(error.message);
  return data as Service;
}

export async function deleteService(barberId: string, serviceId: string): Promise<void> {
  const { error } = await supabase
    .from('services')
    .delete()
    .eq('id', serviceId)
    .eq('barber_id', barberId);

  if (error) throw new Error(error.message);
}

// ============================================================================
// CLIENTS (CLIENTES)
// ============================================================================

export async function getClients(barberId: string): Promise<Client[]> {
  const { data, error } = await supabase
    .from('clients')
    .select('*')
    .eq('barber_id', barberId)
    .order('name', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as Client[];
}

export async function createClient(
  barberId: string,
  input: Omit<Client, 'id' | 'barber_id' | 'created_at'>
): Promise<Client> {
  const { data, error } = await supabase
    .from('clients')
    .insert({ ...input, barber_id: barberId })
    .select()
    .single();

  if (error) throw new Error(error.message);
  return data as Client;
}

export async function updateClient(
  barberId: string,
  clientId: string,
  input: Partial<Omit<Client, 'id' | 'barber_id' | 'created_at'>>
): Promise<Client> {
  const { data, error } = await supabase
    .from('clients')
    .update(input)
    .eq('id', clientId)
    .eq('barber_id', barberId)
    .select()
    .single();

  if (error) throw new Error(error.message);
  return data as Client;
}

export async function deleteClient(barberId: string, clientId: string): Promise<void> {
  const { error } = await supabase
    .from('clients')
    .delete()
    .eq('id', clientId)
    .eq('barber_id', barberId);

  if (error) throw new Error(error.message);
}

// ============================================================================
// APPOINTMENTS (AGENDAMENTOS)
// ============================================================================

export async function getAppointments(barberId: string): Promise<Appointment[]> {
  const { data, error } = await supabase
    .from('appointments')
    .select('*, service:services(*)')
    .eq('barber_id', barberId)
    .order('appointment_date', { ascending: true })
    .order('start_time', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as Appointment[];
}

export async function createAppointment(
  barberId: string,
  input: {
    service_id: string | null;
    client_name: string;
    client_phone: string;
    appointment_date: string;
    start_time: string;
    end_time: string;
    notes?: string;
  }
): Promise<Appointment> {
  await assertSlotIsAvailable(
    barberId,
    input.appointment_date,
    input.start_time,
    input.end_time
  );

  const { data, error } = await supabase
    .from('appointments')
    .insert({
      barber_id: barberId,
      ...input,
      status: 'scheduled',
    })
    .select('*')
    .single();

  if (error) {
    if (error.message.includes('HORARIO_INDISPONIVEL')) {
      throw new Error('Este horário acabou de ser agendado. Escolha outro horário.');
    }
    throw new Error(error.message);
  }
  return data as Appointment;
}

export async function updateAppointmentStatus(
  barberId: string,
  appointmentId: string,
  status: AppointmentStatus
): Promise<Appointment> {
  const { data, error } = await supabase
    .from('appointments')
    .update({ status })
    .eq('id', appointmentId)
    .eq('barber_id', barberId)
    .select('*')
    .maybeSingle();

  if (error) throw new Error(`Erro ao atualizar agendamento: ${error.message}`);
  if (!data) {
    throw new Error(
      'Permissão negada ou agendamento não encontrado. Execute as políticas RLS de UPDATE em appointments no Supabase.'
    );
  }
  return data as Appointment;
}

export async function deleteAppointment(barberId: string, appointmentId: string): Promise<void> {
  const { error } = await supabase
    .from('appointments')
    .delete()
    .eq('id', appointmentId)
    .eq('barber_id', barberId);

  if (error) throw new Error(error.message);
}

// ============================================================================
// AUTOAGENDAMENTO PÚBLICO (/agendar/:slug_barbearia)
// ============================================================================

export interface PublicBarbershopData {
  profile: Profile;
  services: Service[];
  workingHours: ScheduleSettings[];
  appointments: Appointment[];
  isDemoFallback: boolean;
}

export async function getPublicBarbershopBySlug(slug: string): Promise<PublicBarbershopData | null> {
  if (isSupabaseConfigured) {
    const { data: profile, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();

    if (!error && profile) {
      const [srvRes, whRes, aptRes] = await Promise.all([
        supabase
          .from('services')
          .select('*')
          .eq('barber_id', profile.id)
          .eq('active', true)
          .order('price', { ascending: true }),
        supabase
          .from('working_hours')
          .select('*')
          .eq('barber_id', profile.id)
          .order('day_of_week', { ascending: true }),
        supabase
          .from('appointments')
          .select('id, barber_id, service_id, client_name, client_phone, appointment_date, start_time, end_time, status')
          .eq('barber_id', profile.id)
          .neq('status', 'canceled'),
      ]);

      return {
        profile: profile as Profile,
        services: (srvRes.data ?? []) as Service[],
        workingHours: (whRes.data ?? []) as ScheduleSettings[],
        appointments: (aptRes.data ?? []) as Appointment[],
        isDemoFallback: false,
      };
    }
  }

  if (slug === DEMO_PROFILE.slug) {
    return {
      profile: DEMO_PROFILE,
      services: DEMO_SERVICES.filter((s) => s.active),
      workingHours: DEMO_SCHEDULE_SETTINGS,
      appointments: buildDemoAppointments().filter((a) => a.status !== 'canceled'),
      isDemoFallback: true,
    };
  }

  return null;
}

export interface SlotStatus {
  time: string;
  available: boolean;
  reason?: 'booked';
}

export async function getPublicAppointmentsByBarber(
  barberId: string
): Promise<Appointment[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase
    .from('appointments')
    .select(
      'id, barber_id, service_id, client_name, client_phone, appointment_date, start_time, end_time, status'
    )
    .eq('barber_id', barberId)
    .neq('status', 'canceled');

  if (error) return [];
  return (data ?? []) as Appointment[];
}

async function assertSlotIsAvailable(
  barberId: string,
  appointmentDate: string,
  startTime: string,
  endTime: string
): Promise<void> {
  if (!isSupabaseConfigured) return;

  const { data, error } = await supabase
    .from('appointments')
    .select('id, start_time, end_time')
    .eq('barber_id', barberId)
    .eq('appointment_date', appointmentDate)
    .neq('status', 'canceled');

  if (error) return;

  const reqStart = timeToMinutes(startTime);
  const reqEnd = timeToMinutes(endTime);
  const conflict = (data ?? []).some((row) => {
    const s = timeToMinutes(String(row.start_time));
    const e = timeToMinutes(String(row.end_time));
    return reqStart < e && reqEnd > s;
  });

  if (conflict) {
    throw new Error(
      'Este horário já foi reservado por outro cliente. Selecione outro horário disponível.'
    );
  }
}

export function calculateDaySlotStatuses(
  schedule: ScheduleSettings | undefined,
  existingAppointments: Appointment[],
  dateStr: string,
  serviceDurationMinutes: number,
  slotStepMinutes = 30
): SlotStatus[] {
  if (!schedule || !schedule.is_open) return [];

  const openMin = timeToMinutes(schedule.start_time);
  const closeMin = timeToMinutes(schedule.end_time);
  const breakStartMin = schedule.break_start ? timeToMinutes(schedule.break_start) : null;
  const breakEndMin = schedule.break_end ? timeToMinutes(schedule.break_end) : null;

  const dayBookings = existingAppointments
    .filter((a) => a.appointment_date === dateStr && a.status !== 'canceled')
    .map((a) => ({
      start: timeToMinutes(a.start_time),
      end: timeToMinutes(a.end_time),
    }));

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const isToday = dateStr === todayStr;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const step = Math.max(15, slotStepMinutes);
  const slots: SlotStatus[] = [];

  for (let start = openMin; start + serviceDurationMinutes <= closeMin; start += step) {
    const end = start + serviceDurationMinutes;

    if (isToday && start <= nowMinutes + 15) {
      continue;
    }

    if (
      breakStartMin !== null &&
      breakEndMin !== null &&
      start < breakEndMin &&
      end > breakStartMin
    ) {
      continue;
    }

    const overlapsBooking = dayBookings.some((b) => start < b.end && end > b.start);
    slots.push({
      time: minutesToTime(start),
      available: !overlapsBooking,
      reason: overlapsBooking ? 'booked' : undefined,
    });
  }

  return slots;
}

export function calculateAvailableSlots(
  schedule: ScheduleSettings | undefined,
  existingAppointments: Appointment[],
  dateStr: string,
  serviceDurationMinutes: number,
  slotStepMinutes = 30
): string[] {
  return calculateDaySlotStatuses(
    schedule,
    existingAppointments,
    dateStr,
    serviceDurationMinutes,
    slotStepMinutes
  )
    .filter((s) => s.available)
    .map((s) => s.time);
}

export async function createPublicAppointment(
  barberId: string,
  payload: {
    service_id: string;
    client_name: string;
    client_phone: string;
    appointment_date: string;
    start_time: string;
    end_time: string;
    notes?: string;
  },
  isDemoFallback = false
): Promise<Appointment> {
  if (isDemoFallback || !isSupabaseConfigured) {
    return {
      id: `demo-pub-${Date.now()}`,
      barber_id: barberId,
      ...payload,
      status: 'scheduled',
      created_at: new Date().toISOString(),
    };
  }

  await assertSlotIsAvailable(
    barberId,
    payload.appointment_date,
    payload.start_time,
    payload.end_time
  );

  const { data, error } = await supabase
    .from('appointments')
    .insert({
      barber_id: barberId,
      service_id: payload.service_id,
      client_name: payload.client_name,
      client_phone: payload.client_phone,
      appointment_date: payload.appointment_date,
      start_time: payload.start_time,
      end_time: payload.end_time,
      status: 'scheduled',
      notes: payload.notes || 'Agendado pelo Link Público',
    })
    .select()
    .single();

  if (error) {
    if (error.message.includes('HORARIO_INDISPONIVEL')) {
      throw new Error(
        'Este horário acabou de ser reservado por outro cliente. Escolha outro horário disponível.'
      );
    }
    throw new Error(error.message);
  }
  if (data?.id) {
    await notifyBarberAboutPublicBooking(String(data.id));
  }
  return data as Appointment;
}
