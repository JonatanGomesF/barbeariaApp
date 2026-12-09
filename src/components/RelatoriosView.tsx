import { useMemo } from 'react';
import { BarChart3, CheckCircle2, DollarSign, Scissors, TrendingUp } from 'lucide-react';
import type { Appointment, Service } from '../types/database';

interface RelatoriosViewProps {
  appointments: Appointment[];
  services: Service[];
}

export function RelatoriosView({ appointments, services }: RelatoriosViewProps) {
  const stats = useMemo(() => {
    const completed = appointments.filter((a) => a.status === 'completed');
    const scheduled = appointments.filter((a) => a.status === 'scheduled');
    const canceled = appointments.filter((a) => a.status === 'canceled');

    const totalRevenue = completed.reduce((acc, a) => acc + Number(a.service?.price || 0), 0);
    const projectedRevenue = scheduled.reduce((acc, a) => acc + Number(a.service?.price || 0), 0);
    const ticketMedio = completed.length > 0 ? totalRevenue / completed.length : 0;

    const serviceCounts = services.map((srv) => {
      const matches = appointments.filter(
        (a) => a.service_id === srv.id && a.status !== 'canceled'
      );
      const revenue = matches.reduce((s, a) => s + Number(a.service?.price || srv.price), 0);
      return {
        id: srv.id,
        name: srv.name,
        count: matches.length,
        revenue,
      };
    });

    serviceCounts.sort((a, b) => b.count - a.count);
    const maxCount = Math.max(1, ...serviceCounts.map((s) => s.count));

    return {
      completedCount: completed.length,
      scheduledCount: scheduled.length,
      canceledCount: canceled.length,
      totalRevenue,
      projectedRevenue,
      ticketMedio,
      serviceCounts,
      maxCount,
    };
  }, [appointments, services]);

  const formatBrl = (v: number) =>
    v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-100">Relatórios &amp; Desempenho</h1>
        <p className="text-sm text-zinc-400">
          Visão financeira e serviços mais procurados da sua barbearia.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Receita Realizada</span>
            <DollarSign className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-extrabold text-emerald-400 mt-2">
            {formatBrl(stats.totalRevenue)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {stats.completedCount} cortes concluídos
          </p>
        </div>

        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Receita Prevista</span>
            <TrendingUp className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-extrabold text-amber-400 mt-2">
            {formatBrl(stats.projectedRevenue)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {stats.scheduledCount} horários agendados
          </p>
        </div>

        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Ticket Médio</span>
            <BarChart3 className="w-4 h-4 text-zinc-400" />
          </div>
          <p className="text-2xl font-extrabold text-zinc-100 mt-2">
            {formatBrl(stats.ticketMedio)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Por atendimento finalizado</p>
        </div>

        <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Taxa de Comparecimento</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-extrabold text-zinc-100 mt-2">
            {appointments.length > 0
              ? `${Math.round(
                  ((appointments.length - stats.canceledCount) / appointments.length) * 100
                )}%`
              : '100%'}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">{stats.canceledCount} cancelamentos</p>
        </div>
      </div>

      <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Scissors className="w-4 h-4 text-amber-400" />
          Ranking de Serviços
        </div>

        <div className="space-y-3">
          {stats.serviceCounts.map((item) => (
            <div key={item.id} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-200">{item.name}</span>
                <span className="text-zinc-400">
                  {item.count}x •{' '}
                  <strong className="text-emerald-400">{formatBrl(item.revenue)}</strong>
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-950 overflow-hidden border border-zinc-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-400"
                  style={{ width: `${Math.round((item.count / stats.maxCount) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
