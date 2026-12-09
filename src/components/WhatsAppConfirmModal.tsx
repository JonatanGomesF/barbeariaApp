import { useState } from 'react';
import { MessageCircle, Send, X } from 'lucide-react';
import type { Appointment } from '../types/database';

interface WhatsAppConfirmModalProps {
  appointment: Appointment | null;
  barbershopName: string;
  onClose: () => void;
}

function sanitizeBrazilPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  return `55${digits}`;
}

function formatBrDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

function buildWhatsAppMessage(
  appointment: Appointment | null,
  barbershopName: string,
  templateType: 'confirm' | 'reminder'
): string {
  if (!appointment) return '';
  const serviceName = appointment.service?.name || 'atendimento';
  const dateBr = formatBrDate(appointment.appointment_date);

  if (templateType === 'confirm') {
    return (
      `Olá ${appointment.client_name}! ✂️\n\n` +
      `Seu agendamento na *${barbershopName}* está confirmado!\n` +
      `📅 Data: *${dateBr}*\n` +
      `⏰ Horário: *${appointment.start_time}*\n` +
      `💈 Serviço: *${serviceName}*\n\n` +
      `Qualquer imprevisto é só avisar por aqui. Te esperamos!`
    );
  }

  return (
    `Olá ${appointment.client_name}, tudo bem? 👋\n\n` +
    `Passando para lembrar do seu horário na *${barbershopName}*:\n` +
    `📅 *${dateBr}* às *${appointment.start_time}*\n` +
    `💈 ${serviceName}\n\n` +
    `Até já!`
  );
}

export function WhatsAppConfirmModal({
  appointment,
  barbershopName,
  onClose,
}: WhatsAppConfirmModalProps) {
  const [templateType, setTemplateType] = useState<'confirm' | 'reminder'>('confirm');
  const [message, setMessage] = useState(() =>
    buildWhatsAppMessage(appointment, barbershopName, 'confirm')
  );

  if (!appointment) return null;

  const handleTemplateChange = (nextType: 'confirm' | 'reminder') => {
    setTemplateType(nextType);
    setMessage(buildWhatsAppMessage(appointment, barbershopName, nextType));
  };

  const waPhone = sanitizeBrazilPhone(appointment.client_phone);
  const handleSend = () => {
    const encoded = encodeURIComponent(message);
    const url = waPhone
      ? `https://wa.me/${waPhone}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <MessageCircle className="w-4 h-4 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-zinc-100">Enviar no WhatsApp</h3>
              <p className="text-xs text-zinc-400">
                {appointment.client_name} • {appointment.client_phone || 'Sem telefone'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-zinc-950 p-1 border border-zinc-800">
            <button
              type="button"
              onClick={() => handleTemplateChange('confirm')}
              className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                templateType === 'confirm'
                  ? 'bg-emerald-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Confirmação
            </button>
            <button
              type="button"
              onClick={() => handleTemplateChange('reminder')}
              className={`rounded-lg py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                templateType === 'reminder'
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Lembrete
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Mensagem formatada
            </label>
            <textarea
              rows={7}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs text-zinc-200 leading-relaxed focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold py-2.5 text-xs transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSend}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold py-2.5 text-xs transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Abrir WhatsApp
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
