import type {
  Appointment,
  Client,
  Profile,
  ScheduleSettings,
  Service,
} from '../types/database';

export const DEMO_BARBER_ID = 'demo-barber-0001';

function formatDateOffset(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getWeekDateMap(): Record<number, string> {
  const today = new Date();
  const currentDay = today.getDay(); // 0..6
  const mondayOffset = currentDay === 0 ? -6 : 1 - currentDay;
  const map: Record<number, string> = {};
  for (let i = 0; i < 7; i++) {
    // 1..6 + 0
    const dayIndex = (1 + i) % 7;
    map[dayIndex] = formatDateOffset(mondayOffset + i);
  }
  return map;
}

export const DEMO_PROFILE: Profile = {
  id: DEMO_BARBER_ID,
  email: 'contato@donnavalha.com.br',
  barbershop_name: 'Barbearia Dom Navalha',
  slug: 'dom-navalha',
  phone: '11998765432',
  role: 'barber',
  default_slot_minutes: 30,
  created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
};

export const DEMO_SERVICES: Service[] = [
  {
    id: 'demo-srv-1',
    barber_id: DEMO_BARBER_ID,
    name: 'Corte Degradê Navalhado',
    price: 55,
    duration_minutes: 45,
    active: true,
  },
  {
    id: 'demo-srv-2',
    barber_id: DEMO_BARBER_ID,
    name: 'Barba Terapia + Toalha Quente',
    price: 40,
    duration_minutes: 30,
    active: true,
  },
  {
    id: 'demo-srv-3',
    barber_id: DEMO_BARBER_ID,
    name: 'Combo Dom Navalha (Corte + Barba)',
    price: 85,
    duration_minutes: 60,
    active: true,
  },
  {
    id: 'demo-srv-4',
    barber_id: DEMO_BARBER_ID,
    name: 'Corte Social Tesoura',
    price: 50,
    duration_minutes: 30,
    active: true,
  },
  {
    id: 'demo-srv-5',
    barber_id: DEMO_BARBER_ID,
    name: 'Sobrancelha na Navalha',
    price: 20,
    duration_minutes: 15,
    active: true,
  },
];

export const DEMO_SCHEDULE_SETTINGS: ScheduleSettings[] = [
  {
    id: 'demo-wh-0',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 0,
    is_open: false,
    start_time: '09:00',
    end_time: '14:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'demo-wh-1',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 1,
    is_open: true,
    start_time: '09:00',
    end_time: '19:00',
    break_start: '12:00',
    break_end: '13:00',
  },
  {
    id: 'demo-wh-2',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 2,
    is_open: true,
    start_time: '09:00',
    end_time: '19:00',
    break_start: '12:00',
    break_end: '13:00',
  },
  {
    id: 'demo-wh-3',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 3,
    is_open: true,
    start_time: '09:00',
    end_time: '19:00',
    break_start: '12:00',
    break_end: '13:00',
  },
  {
    id: 'demo-wh-4',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 4,
    is_open: true,
    start_time: '09:00',
    end_time: '20:00',
    break_start: '12:00',
    break_end: '13:00',
  },
  {
    id: 'demo-wh-5',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 5,
    is_open: true,
    start_time: '09:00',
    end_time: '20:00',
    break_start: '12:30',
    break_end: '13:30',
  },
  {
    id: 'demo-wh-6',
    barber_id: DEMO_BARBER_ID,
    day_of_week: 6,
    is_open: true,
    start_time: '08:30',
    end_time: '18:00',
    break_start: '12:30',
    break_end: '13:30',
  },
];

export const DEMO_CLIENTS: Client[] = [
  {
    id: 'demo-cli-1',
    barber_id: DEMO_BARBER_ID,
    name: 'Lucas Ferreira',
    phone: '11991234567',
    notes: 'Prefere degradê médio com navalha na zero.',
  },
  {
    id: 'demo-cli-2',
    barber_id: DEMO_BARBER_ID,
    name: 'Matheus Oliveira',
    phone: '11982345678',
    notes: 'Barba alinhada quadrada, óleo de cedro.',
  },
  {
    id: 'demo-cli-3',
    barber_id: DEMO_BARBER_ID,
    name: 'Rafael Costa',
    phone: '11973456789',
    notes: 'Cliente quinzenal às sextas.',
  },
  {
    id: 'demo-cli-4',
    barber_id: DEMO_BARBER_ID,
    name: 'Gabriel Santos',
    phone: '11964567890',
    notes: 'Corte social na tesoura.',
  },
  {
    id: 'demo-cli-5',
    barber_id: DEMO_BARBER_ID,
    name: 'Bruno Almeida',
    phone: '11955678901',
    notes: 'Combo completo antes de viagens.',
  },
  {
    id: 'demo-cli-6',
    barber_id: DEMO_BARBER_ID,
    name: 'Thiago Mendes',
    phone: '11946789012',
    notes: 'Sobrancelha discreta sem marcar muito.',
  },
];

export function buildDemoAppointments(): Appointment[] {
  const srvMap = new Map(DEMO_SERVICES.map((s) => [s.id, s]));
  const todayStr = formatDateOffset(0);
  const tomorrowStr = formatDateOffset(1);
  const yesterdayStr = formatDateOffset(-1);
  const inTwoDaysStr = formatDateOffset(2);

  return [
    {
      id: 'demo-apt-1',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-1',
      client_name: 'Lucas Ferreira',
      client_phone: '11991234567',
      appointment_date: todayStr,
      start_time: '09:00',
      end_time: '09:45',
      status: 'completed',
      notes: 'Fade médio finalizado com pomada matte.',
      service: srvMap.get('demo-srv-1'),
    },
    {
      id: 'demo-apt-2',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-3',
      client_name: 'Bruno Almeida',
      client_phone: '11955678901',
      appointment_date: todayStr,
      start_time: '10:00',
      end_time: '11:00',
      status: 'completed',
      notes: 'Combo completo + toalha quente.',
      service: srvMap.get('demo-srv-3'),
    },
    {
      id: 'demo-apt-3',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-2',
      client_name: 'Matheus Oliveira',
      client_phone: '11982345678',
      appointment_date: todayStr,
      start_time: '14:00',
      end_time: '14:30',
      status: 'scheduled',
      notes: 'Confirmado via WhatsApp.',
      service: srvMap.get('demo-srv-2'),
    },
    {
      id: 'demo-apt-4',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-1',
      client_name: 'Rafael Costa',
      client_phone: '11973456789',
      appointment_date: todayStr,
      start_time: '15:30',
      end_time: '16:15',
      status: 'scheduled',
      notes: '',
      service: srvMap.get('demo-srv-1'),
    },
    {
      id: 'demo-apt-5',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-4',
      client_name: 'Gabriel Santos',
      client_phone: '11964567890',
      appointment_date: todayStr,
      start_time: '17:00',
      end_time: '17:30',
      status: 'scheduled',
      notes: 'Tesoura no topo, máquina 2 lateral.',
      service: srvMap.get('demo-srv-4'),
    },
    {
      id: 'demo-apt-6',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-3',
      client_name: 'Thiago Mendes',
      client_phone: '11946789012',
      appointment_date: tomorrowStr,
      start_time: '09:30',
      end_time: '10:30',
      status: 'scheduled',
      notes: 'Agendado pelo link público.',
      service: srvMap.get('demo-srv-3'),
    },
    {
      id: 'demo-apt-7',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-5',
      client_name: 'Lucas Ferreira',
      client_phone: '11991234567',
      appointment_date: tomorrowStr,
      start_time: '16:00',
      end_time: '16:15',
      status: 'scheduled',
      notes: '',
      service: srvMap.get('demo-srv-5'),
    },
    {
      id: 'demo-apt-8',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-1',
      client_name: 'Matheus Oliveira',
      client_phone: '11982345678',
      appointment_date: yesterdayStr,
      start_time: '11:00',
      end_time: '11:45',
      status: 'completed',
      notes: '',
      service: srvMap.get('demo-srv-1'),
    },
    {
      id: 'demo-apt-9',
      barber_id: DEMO_BARBER_ID,
      service_id: 'demo-srv-2',
      client_name: 'Rafael Costa',
      client_phone: '11973456789',
      appointment_date: inTwoDaysStr,
      start_time: '10:30',
      end_time: '11:00',
      status: 'scheduled',
      notes: 'Pré-feriado.',
      service: srvMap.get('demo-srv-2'),
    },
  ];
}
