import React, { useState } from 'react';
import { Clock, Edit3, Plus, Scissors, Trash2, X } from 'lucide-react';
import type { Service } from '../types/database';

interface ServicosViewProps {
  services: Service[];
  requireAuthAction: <TArgs extends unknown[]>(
    action: (...args: TArgs) => void | Promise<void>,
    friendlyMessage?: string
  ) => (...args: TArgs) => void | Promise<void>;
  onCreateService: (payload: Omit<Service, 'id' | 'barber_id' | 'created_at'>) => Promise<void>;
  onUpdateService: (
    serviceId: string,
    payload: Partial<Omit<Service, 'id' | 'barber_id' | 'created_at'>>
  ) => Promise<void>;
  onDeleteService: (serviceId: string) => Promise<void>;
}

export function ServicosView({
  services,
  requireAuthAction,
  onCreateService,
  onUpdateService,
  onDeleteService,
}: ServicosViewProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<Service | null>(null);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('45');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const openCreate = requireAuthAction(() => {
    setEditing(null);
    setName('');
    setPrice('45');
    setDurationMinutes('30');
    setActive(true);
    setIsModalOpen(true);
  }, 'Crie sua conta gratuita para cadastrar novos serviços na sua barbearia.');

  const openEdit = requireAuthAction((srv: Service) => {
    setEditing(srv);
    setName(srv.name);
    setPrice(String(srv.price));
    setDurationMinutes(String(srv.duration_minutes));
    setActive(srv.active);
    setIsModalOpen(true);
  }, 'Crie sua conta gratuita para editar preços e durações dos serviços.');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        price: Number(price) || 0,
        duration_minutes: Math.max(10, Number(durationMinutes) || 30),
        active,
      };
      if (editing) {
        await onUpdateService(editing.id, payload);
      } else {
        await onCreateService(payload);
      }
      setIsModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Serviços da Barbearia</h1>
          <p className="text-sm text-zinc-400">
            Cadastre cortes, barba, combos e sobrancelha com preço e tempo de atendimento.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-4 py-2.5 text-xs transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Adicionar Serviço
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {services.map((srv) => (
          <div
            key={srv.id}
            className={`rounded-2xl bg-zinc-900 border p-5 flex flex-col justify-between gap-4 transition-colors ${
              srv.active ? 'border-zinc-800' : 'border-zinc-800/60 opacity-65'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center shrink-0">
                  <Scissors className="w-4 h-4 text-amber-400" />
                </div>
                <div>
                  <h3 className="font-semibold text-zinc-100 text-sm">{srv.name}</h3>
                  <div className="flex items-center gap-2 mt-1 text-xs text-zinc-400">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-zinc-500" />
                      {srv.duration_minutes} min
                    </span>
                    <span>•</span>
                    <span className={srv.active ? 'text-emerald-400' : 'text-zinc-500'}>
                      {srv.active ? 'Ativo no link' : 'Oculto'}
                    </span>
                  </div>
                </div>
              </div>

              <span className="text-base font-extrabold text-emerald-400 shrink-0">
                {Number(srv.price).toLocaleString('pt-BR', {
                  style: 'currency',
                  currency: 'BRL',
                })}
              </span>
            </div>

            <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={requireAuthAction(
                  () => onUpdateService(srv.id, { active: !srv.active }),
                  'Crie sua conta gratuita para ativar ou pausar serviços.'
                )}
                className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                {srv.active ? 'Pausar exibição' : 'Ativar serviço'}
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openEdit(srv)}
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Editar
                </button>
                <button
                  type="button"
                  onClick={requireAuthAction(
                    () => onDeleteService(srv.id),
                    'Crie sua conta gratuita para excluir serviços.'
                  )}
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                  title="Excluir serviço"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
              <h3 className="text-base font-bold text-zinc-100">
                {editing ? 'Editar Serviço' : 'Novo Serviço'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Nome do Serviço
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Corte Degradê + Sobrancelha"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Preço (R$)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    required
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Duração (min)
                  </label>
                  <select
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value="15">15 minutos</option>
                    <option value="30">30 minutos</option>
                    <option value="45">45 minutos</option>
                    <option value="60">60 minutos (1h)</option>
                    <option value="90">90 minutos (1h30)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded border-zinc-700 bg-zinc-950 text-amber-500"
                />
                Exibir este serviço na página pública de agendamento
              </label>

              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold py-2.5 text-sm transition-colors cursor-pointer"
              >
                {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Serviço'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
