import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ADMIN_EMAIL,
  createSupabaseAdmin,
  readJsonBody,
  sendJson,
} from './_shared.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Método não permitido.' });
  }

  try {
    const body = await readJsonBody(req);
    const email =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const barbershopName =
      typeof body.barbershopName === 'string' && body.barbershopName.trim()
        ? body.barbershopName.trim()
        : `Barbearia ${email.split('@')[0] || 'Nova'}`;
    const phone =
      typeof body.phone === 'string' ? body.phone.trim() : '';

    if (!email || !email.includes('@')) {
      return sendJson(res, 400, { error: 'Informe um e-mail válido.' });
    }
    if (password.length < 6) {
      return sendJson(res, 400, {
        error: 'A senha deve ter no mínimo 6 caracteres.',
      });
    }

    const supabaseAdmin = createSupabaseAdmin();

    // Cria o usuário já confirmado (email_confirm: true), sem exigir confirmação de e-mail
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        barbershop_name: barbershopName,
        phone,
      },
    });

    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('already') || msg.includes('exists') || msg.includes('registered')) {
        return sendJson(res, 409, {
          error: 'Este e-mail já está cadastrado. Clique em "Já tenho conta" para entrar.',
        });
      }
      return sendJson(res, 400, { error: error.message });
    }

    if (data.user) {
      const isAdmin = email === ADMIN_EMAIL;
      await supabaseAdmin.from('subscriptions').upsert(
        {
          user_id: data.user.id,
          email,
          status: isAdmin ? 'active' : 'trial',
          trial_ends_at: isAdmin
            ? new Date(Date.now() + 100 * 365 * 86400_000).toISOString()
            : new Date(Date.now() + 3 * 86400_000).toISOString(),
          paid_at: isAdmin ? new Date().toISOString() : null,
          amount_paid: isAdmin ? 0 : null,
        },
        { onConflict: 'user_id' }
      );
    }

    return sendJson(res, 200, {
      ok: true,
      userId: data.user?.id || null,
    });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro ao cadastrar usuário.',
    });
  }
}
