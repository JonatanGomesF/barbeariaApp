export type UserRole = 'barber' | 'admin';

export type SubscriptionStatus = 'trial' | 'active' | 'expired';

export type AppointmentStatus = 'scheduled' | 'completed' | 'canceled';

export interface UserSubscription {
  id: string;
  user_id: string;
  email: string;
  status: SubscriptionStatus;
  trial_ends_at: string;
  paid_at: string | null;
  subscription_expires_at?: string | null;
  amount_paid: number | null;
  mp_payment_id: string | null;
  mp_qr_code: string | null;
  mp_qr_code_base64: string | null;
  mp_ticket_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  email: string;
  barbershop_name: string;
  slug: string;
  phone: string;
  role: UserRole;
  default_slot_minutes: number;
  created_at: string;
}

export interface Service {
  id: string;
  barber_id: string;
  name: string;
  price: number;
  duration_minutes: number;
  active: boolean;
  created_at?: string;
}

export interface ScheduleSettings {
  id: string;
  barber_id: string;
  day_of_week: number; // 0 = Domingo ... 6 = Sábado
  is_open: boolean;
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  break_start: string | null;
  break_end: string | null;
}

export interface Client {
  id: string;
  barber_id: string;
  name: string;
  phone: string;
  notes?: string;
  created_at?: string;
}

export interface Appointment {
  id: string;
  barber_id: string;
  service_id: string | null;
  client_name: string;
  client_phone: string;
  appointment_date: string; // YYYY-MM-DD
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  status: AppointmentStatus;
  notes?: string;
  created_at?: string;
  service?: Service | null;
}
