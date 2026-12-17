import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEFAULT_SUBSCRIPTION_PRICE_BRL,
  MASTER_EMAIL,
  MIN_ADMIN_SUBSCRIPTION_PRICE_BRL,
  computeNext30DaysISO,
  createSupabaseAdmin,
  getPlatformSettings,
  getRequestOrigin,
  getServerConfig,
  isMasterEmail,
  readJsonBody,
  sendJson,
  verifySupabaseCaller,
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

function isSubActiveNow(sub: Record<string, unknown> | undefined): boolean {
  if (!sub || sub.status !== 'active') return false;
  if (!sub.subscription_expires_at) return true;
  const ts = Date.parse(String(sub.subscription_expires_at));
  return Number.isFinite(ts) && ts > Date.now();
}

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

    const callerEmail = (caller.email || '').trim().toLowerCase();
    const isCallerMaster = isMasterEmail(callerEmail);

    const { data: callerProfileRaw } = await supabaseAdmin
      .from('profiles')
      .select(
        'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, mp_user_id, mp_token_expires_at, barber_subscription_price, split_fee_amount, custom_subscription_price, created_at'
      )
      .eq('id', caller.id)
      .maybeSingle();

    if (isCallerMaster && callerProfileRaw && callerProfileRaw.role !== 'master') {
      await supabaseAdmin
        .from('profiles')
        .update({
          role: 'master',
          is_suspended: false,
          referral_code: callerProfileRaw.referral_code || 'MASTER',
        })
        .eq('id', caller.id);
    }

    const callerRole: 'master' | 'admin' | 'barber' = isCallerMaster
      ? 'master'
      : callerProfileRaw?.role === 'admin'
        ? 'admin'
        : 'barber';

    if (callerRole === 'barber') {
      return sendJson(res, 403, {
        error: 'Acesso restrito a parceiros Admin e ao Master.',
      });
    }

    if (callerRole === 'admin' && callerProfileRaw?.is_suspended) {
      return sendJson(res, 403, {
        error:
          'Sua conta de Parceiro Admin está suspensa no momento. Entre em contato com o administrador Master.',
      });
    }

    const platformSettings = await getPlatformSettings(supabaseAdmin);

    // ========================================================================
    // GET: Listagens, Monitoramento Ao Vivo e Inspeção de Conta
    // ========================================================================
    if (req.method === 'GET') {
      const origin = getRequestOrigin(req) || 'https://barbeariaapp-nine.vercel.app';
      const reqUrl = new URL(req.url || '/', origin);
      const isLiveFeed = reqUrl.searchParams.get('live') === '1';
      const inspectUserId = (reqUrl.searchParams.get('inspectUserId') || '').trim();

      // 1) Inspecionar conta específica ao vivo (Master: qualquer; Admin: sua carteira)
      if (inspectUserId) {
        const { data: targetProf } = await supabaseAdmin
          .from('profiles')
          .select(
            'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, barber_subscription_price, default_slot_minutes, created_at'
          )
          .eq('id', inspectUserId)
          .maybeSingle();

        if (!targetProf) {
          return sendJson(res, 404, { error: 'Conta não encontrada.' });
        }

        if (
          callerRole === 'admin' &&
          targetProf.parent_admin_id !== caller.id
        ) {
          return sendJson(res, 403, {
            error: 'Você só pode acompanhar contas da sua própria carteira.',
          });
        }

        const [whRes, srvRes, cliRes, aptRes] = await Promise.all([
          supabaseAdmin
            .from('working_hours')
            .select('*')
            .eq('barber_id', inspectUserId)
            .order('day_of_week', { ascending: true }),
          supabaseAdmin
            .from('services')
            .select('*')
            .eq('barber_id', inspectUserId)
            .order('created_at', { ascending: true }),
          supabaseAdmin
            .from('clients')
            .select('*')
            .eq('barber_id', inspectUserId)
            .order('name', { ascending: true }),
          supabaseAdmin
            .from('appointments')
            .select('*, service:services(*)')
            .eq('barber_id', inspectUserId)
            .order('appointment_date', { ascending: true })
            .order('start_time', { ascending: true }),
        ]);

        return sendJson(res, 200, {
          inspect: {
            profile: targetProf,
            workingHours: whRes.data || [],
            services: srvRes.data || [],
            clients: cliRes.data || [],
            appointments: aptRes.data || [],
          },
        });
      }

      // 2) Feed Ao Vivo de agendamentos (Master: global; Admin: apenas carteira)
      if (isLiveFeed) {
        const [profilesRes, servicesRes] = await Promise.all([
          supabaseAdmin
            .from('profiles')
            .select('id, email, barbershop_name, slug, role, parent_admin_id'),
          supabaseAdmin.from('services').select('id, name, price'),
        ]);

        const profList = (profilesRes.data || []) as Array<Record<string, unknown>>;
        const profMap = new Map<string, Record<string, unknown>>(
          profList.map((p) => [String(p.id), p])
        );
        const srvMap = new Map<string, Record<string, unknown>>(
          (servicesRes.data || []).map((s) => [String(s.id), s as Record<string, unknown>])
        );

        let allowedBarberIds: string[] | null = null;
        if (callerRole === 'admin') {
          allowedBarberIds = profList
            .filter((p) => String(p.parent_admin_id || '') === caller.id)
            .map((p) => String(p.id));
          if (allowedBarberIds.length === 0) {
            return sendJson(res, 200, {
              appointments: [],
              serverTime: new Date().toISOString(),
            });
          }
        }

        let aptQuery = supabaseAdmin
          .from('appointments')
          .select(
            'id, barber_id, service_id, client_name, client_phone, appointment_date, start_time, end_time, status, notes, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(50);

        if (allowedBarberIds) {
          aptQuery = aptQuery.in('barber_id', allowedBarberIds);
        }

        const aptsRes = await aptQuery;
        if (aptsRes.error) {
          return sendJson(res, 500, { error: aptsRes.error.message });
        }

        const appointments = (aptsRes.data || []).map((a) => {
          const prof = profMap.get(String(a.barber_id));
          const parentId = prof?.parent_admin_id ? String(prof.parent_admin_id) : null;
          const parentProf = parentId ? profMap.get(parentId) : undefined;
          const isPartnerOrigin = parentProf && parentProf.role === 'admin';
          const originLabel = isPartnerOrigin
            ? `Vendido por: ${String(parentProf.barbershop_name || parentProf.email)}`
            : 'Venda Direta Master';

          const srv = a.service_id ? srvMap.get(String(a.service_id)) : undefined;
          return {
            id: String(a.id),
            barber_id: String(a.barber_id),
            barber_email: String(prof?.email || ''),
            barbershop_name: String(prof?.barbershop_name || 'Barbearia'),
            origin_label: originLabel,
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

      // 3) Listagem principal de Admins e Barbeiros (NUNCA seleciona mp_oauth_credentials)
      const [usersRes, subsRes, profilesRes] = await Promise.all([
        supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 500 }),
        supabaseAdmin.from('subscriptions').select('*'),
        supabaseAdmin
          .from('profiles')
          .select(
            'id, email, barbershop_name, slug, phone, role, parent_admin_id, referral_code, is_suspended, mp_connected, mp_user_id, mp_token_expires_at, barber_subscription_price, split_fee_amount, custom_subscription_price, created_at'
          ),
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
      const profileList = (profilesRes.data || []) as Array<Record<string, unknown>>;
      const profileMap = new Map<string, Record<string, unknown>>(
        profileList.map((p) => [String(p.id), p])
      );

      const { mpClientId, mpRedirectUri } = getServerConfig();
      const effectiveRedirect = mpRedirectUri || `${origin}/api/mp/callback`;
      const mpOAuthUrl = mpClientId
        ? `https://auth.mercadopago.com/authorization?client_id=${encodeURIComponent(
            mpClientId
          )}&response_type=code&platform_id=mp&state=${encodeURIComponent(
            caller.id
          )}&redirect_uri=${encodeURIComponent(effectiveRedirect)}`
        : null;

      const allAuthUsers = usersRes.data.users || [];

      const allRecords = allAuthUsers.map((u) => {
        const sub = subMap.get(u.id);
        const prof = profileMap.get(u.id);
        const email = (u.email || '').toLowerCase();
        const isMasterUser = isMasterEmail(email) || prof?.role === 'master';
        const role: 'master' | 'admin' | 'barber' = isMasterUser
          ? 'master'
          : prof?.role === 'admin'
            ? 'admin'
            : 'barber';
        const parentAdminId = prof?.parent_admin_id ? String(prof.parent_admin_id) : null;
        const parentProf = parentAdminId ? profileMap.get(parentAdminId) : undefined;
        const soldByAdmin = parentProf && parentProf.role === 'admin';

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
          phone: prof?.phone ? String(prof.phone) : '',
          slug: prof?.slug ? String(prof.slug) : '',
          created_at: u.created_at,
          is_admin: role === 'master' || role === 'admin',
          role,
          parent_admin_id: parentAdminId,
          parent_admin_name: soldByAdmin
            ? String(parentProf.barbershop_name || parentProf.email || 'Admin')
            : 'Master',
          parent_admin_email: soldByAdmin ? String(parentProf.email || '') : MASTER_EMAIL,
          origin_label:
            role === 'barber'
              ? soldByAdmin
                ? `Vendido por: ${String(parentProf.barbershop_name || parentProf.email)}`
                : 'Venda Direta Master'
              : role === 'admin'
                ? 'Parceiro Revendedor'
                : 'Master',
          referral_code: prof?.referral_code ? String(prof.referral_code) : '',
          is_suspended: Boolean(prof?.is_suspended),
          mp_connected: Boolean(prof?.mp_connected),
          mp_user_id: prof?.mp_user_id ? String(prof.mp_user_id) : null,
          barber_subscription_price:
            prof?.barber_subscription_price !== undefined
              ? Number(prof.barber_subscription_price)
              : DEFAULT_SUBSCRIPTION_PRICE_BRL,
          custom_subscription_price:
            prof?.custom_subscription_price !== undefined &&
            prof?.custom_subscription_price !== null
              ? Number(prof.custom_subscription_price)
              : null,
          status: (isMasterUser
            ? 'active'
            : (sub?.status as string | undefined) || 'expired') as
            | 'active'
            | 'trial'
            | 'expired',
          trial_ends_at: (sub?.trial_ends_at as string | undefined) || null,
          paid_at: (sub?.paid_at as string | undefined) || null,
          subscription_expires_at:
            (sub?.subscription_expires_at as string | undefined) || null,
          amount_paid:
            sub?.amount_paid !== undefined && sub?.amount_paid !== null
              ? Number(sub.amount_paid)
              : null,
          is_split_payment: Boolean(sub?.is_split_payment),
          split_fee_amount:
            role === 'admin'
              ? prof?.split_fee_amount !== undefined && prof?.split_fee_amount !== null
                ? Number(prof.split_fee_amount)
                : platformSettings.split_fee_amount
              : sub?.split_fee_amount !== undefined
                ? Number(sub.split_fee_amount)
                : 0,
        };
      });

      const barbersAll = allRecords
        .filter((r) => r.role === 'barber')
        .sort((a, b) => b.created_at.localeCompare(a.created_at));

      if (callerRole === 'master') {
        const admins = allRecords
          .filter((r) => r.role === 'admin')
          .map((adm) => {
            const portfolio = barbersAll.filter((b) => b.parent_admin_id === adm.user_id);
            const activeCount = portfolio.filter((b) =>
              isSubActiveNow(subMap.get(b.user_id))
            ).length;
            return {
              ...adm,
              barbers_count: portfolio.length,
              active_barbers_count: activeCount,
            };
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at));

        const directBarbers = barbersAll.filter((b) => {
          const parent = b.parent_admin_id ? profileMap.get(b.parent_admin_id) : undefined;
          return !parent || parent.role !== 'admin';
        });
        const partnerBarbers = barbersAll.filter((b) => {
          const parent = b.parent_admin_id ? profileMap.get(b.parent_admin_id) : undefined;
          return parent && parent.role === 'admin';
        });

        const activeDirectCount = directBarbers.filter((b) =>
          isSubActiveNow(subMap.get(b.user_id))
        ).length;
        const activePartnerCount = partnerBarbers.filter((b) =>
          isSubActiveNow(subMap.get(b.user_id))
        ).length;

        const estimatedSplitRevenue = admins.reduce(
          (acc, adm) =>
            acc +
            (adm.active_barbers_count ?? 0) *
              Number(adm.split_fee_amount ?? platformSettings.split_fee_amount),
          0
        );

        const allNonMasterUsers = allRecords
          .filter((r) => r.role !== 'master' && !isMasterEmail(r.email))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));

        return sendJson(res, 200, {
          callerRole: 'master',
          callerProfile: callerProfileRaw,
          platformSettings,
          mpOAuthUrl,
          admins,
          users: allNonMasterUsers,
          metrics: {
            totalAdmins: admins.length,
            activeAdmins: admins.filter((a) => !a.is_suspended).length,
            connectedAdmins: admins.filter((a) => a.mp_connected).length,
            totalBarbers: barbersAll.length,
            directBarbers: directBarbers.length,
            partnerBarbers: partnerBarbers.length,
            activeDirectCount,
            activePartnerCount,
            estimatedSplitRevenue: Number(estimatedSplitRevenue.toFixed(2)),
            estimatedDirectRevenue:
              activeDirectCount * platformSettings.master_subscription_price,
          },
        });
      }

      // Escopo isolado do Parceiro Admin (apenas sua carteira)
      const myBarbers = barbersAll.filter((b) => b.parent_admin_id === caller.id);
      const myActiveBarbers = myBarbers.filter((b) =>
        isSubActiveNow(subMap.get(b.user_id))
      );
      const myPrice =
        callerProfileRaw?.barber_subscription_price !== undefined
          ? Number(callerProfileRaw.barber_subscription_price)
          : DEFAULT_SUBSCRIPTION_PRICE_BRL;
      const estimatedGrossRevenue = myActiveBarbers.reduce((acc, b) => {
        const barberCharge = Number(b.custom_subscription_price || myPrice);
        return acc + Math.max(0, barberCharge);
      }, 0);

      // Nunca expõe o valor de split_fee_amount para contas Admin (somente Master vê)
      const safeCallerProfileForAdmin = callerProfileRaw
        ? { ...callerProfileRaw, split_fee_amount: undefined }
        : null;
      const safeUsersForAdmin = myBarbers.map((b) => ({
        ...b,
        split_fee_amount: 0,
      }));

      return sendJson(res, 200, {
        callerRole: 'admin',
        callerProfile: safeCallerProfileForAdmin,
        platformSettings: {
          ...platformSettings,
          split_fee_amount: 0,
        },
        mpOAuthUrl,
        admins: [],
        users: safeUsersForAdmin,
        metrics: {
          totalBarbers: myBarbers.length,
          activeBarbers: myActiveBarbers.length,
          estimatedGrossRevenue: Number(estimatedGrossRevenue.toFixed(2)),
        },
      });
    }

    // ========================================================================
    // POST: Ações de Gestão Master e Admin
    // ========================================================================
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = typeof body.action === 'string' ? body.action : '';

      // 1) Configurações Globais de Split e Preço Direto Master (somente Master)
      if (action === 'update_platform_settings') {
        if (callerRole !== 'master' || !isMasterEmail(callerEmail)) {
          return sendJson(res, 403, { error: 'Apenas o Master pode alterar as configurações globais.' });
        }
        const splitFee =
          body.split_fee_amount !== undefined
            ? Math.max(0, Number(body.split_fee_amount))
            : platformSettings.split_fee_amount;
        const masterPrice =
          body.master_subscription_price !== undefined
            ? Math.max(1, Number(body.master_subscription_price))
            : platformSettings.master_subscription_price;

        if (!Number.isFinite(splitFee) || !Number.isFinite(masterPrice) || masterPrice < 1) {
          return sendJson(res, 400, { error: 'Valores inválidos.' });
        }

        const { data: saved, error: saveErr } = await supabaseAdmin
          .from('platform_settings')
          .upsert(
            {
              id: 'global',
              split_fee_amount: Number(splitFee.toFixed(2)),
              master_subscription_price: Number(masterPrice.toFixed(2)),
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'id' }
          )
          .select()
          .single();

        if (saveErr) return sendJson(res, 500, { error: saveErr.message });
        return sendJson(res, 200, { ok: true, platformSettings: saved });
      }

      // 2) Admin atualiza o próprio preço padrão de mensalidade para seus barbeiros
      if (action === 'update_my_price') {
        const mySplitFee =
          callerProfileRaw?.split_fee_amount !== undefined &&
          callerProfileRaw?.split_fee_amount !== null
            ? Number(callerProfileRaw.split_fee_amount)
            : platformSettings.split_fee_amount;
        const minPrice = Number((mySplitFee + 5).toFixed(2));
        const nextPrice = Number(body.barber_subscription_price);
        if (!Number.isFinite(nextPrice) || nextPrice < minPrice) {
          return sendJson(res, 400, {
            error:
              'Valor abaixo do mínimo operacional para cobrir o valor combinado com seu Master. Escolha um valor maior ou alinhe com seu Master.',
          });
        }

        const { error: upErr } = await supabaseAdmin
          .from('profiles')
          .update({ barber_subscription_price: Number(nextPrice.toFixed(2)) })
          .eq('id', caller.id);

        if (upErr) return sendJson(res, 500, { error: upErr.message });
        return sendJson(res, 200, { ok: true, barber_subscription_price: nextPrice });
      }

      // 2.5) Master define taxa individual de Split (split_fee_amount) no card de um Admin
      if (action === 'update_admin_split') {
        if (callerRole !== 'master' || !isMasterEmail(callerEmail)) {
          return sendJson(res, 403, {
            error: 'Apenas o Master (jonatan.jc1919@gmail.com) pode alterar o repasse individual de um Admin.',
          });
        }

        const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
        const nextSplitFee = Number(body.split_fee_amount);
        if (!targetUserId || !Number.isFinite(nextSplitFee) || nextSplitFee < 0) {
          return sendJson(res, 400, { error: 'Informe um valor de taxa válido (>= R$ 0,00).' });
        }

        const { data: targetAdmin } = await supabaseAdmin
          .from('profiles')
          .select('id, email, role, barber_subscription_price')
          .eq('id', targetUserId)
          .maybeSingle();

        if (!targetAdmin || targetAdmin.role !== 'admin') {
          return sendJson(res, 404, { error: 'Parceiro Admin não encontrado.' });
        }

        const roundedSplit = Number(nextSplitFee.toFixed(2));
        const { error: splitErr } = await supabaseAdmin
          .from('profiles')
          .update({ split_fee_amount: roundedSplit })
          .eq('id', targetUserId);

        if (splitErr) return sendJson(res, 500, { error: splitErr.message });
        return sendJson(res, 200, { ok: true, split_fee_amount: roundedSplit });
      }

      // 2.6) Master ou Admin define valor mensal individual de um Barbeiro (custom_subscription_price)
      if (action === 'update_barber_price') {
        const targetUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
        if (!targetUserId) {
          return sendJson(res, 400, { error: 'Usuário alvo não informado.' });
        }

        const { data: targetBarber } = await supabaseAdmin
          .from('profiles')
          .select('id, email, role, parent_admin_id')
          .eq('id', targetUserId)
          .maybeSingle();

        if (!targetBarber || isMasterEmail(String(targetBarber.email)) || targetBarber.role === 'master') {
          return sendJson(res, 404, { error: 'Barbearia alvo não encontrada.' });
        }

        if (callerRole === 'admin' && targetBarber.parent_admin_id !== caller.id) {
          return sendJson(res, 403, {
            error: 'Você só pode definir valores individuais para barbeiros da sua própria carteira.',
          });
        }

        const rawPrice = body.custom_subscription_price;
        let nextCustomPrice: number | null = null;

        if (rawPrice !== null && rawPrice !== undefined && rawPrice !== '') {
          const parsed = Number(rawPrice);
          if (!Number.isFinite(parsed) || parsed < 1) {
            return sendJson(res, 400, { error: 'Informe um valor mensal válido (>= R$ 1,00).' });
          }

          if (callerRole === 'admin') {
            const mySplitFee =
              callerProfileRaw?.split_fee_amount !== undefined &&
              callerProfileRaw?.split_fee_amount !== null
                ? Number(callerProfileRaw.split_fee_amount)
                : platformSettings.split_fee_amount;
            if (parsed <= mySplitFee) {
              return sendJson(res, 400, {
                error:
                  'O valor deste barbeiro precisa ser maior que o valor combinado com seu Master. Escolha um valor maior ou alinhe com seu Master.',
              });
            }
          }
          nextCustomPrice = Number(parsed.toFixed(2));
        }

        const { error: priceErr } = await supabaseAdmin
          .from('profiles')
          .update({ custom_subscription_price: nextCustomPrice })
          .eq('id', targetUserId);

        if (priceErr) return sendJson(res, 500, { error: priceErr.message });
        return sendJson(res, 200, { ok: true, custom_subscription_price: nextCustomPrice });
      }

      // 3) Desconectar Mercado Pago (Admin ou Master)
      if (action === 'disconnect_mp') {
        await Promise.all([
          supabaseAdmin
            .from('mp_oauth_credentials')
            .delete()
            .eq('admin_id', caller.id),
          supabaseAdmin
            .from('profiles')
            .update({
              mp_connected: false,
              mp_user_id: null,
              mp_token_expires_at: null,
            })
            .eq('id', caller.id),
        ]);
        return sendJson(res, 200, { ok: true });
      }

      // 4) Criar novo Revendedor Admin (somente Master)
      if (action === 'create_admin') {
        if (callerRole !== 'master') {
          return sendJson(res, 403, { error: 'Apenas o Master pode criar revendedores Admin.' });
        }
        const email =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const name =
          typeof body.name === 'string' && body.name.trim()
            ? body.name.trim()
            : `Parceiro ${email.split('@')[0]}`;
        const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
        const price = Math.max(
          MIN_ADMIN_SUBSCRIPTION_PRICE_BRL,
          Number(body.barber_subscription_price) || DEFAULT_SUBSCRIPTION_PRICE_BRL
        );

        if (!email || !email.includes('@')) {
          return sendJson(res, 400, { error: 'Informe um e-mail válido.' });
        }
        if (email === MASTER_EMAIL) {
          return sendJson(res, 400, { error: 'Este e-mail já é a conta Master.' });
        }
        if (password.length < 6) {
          return sendJson(res, 400, {
            error: 'A senha do Admin deve ter no mínimo 6 caracteres.',
          });
        }

        const { data: created, error: createErr } =
          await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
              barbershop_name: name,
              phone,
              role: 'admin',
              parent_admin_id: caller.id,
            },
          });

        if (createErr || !created.user) {
          return sendJson(res, 400, {
            error: createErr?.message || 'Erro ao criar conta Admin.',
          });
        }

        const uid = created.user.id;
        const refCode = `ADM${uid.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
        const slug = `${slugify(name)}-${uid.replace(/-/g, '').slice(0, 5)}`;

        await Promise.all([
          supabaseAdmin.from('profiles').upsert(
            {
              id: uid,
              email,
              barbershop_name: name,
              slug,
              phone,
              role: 'admin',
              parent_admin_id: caller.id,
              referral_code: refCode,
              is_suspended: false,
              barber_subscription_price: Number(price.toFixed(2)),
              default_slot_minutes: 30,
            },
            { onConflict: 'id' }
          ),
          supabaseAdmin.from('subscriptions').upsert(
            {
              user_id: uid,
              email,
              status: 'active',
              trial_ends_at: new Date(Date.now() + 100 * 365 * 86400_000).toISOString(),
              paid_at: new Date().toISOString(),
              amount_paid: 0,
            },
            { onConflict: 'user_id' }
          ),
        ]);

        return sendJson(res, 200, { ok: true, userId: uid, referral_code: refCode });
      }

      // 4.5) Ativar/Desativar Admin em e-mail cadastrado (SOMENTE Master)
      if (action === 'toggle_admin_role') {
        if (callerRole !== 'master' || !isMasterEmail(callerEmail)) {
          return sendJson(res, 403, {
            error: 'Apenas o usuário Master (jonatan.jc1919@gmail.com) pode transformar usuários em Admin.',
          });
        }

        const targetEmail =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const targetUserId =
          typeof body.userId === 'string' ? body.userId.trim() : '';

        if (isMasterEmail(targetEmail)) {
          return sendJson(res, 400, {
            error: 'Não é permitido alterar a role da conta Master (jonatan.jc1919@gmail.com).',
          });
        }

        const { data: targetProf } = targetUserId
          ? await supabaseAdmin
              .from('profiles')
              .select('id, email, role, referral_code, barber_subscription_price')
              .eq('id', targetUserId)
              .maybeSingle()
          : await supabaseAdmin
              .from('profiles')
              .select('id, email, role, referral_code, barber_subscription_price')
              .ilike('email', targetEmail)
              .maybeSingle();

        if (!targetProf) {
          return sendJson(res, 404, { error: 'Usuário não encontrado.' });
        }

        const resolvedTargetEmail = String(targetProf.email || targetEmail).trim().toLowerCase();
        if (
          isMasterEmail(resolvedTargetEmail) ||
          targetProf.id === caller.id ||
          targetProf.role === 'master'
        ) {
          return sendJson(res, 400, {
            error: 'Não é permitido alterar a role da conta Master (jonatan.jc1919@gmail.com).',
          });
        }

        const nextRole: 'admin' | 'barber' =
          typeof body.makeAdmin === 'boolean'
            ? body.makeAdmin
              ? 'admin'
              : 'barber'
            : targetProf.role === 'admin'
              ? 'barber'
              : 'admin';

        const updatePatch: Record<string, unknown> = {
          role: nextRole,
          is_suspended: false,
        };

        if (nextRole === 'admin') {
          if (!targetProf.referral_code) {
            updatePatch.referral_code = `ADM${String(targetProf.id)
              .replace(/-/g, '')
              .slice(0, 6)
              .toUpperCase()}`;
          }
          if (!targetProf.barber_subscription_price) {
            updatePatch.barber_subscription_price = DEFAULT_SUBSCRIPTION_PRICE_BRL;
          }
        }

        const { error: roleErr } = await supabaseAdmin
          .from('profiles')
          .update(updatePatch)
          .eq('id', targetProf.id);

        if (roleErr) {
          return sendJson(res, 500, { error: roleErr.message });
        }

        return sendJson(res, 200, {
          ok: true,
          userId: targetProf.id,
          email: resolvedTargetEmail,
          role: nextRole,
        });
      }

      // 5) Editar, Suspender/Ativar ou Excluir Admin (somente Master)
      if (
        action === 'update_admin' ||
        action === 'toggle_suspend_admin' ||
        action === 'delete_admin'
      ) {
        if (callerRole !== 'master') {
          return sendJson(res, 403, { error: 'Apenas o Master pode gerenciar Admins.' });
        }
        const targetEmail =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const targetUserId =
          typeof body.userId === 'string' ? body.userId.trim() : '';

        const { data: targetProf } = targetUserId
          ? await supabaseAdmin
              .from('profiles')
              .select('*')
              .eq('id', targetUserId)
              .maybeSingle()
          : await supabaseAdmin
              .from('profiles')
              .select('*')
              .ilike('email', targetEmail)
              .maybeSingle();

        if (!targetProf) {
          return sendJson(res, 404, { error: 'Parceiro Admin não encontrado.' });
        }
        if (isMasterEmail(String(targetProf.email)) || targetProf.id === caller.id) {
          return sendJson(res, 400, { error: 'Não é possível alterar a conta Master.' });
        }

        if (action === 'toggle_suspend_admin') {
          const nextSuspended =
            typeof body.suspended === 'boolean'
              ? body.suspended
              : !targetProf.is_suspended;
          const { error: suspErr } = await supabaseAdmin
            .from('profiles')
            .update({ is_suspended: nextSuspended })
            .eq('id', targetProf.id);
          if (suspErr) return sendJson(res, 500, { error: suspErr.message });
          return sendJson(res, 200, { ok: true, is_suspended: nextSuspended });
        }

        if (action === 'update_admin') {
          const patch: Record<string, unknown> = {};
          if (typeof body.name === 'string' && body.name.trim()) {
            patch.barbershop_name = body.name.trim();
          }
          if (typeof body.phone === 'string') {
            patch.phone = body.phone.trim();
          }
          if (body.barber_subscription_price !== undefined) {
            const targetSplit =
              body.split_fee_amount !== undefined
                ? Math.max(0, Number(body.split_fee_amount))
                : Number(targetProf.split_fee_amount ?? platformSettings.split_fee_amount);
            const p = Math.max(
              targetSplit + 5,
              Number(body.barber_subscription_price) || DEFAULT_SUBSCRIPTION_PRICE_BRL
            );
            patch.barber_subscription_price = Number(p.toFixed(2));
          }
          if (body.split_fee_amount !== undefined) {
            const sf = Math.max(0, Number(body.split_fee_amount));
            if (Number.isFinite(sf)) {
              patch.split_fee_amount = Number(sf.toFixed(2));
            }
          }
          if (body.role === 'admin' || body.role === 'barber') {
            patch.role = body.role;
          }
          const { error: upErr } = await supabaseAdmin
            .from('profiles')
            .update(patch)
            .eq('id', targetProf.id);
          if (upErr) return sendJson(res, 500, { error: upErr.message });
          return sendJson(res, 200, { ok: true });
        }

        // delete_admin: antes de excluir o Admin, reatribui barbeiros ativos ao Master para não interromper ninguém
        await Promise.all([
          supabaseAdmin
            .from('profiles')
            .update({ parent_admin_id: caller.id })
            .eq('parent_admin_id', targetProf.id),
          supabaseAdmin
            .from('subscriptions')
            .update({ collector_admin_id: null })
            .eq('collector_admin_id', targetProf.id),
        ]);

        const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(
          String(targetProf.id)
        );
        if (delErr) return sendJson(res, 500, { error: delErr.message });
        return sendJson(res, 200, { ok: true });
      }

      // 6) Cadastro rápido de Barbeiro pelo Master (venda direta) ou pelo Admin (carteira)
      if (action === 'create_barber') {
        const email =
          typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const barbershopName =
          typeof body.name === 'string' && body.name.trim()
            ? body.name.trim()
            : `Barbearia ${email.split('@')[0]}`;
        const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
        const initialPlan = body.initialPlan === 'active_30d' ? 'active_30d' : 'trial';
        const trialDays = Math.min(365, Math.max(1, Number(body.days) || 3));

        if (!email || !email.includes('@')) {
          return sendJson(res, 400, { error: 'Informe um e-mail válido.' });
        }
        if (password.length < 6) {
          return sendJson(res, 400, { error: 'Senha mínima de 6 caracteres.' });
        }

        const { data: created, error: createErr } =
          await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
              barbershop_name: barbershopName,
              phone,
              role: 'barber',
              parent_admin_id: caller.id,
            },
          });

        if (createErr || !created.user) {
          return sendJson(res, 400, {
            error: createErr?.message || 'Erro ao cadastrar barbearia.',
          });
        }

        const uid = created.user.id;
        const slug = `${slugify(barbershopName)}-${uid.replace(/-/g, '').slice(0, 5)}`;
        const refCode = uid.replace(/-/g, '').slice(0, 8).toUpperCase();
        const subPrice =
          callerRole === 'admin'
            ? Number(callerProfileRaw?.barber_subscription_price || DEFAULT_SUBSCRIPTION_PRICE_BRL)
            : platformSettings.master_subscription_price;

        await Promise.all([
          supabaseAdmin.from('profiles').upsert(
            {
              id: uid,
              email,
              barbershop_name: barbershopName,
              slug,
              phone,
              role: 'barber',
              parent_admin_id: caller.id,
              referral_code: refCode,
              default_slot_minutes: 30,
            },
            { onConflict: 'id' }
          ),
          supabaseAdmin.from('subscriptions').upsert(
            initialPlan === 'active_30d'
              ? {
                  user_id: uid,
                  email,
                  status: 'active',
                  paid_at: new Date().toISOString(),
                  subscription_expires_at: computeNext30DaysISO(),
                  amount_paid: subPrice,
                  collector_admin_id: callerRole === 'admin' ? caller.id : null,
                }
              : {
                  user_id: uid,
                  email,
                  status: 'trial',
                  trial_ends_at: new Date(Date.now() + trialDays * 86400_000).toISOString(),
                  collector_admin_id: callerRole === 'admin' ? caller.id : null,
                },
            { onConflict: 'user_id' }
          ),
        ]);

        return sendJson(res, 200, { ok: true, userId: uid });
      }

      // 7) Ações em barbeiros existentes (grant_trial, activate, revoke, delete)
      const targetEmail =
        typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const days = Math.min(365, Math.max(1, Number(body.days) || 3));

      if (!targetEmail || !targetEmail.includes('@')) {
        return sendJson(res, 400, {
          error: 'Informe o e-mail cadastrado válido.',
        });
      }

      if (isMasterEmail(targetEmail)) {
        return sendJson(res, 400, {
          error: 'O administrador Master já possui acesso definitivo.',
        });
      }

      const usersRes = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 500,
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
            'E-mail não encontrado entre os usuários cadastrados. O usuário deve se cadastrar primeiro.',
        });
      }

      const { data: targetProfile } = await supabaseAdmin
        .from('profiles')
        .select('id, role, parent_admin_id')
        .eq('id', targetUser.id)
        .maybeSingle();

      // Isolamento estrito de carteira para Admin
      if (callerRole === 'admin') {
        if (
          !targetProfile ||
          targetProfile.role !== 'barber' ||
          targetProfile.parent_admin_id !== caller.id
        ) {
          return sendJson(res, 403, {
            error:
              'Você só tem permissão para gerenciar barbeiros vinculados à sua própria carteira.',
          });
        }
      }

      if (action === 'delete') {
        if (targetUser.id === caller.id) {
          return sendJson(res, 400, {
            error: 'Não é possível excluir a própria conta.',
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
        const expectedPrice =
          targetProfile?.parent_admin_id &&
          targetProfile.parent_admin_id !== caller.id
            ? DEFAULT_SUBSCRIPTION_PRICE_BRL
            : callerRole === 'admin'
              ? Number(callerProfileRaw?.barber_subscription_price || DEFAULT_SUBSCRIPTION_PRICE_BRL)
              : platformSettings.master_subscription_price;

        upsertPayload = {
          user_id: targetUser.id,
          email: targetUser.email || targetEmail,
          status: 'active',
          paid_at: new Date(now).toISOString(),
          subscription_expires_at: computeNext30DaysISO(),
          amount_paid: expectedPrice,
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
