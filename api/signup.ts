import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  MASTER_EMAIL,
  createSupabaseAdmin,
  readJsonBody,
  sendJson,
} from './_shared.js';

function slugify(value: string): string {
  const base = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'barbearia';
}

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
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const referralCode =
      typeof body.referralCode === 'string'
        ? body.referralCode.trim().toUpperCase()
        : '';

    if (!email || !email.includes('@')) {
      return sendJson(res, 400, { error: 'Informe um e-mail válido.' });
    }
    if (password.length < 6) {
      return sendJson(res, 400, {
        error: 'A senha deve ter no mínimo 6 caracteres.',
      });
    }

    const supabaseAdmin = createSupabaseAdmin();
    const isMaster = email === MASTER_EMAIL;

    // Resolve o vendedor responsável (?ref=CODIGO_DO_VENDEDOR) ou fallback para o Master
    let parentAdminId: string | null = null;
    if (!isMaster) {
      if (referralCode) {
        const { data: refOwner } = await supabaseAdmin
          .from('profiles')
          .select('id, role, is_suspended')
          .ilike('referral_code', referralCode)
          .in('role', ['master', 'admin'])
          .eq('is_suspended', false)
          .maybeSingle();

        if (refOwner?.id) {
          parentAdminId = String(refOwner.id);
        }
      }

      if (!parentAdminId) {
        const { data: masterRow } = await supabaseAdmin
          .from('profiles')
          .select('id')
          .or(`role.eq.master,email.ilike.${MASTER_EMAIL}`)
          .limit(1)
          .maybeSingle();
        if (masterRow?.id) {
          parentAdminId = String(masterRow.id);
        }
      }
    }

    // Cria o usuário já confirmado (email_confirm: true), sem exigir confirmação de e-mail
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        barbershop_name: barbershopName,
        phone,
        role: isMaster ? 'master' : 'barber',
        parent_admin_id: parentAdminId,
        referral_code: referralCode,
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
      const uid = data.user.id;
      const ownRefCode = isMaster
        ? 'MASTER'
        : uid.replace(/-/g, '').slice(0, 8).toUpperCase();
      const slug = `${slugify(barbershopName)}-${uid.replace(/-/g, '').slice(0, 5)}`;

      await Promise.all([
        supabaseAdmin.from('profiles').upsert(
          {
            id: uid,
            email,
            barbershop_name: barbershopName,
            slug,
            phone,
            role: isMaster ? 'master' : 'barber',
            parent_admin_id: isMaster ? null : parentAdminId,
            referral_code: ownRefCode,
            is_suspended: false,
            default_slot_minutes: 30,
          },
          { onConflict: 'id' }
        ),
        supabaseAdmin.from('subscriptions').upsert(
          {
            user_id: uid,
            email,
            status: isMaster ? 'active' : 'trial',
            trial_ends_at: isMaster
              ? new Date(Date.now() + 100 * 365 * 86400_000).toISOString()
              : new Date(Date.now() + 3 * 86400_000).toISOString(),
            paid_at: isMaster ? new Date().toISOString() : null,
            amount_paid: isMaster ? 0 : null,
            collector_admin_id: isMaster ? null : parentAdminId,
          },
          { onConflict: 'user_id' }
        ),
      ]);
    }

    return sendJson(res, 200, {
      ok: true,
      userId: data.user?.id || null,
      parentAdminId,
    });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro ao cadastrar usuário.',
    });
  }
}
