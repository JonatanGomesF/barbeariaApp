import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Edit3,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { Appointment, Client } from '../types/database';

interface ClientesViewProps {
  clients: Client[];
  appointments: Appointment[];
  requireAuthAction: <TArgs extends unknown[]>(
    action: (...args: TArgs) => void | Promise<void>,
    friendlyMessage?: string
  ) => (...args: TArgs) => void | Promise<void>;
  onCreateClient: (payload: Omit<Client, 'id' | 'barber_id' | 'created_at'>) => Promise<void>;
  onUpdateClient: (
    clientId: string,
    payload: Partial<Omit<Client, 'id' | 'barber_id' | 'created_at'>>
  ) => Promise<void>;
  onDeleteClient: (clientId: string) => Promise<void>;
}

export function ClientesView({
  clients,
  appointments,
  requireAuthAction,
  onCreateClient,
  onUpdateClient,
  onDeleteClient,
}: ClientesViewProps) {
  const [search, setSearch] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<Client | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const enrichedClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          (c.notes || '').toLowerCase().includes(q)
      )
      .map((c) => {
        const cleanPhone = c.phone.replace(/\D/g, '');
        const clientApts = appointments.filter(
          (a) =>
            a.status !== 'canceled' &&
            (a.client_name.toLowerCase() === c.name.toLowerCase() ||
              (cleanPhone && a.client_phone.replace(/\D/g, '') === cleanPhone))
        );
        const completed = clientApts.filter((a) => a.status === 'completed');
        const totalSpent = completed.reduce(
          (sum, a) => sum + Number(a.service?.price || 0),
          0
        );
        const lastVisit = clientApts
          .map((a) => a.appointment_date)
          .sort()
          .pop();

        return {
          ...c,
          visitsCount: clientApts.length,
          totalSpent,
          lastVisit,
        };
      });
  }, [clients, appointments, search]);

  const openCreate = requireAuthAction(() => {
    setEditing(null);
    setName('');
    setPhone('');
    setNotes('');
    setIsModalOpen(true);
  }, 'Crie sua conta gratuita para cadastrar novos clientes.');

  const openEdit = requireAuthAction((c: Client) => {
    setEditing(c);
    setName(c.name);
    setPhone(c.phone);
    setNotes(c.notes || '');
    setIsModalOpen(true);
  }, 'Crie sua conta gratuita para editar dados de clientes.');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        notes: notes.trim(),
      };
      if (editing) {
        await onUpdateClient(editing.id, payload);
      } else {
        await onCreateClient(payload);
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
          <h1 className="text-2xl font-bold text-zinc-100">Clientes &amp; Histórico</h1>
          <p className="text-sm text-zinc-400">
            Acompanhe frequência, preferências de corte e contato rápido dos seus clientes.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold px-4 py-2.5 text-xs transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Cadastrar Cliente
        </button>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nome, telefone ou preferência..."
          className="w-full rounded-xl bg-zinc-900 border border-zinc-800 pl-10 pr-4 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {enrichedClients.map((client) => (
          <div
            key={client.id}
            className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 flex flex-col justify-between gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-amber-400" />
                </div>
                <div>
                  <h3 className="font-semibold text-zinc-100 text-sm">{client.name}</h3>
                  <p className="text-xs text-zinc-400 flex items-center gap-1 mt-0.5">
                    <Phone className="w-3 h-3 text-zinc-500" />
                    {client.phone || 'Sem telefone'}
                  </p>
                  {client.notes && (
                    <p className="text-xs text-zinc-500 mt-1.5 italic">{client.notes}</p>
                  )}
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="inline-block rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                  {client.visitsCount} {client.visitsCount === 1 ? 'visita' : 'visitas'}
                </span>
                <p className="text-xs text-emerald-400 font-semibold mt-1">
                  {client.totalSpent.toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                  })}
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-zinc-800/80 flex items-center justify-between text-xs">
              <span className="text-zinc-500 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                {client.lastVisit
                  ? `Último: ${new Date(`${client.lastVisit}T12:00:00`).toLocaleDateString('pt-BR')}`
                  : 'Sem histórico ainda'}
              </span>

              <div className="flex items-center gap-1.5">
                {client.phone && (
                  <button
                    type="button"
                    onClick={requireAuthAction(() => {
                      const digits = client.phone.replace(/\D/g, '');
                      const full = digits.startsWith('55') ? digits : `55${digits}`;
                      window.open(`https://wa.me/${full}`, '_blank', 'noopener,noreferrer');
                    }, 'Crie sua conta gratuita para iniciar conversas no WhatsApp pelo sistema.')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 px-2.5 py-1 text-xs font-medium cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Zap
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => openEdit(client)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                  title="Editar"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={requireAuthAction(
                    () => onDeleteClient(client.id),
                    'Crie sua conta gratuita para excluir clientes.'
                  )}
                  className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                  title="Excluir"
                >
                  <Trash2 className="w-3.5 h-3.5" />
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
                {editing ? 'Editar Cliente' : 'Cadastrar Cliente'}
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
                <label className="block text-xs font-medium text-zinc-300 mb-1">Nome</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nome completo"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">WhatsApp</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(11) 99999-9999"
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Preferências / Observações
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ex: Máquina 1 dos lados, tesoura no topo..."
                  className="w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-sm text-zinc-100 focus:outline-none focus:border-amber-500"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-bold py-2.5 text-sm transition-colors cursor-pointer"
              >
                {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Cadastrar Cliente'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
