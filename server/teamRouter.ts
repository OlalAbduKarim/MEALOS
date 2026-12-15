import express from 'express';
import crypto from 'crypto';
import { createServiceRoleSupabaseClient, createUserScopedSupabaseClient } from './supabaseAuth';

const ALLOWED_TEAM_ROLES = new Set([
  'org_admin',
  'project_manager',
  'meal_officer',
  'reviewer',
  'enumerator',
  'analyst',
  'viewer'
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface CallerAuthContext {
  userId: string;
  email: string;
  role: string;
  organisationId: string;
  jwt: string;
}

async function authenticateAdminCaller(req: express.Request): Promise<CallerAuthContext> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    const err: any = new Error('Missing Authorization Bearer token. Please sign in again.');
    err.status = 401;
    throw err;
  }

  const jwt = match[1].trim();
  const userClient = createUserScopedSupabaseClient(jwt);
  const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    const err: any = new Error('Invalid or expired session token. Please sign in again.');
    err.status = 401;
    throw err;
  }

  const { data: profile, error: profErr } = await userClient
    .from('user_profiles')
    .select('id, email, role, organisation_id')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profErr || !profile?.organisation_id) {
    const err: any = new Error('Your organisation profile could not be verified.');
    err.status = 403;
    throw err;
  }

  if (profile.role !== 'org_admin' && profile.role !== 'platform_admin') {
    const err: any = new Error('Only Organisation Administrators can manage team accounts.');
    err.status = 403;
    throw err;
  }

  return {
    userId: userData.user.id,
    email: userData.user.email || profile.email || '',
    role: profile.role,
    organisationId: String(profile.organisation_id),
    jwt
  };
}

function generateSecureTemporaryPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
  const bytes = crypto.randomBytes(14);
  let out = '';
  for (let i = 0; i < 14; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function createTeamRouter(): express.Router {
  const router = express.Router();

  router.get('/status', async (req, res) => {
    try {
      await authenticateAdminCaller(req);
      const serviceClient = createServiceRoleSupabaseClient();
      return res.json({
        serviceRoleConfigured: Boolean(serviceClient)
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Status check failed.' });
    }
  });

  router.post('/invite', async (req, res) => {
    try {
      const caller = await authenticateAdminCaller(req);
      const serviceClient = createServiceRoleSupabaseClient();
      if (!serviceClient) {
        return res.status(503).json({
          code: 'SERVICE_ROLE_MISSING',
          error:
            'Real team login creation requires SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets. Add your Supabase Service Role Key and restart the server so new teammates receive instant verified logins.'
        });
      }

      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const rawRole = typeof req.body?.role === 'string' ? req.body.role.trim() : 'enumerator';
      const requestedPassword = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!rawName || rawName.length < 2) {
        return res.status(400).json({ error: 'Team member full name is required.' });
      }
      if (!rawEmail || !EMAIL_REGEX.test(rawEmail)) {
        return res.status(400).json({ error: 'A valid institutional email address is required.' });
      }
      if (!ALLOWED_TEAM_ROLES.has(rawRole)) {
        return res.status(400).json({ error: 'Selected role is invalid.' });
      }
      if (requestedPassword && requestedPassword.length < 8) {
        return res.status(400).json({ error: 'Initial password must be at least 8 characters long.' });
      }

      const finalPassword = requestedPassword || generateSecureTemporaryPassword();

      // Fetch organisation name for clean metadata
      const { data: orgRow } = await serviceClient
        .from('organisations')
        .select('id, name')
        .eq('id', caller.organisationId)
        .maybeSingle();

      // Create the confirmed Supabase Auth login account
      const { data: created, error: createErr } = await serviceClient.auth.admin.createUser({
        email: rawEmail,
        password: finalPassword,
        email_confirm: true,
        user_metadata: {
          name: rawName,
          role: rawRole,
          organisation_id: caller.organisationId,
          organisation_name: orgRow?.name || ''
        }
      });

      if (createErr || !created?.user) {
        const msg = createErr?.message || 'Failed to create user login in Supabase Auth.';
        const isConflict = /already registered|already exists/i.test(msg);
        return res.status(isConflict ? 409 : 400).json({
          error: isConflict
            ? `An account with email "${rawEmail}" already exists in Supabase Auth.`
            : msg
        });
      }

      const newUserId = created.user.id;

      // Ensure user_profiles binds strictly to caller's organisation and chosen role
      // (overrides any handle_new_user default org_admin/solo org behavior)
      const { error: upsertErr } = await serviceClient.from('user_profiles').upsert({
        id: newUserId,
        organisation_id: caller.organisationId,
        email: rawEmail,
        name: rawName,
        role: rawRole,
        active_project_ids: []
      });

      if (upsertErr) {
        return res.status(500).json({ error: upsertErr.message });
      }

      // Clean up any spare auto-created organisation minted by DB signup trigger for this invited teammate
      await serviceClient
        .from('organisations')
        .delete()
        .eq('owner_user_id', newUserId)
        .neq('id', caller.organisationId);

      // Remove any legacy placeholder profile row with the same email & non-UUID id
      const { data: legacyRows } = await serviceClient
        .from('user_profiles')
        .select('id')
        .eq('organisation_id', caller.organisationId)
        .eq('email', rawEmail)
        .neq('id', newUserId);

      if (legacyRows && legacyRows.length > 0) {
        for (const lr of legacyRows) {
          await serviceClient.from('user_profiles').delete().eq('id', lr.id);
        }
      }

      return res.status(201).json({
        user: {
          id: newUserId,
          email: rawEmail,
          name: rawName,
          role: rawRole,
          organisationId: caller.organisationId,
          activeProjectIds: []
        },
        temporaryPassword: finalPassword
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        error: err?.message || 'Failed to provision team member account.'
      });
    }
  });

  router.patch('/member/:userId', async (req, res) => {
    try {
      const caller = await authenticateAdminCaller(req);
      const targetUserId = String(req.params.userId || '').trim();
      const nextRole = typeof req.body?.role === 'string' ? req.body.role.trim() : '';

      if (!targetUserId) {
        return res.status(400).json({ error: 'Target user ID is required.' });
      }
      if (!ALLOWED_TEAM_ROLES.has(nextRole)) {
        return res.status(400).json({ error: 'Invalid role selected.' });
      }
      if (targetUserId === caller.userId && nextRole !== 'org_admin' && nextRole !== 'platform_admin') {
        return res.status(400).json({ error: 'You cannot demote your own administrator role.' });
      }

      const client = createServiceRoleSupabaseClient() || createUserScopedSupabaseClient(caller.jwt);
      const { data, error } = await client
        .from('user_profiles')
        .update({ role: nextRole })
        .eq('id', targetUserId)
        .eq('organisation_id', caller.organisationId)
        .select('*')
        .maybeSingle();

      if (error) {
        return res.status(400).json({ error: error.message });
      }
      if (!data) {
        return res.status(404).json({ error: 'Team member not found in your organisation.' });
      }

      return res.json({
        user: {
          id: data.id,
          email: data.email,
          name: data.name,
          role: data.role,
          organisationId: data.organisation_id,
          activeProjectIds: data.active_project_ids || []
        }
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to update team role.' });
    }
  });

  router.delete('/member/:userId', async (req, res) => {
    try {
      const caller = await authenticateAdminCaller(req);
      const targetUserId = String(req.params.userId || '').trim();
      if (!targetUserId) {
        return res.status(400).json({ error: 'Target user ID is required.' });
      }
      if (targetUserId === caller.userId) {
        return res.status(400).json({ error: 'You cannot remove your own administrator account.' });
      }

      const serviceClient = createServiceRoleSupabaseClient();
      const client = serviceClient || createUserScopedSupabaseClient(caller.jwt);

      const { error: delProfileErr } = await client
        .from('user_profiles')
        .delete()
        .eq('id', targetUserId)
        .eq('organisation_id', caller.organisationId);

      if (delProfileErr) {
        return res.status(400).json({ error: delProfileErr.message });
      }

      // If service role is active and targetUserId is a UUID Auth account, remove Auth user cleanly
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId);
      if (serviceClient && isUuid) {
        await serviceClient.auth.admin.deleteUser(targetUserId).catch(() => {});
      }

      return res.json({ deleted: true });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to remove team member.' });
    }
  });

  return router;
}
