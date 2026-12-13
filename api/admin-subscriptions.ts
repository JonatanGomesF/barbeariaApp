import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ACCESS_PRICE_BRL,
  ADMIN_EMAIL,
  computeNext30DaysISO,
  createSupabaseAdmin,
  readJsonBody,
  sendJson,
  verifySupabaseCaller,
} from './_shared.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
) {
  try {
    const supabaseAdmin = createSupabaseAdmin();
    let caller;
    try {
      caller = await verifySupabaseCaller(req, supabaseAdmin);
    } catch {
      return sendJson(res, 401, { error: 'Sessão inválida ou expirada.' });
    }

    if ((caller.email || '').toLowerCase() !== ADMIN_EMAIL) {
      return sendJson(res, 403, {
        error: 'Acesso restrito ao administrador.',
      });
    }

    if (req.method === 'GET') {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      const isLiveFeed = reqUrl.searchParams.get('live') === '1';

      if (isLiveFeed) {
        const [aptsRes, profilesRes, servicesRes] = await Promise.all([
          supabaseAdmin
            .from('appointments')
            .select(
              'id, barber_id, service_id, client_name, client_phone, appointment_date, start_time, end_time, status, notes, created_at'
            )
            .order('created_at', { ascending: false })
            .limit(50),
          supabaseAdmin.from('profiles').select('id, email, barbershop_name, slug'),
          supabaseAdmin.from('services').select('id, name, price'),
        ]);

        if (aptsRes.error) {
          return sendJson(res, 500, { error: aptsRes.error.message });
        }

        const profMap = new Map<string, Record<string, unknown>>(
          (profilesRes.data || []).map((p) => [String(p.id), p as Record<string, unknown>])
        );
        const srvMap = new Map<string, Record<string, unknown>>(
          (servicesRes.data || []).map((s) => [String(s.id), s as Record<string, unknown>])
        );

        const appointments = (aptsRes.data || []).map((a) => {
          const prof = profMap.get(String(a.barber_id));
          const srv = a.service_id ? srvMap.get(String(a.service_id)) : undefined;
          return {
            id: String(a.id),
            barber_id: String(a.barber_id),
            barber_email: String(prof?.email || ''),
            barbershop_name: String(prof?.barbershop_name || 'Barbearia'),
            client_name: String(a.client_name),
            client_phone: String(a.client_phone || ''),
            service_name: srv?.name ? String(srv.name) : 'Serviço personalizado',
            service_price: srv?.price !== undefined ? Number(srv.price) : null,
            appointment_date: String(a.appointment_date),
            start_time: String(a.start_time),
            end_time: String(a.end_time),
            status: String(a.status),
            notes: String(a.notes || ''),
            created_at: String(a.created_at),
          };
        });

        return sendJson(res, 200, {
          appointments,
          serverTime: new Date().toISOString(),
        });
      }

      const [usersRes, subsRes, profilesRes] = await Promise.all([
        supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }),
        supabaseAdmin.from('subscriptions').select('*'),
        supabaseAdmin.from('profiles').select('id, barbershop_name, phone, slug'),
      ]);

      if (usersRes.error) {
        return sendJson(res, 500, { error: usersRes.error.message });
      }
      if (subsRes.error) {
        return sendJson(res, 500, { error: subsRes.error.message });
      }

      const subMap = new Map<string, Record<string, unknown>>(
        (subsRes.data || []).map((s) => [String(s.user_id), s as Record<string, unknown>])
      );
      const profileMap = new Map<string, Record<string, unknown>>(
        (profilesRes.data || []).map((p) => [String(p.id), p as Record<string, unknown>])
      );

      const merged = (usersRes.data.users || [])
        .map((u) => {
          const sub = subMap.get(u.id);
          const prof = profileMap.get(u.id);
          const email = (u.email || '').toLowerCase();
          const isAdminUser = email === ADMIN_EMAIL;
          const displayName =
            (typeof prof?.barbershop_name === 'string' && prof.barbershop_name) ||
            (typeof u.user_metadata?.barbershop_name === 'string'
              ? u.user_metadata.barbershop_name
              : '') ||
            (typeof u.user_metadata?.display_name === 'string'
              ? u.user_metadata.display_name
              : '');

          return {
            user_id: u.id,
            email: u.email || '',
            display_name: displayName,
            created_at: u.created_at,
            is_admin: isAdminUser,
            status: isAdminUser
              ? 'active'
              : (sub?.status as string | undefined) || 'expired',
            trial_ends_at: (sub?.trial_ends_at as string | undefined) || null,
            paid_at: (sub?.paid_at as string | undefined) || null,
            subscription_expires_at:
              (sub?.subscription_expires_at as string | undefined) || null,
            amount_paid:
              sub?.amount_paid !== undefined && sub?.amount_paid !== null
                ? Number(sub.amount_paid)
                : null,
          };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));

      return sendJson(res, 200, { users: merged });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = typeof body.action === 'string' ? body.action : '';
      const targetEmail =
        typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const days = Math.min(365, Math.max(1, Number(body.days) || 3));

      if (!targetEmail || !targetEmail.includes('@')) {
        return sendJson(res, 400, {
          error: 'Informe um e-mail cadastrado válido.',
        });
      }

      if (targetEmail === ADMIN_EMAIL) {
        return sendJson(res, 400, {
          error: 'O administrador já possui acesso definitivo.',
        });
      }

      const usersRes = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      if (usersRes.error) {
        return sendJson(res, 500, { error: usersRes.error.message });
      }

      const targetUser = (usersRes.data.users || []).find(
        (u) => (u.email || '').toLowerCase() === targetEmail
      );

      if (!targetUser) {
        return sendJson(res, 404, {
          error:
            'E-mail não encontrado entre os usuários cadastrados. O usuário deve se cadastrar primeiro na tela de login.',
        });
      }

      if (action === 'delete') {
        if (targetUser.id === caller.id) {
          return sendJson(res, 400, {
            error: 'Não é possível excluir a própria conta administradora.',
          });
        }
        const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(
          targetUser.id
        );
        if (delErr) {
          return sendJson(res, 500, { error: delErr.message });
        }
        return sendJson(res, 200, { ok: true, deletedUserId: targetUser.id });
      }

      const now = Date.now();
      let upsertPayload: Record<string, unknown>;

      if (action === 'grant_trial') {
        upsertPayload = {
          user_id: targetUser.id,
          email: targetUser.email || targetEmail,
          status: 'trial',
          trial_ends_at: new Date(now + days * 86400_000).toISOString(),
          paid_at: null,
          subscription_expires_at: null,
          amount_paid: null,
        };
      } else if (action === 'activate') {
        upsertPayload = {
          user_id: targetUser.id,
          email: targetUser.email || targetEmail,
          status: 'active',
          paid_at: new Date(now).toISOString(),
          subscription_expires_at: computeNext30DaysISO(),
          amount_paid: ACCESS_PRICE_BRL,
        };
      } else if (action === 'revoke') {
        upsertPayload = {
          user_id: targetUser.id,
          email: targetUser.email || targetEmail,
          status: 'expired',
          trial_ends_at: new Date(now - 1000).toISOString(),
          paid_at: null,
          subscription_expires_at: null,
          amount_paid: null,
        };
      } else {
        return sendJson(res, 400, { error: 'Ação inválida.' });
      }

      const { data: savedSub, error: upsertErr } = await supabaseAdmin
        .from('subscriptions')
        .upsert(upsertPayload, { onConflict: 'user_id' })
        .select()
        .single();

      if (upsertErr) {
        return sendJson(res, 500, { error: upsertErr.message });
      }

      return sendJson(res, 200, { ok: true, subscription: savedSub });
    }

    return sendJson(res, 405, { error: 'Método não permitido.' });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Erro interno no painel admin.',
    });
  }
}
