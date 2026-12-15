import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { getSupabase } from './supabaseService';
import { getClientId } from './licenseService';
import { config } from '../config';
import { Session } from '../types';

async function getUserLimit(): Promise<number | null> {
  const cid = getClientId();
  if (!cid) return null;
  const supabase = getSupabase();
  const { data } = await supabase.from('licenses').select('max_users').eq('id', cid).maybeSingle();
  return data?.max_users ?? null;
}

// Sessions are persisted in the `sessions` table (survives server restarts)
// instead of an in-memory Map. TTL comes from config (default 24h).
const SESSION_TTL_MS = config.sessionTtlMs || 24 * 60 * 60 * 1000;

function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export async function login(username: string, password: string): Promise<{ success: boolean; token?: string; user?: any; reason?: string }> {
  const supabase = getSupabase();
  const cid = getClientId();
  let query = supabase
    .from('users')
    .select('*')
    .eq('username', username);
  if (cid) query = query.eq('client_id', cid);
  const { data, error } = await query.maybeSingle();

  if (error || !data) return { success: false, reason: 'Invalid username or password' };
  if (!data.is_active) return { success: false, reason: 'Account is deactivated' };

  const match = await bcrypt.compare(password, data.password_hash);
  if (!match) return { success: false, reason: 'Invalid username or password' };

  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const { error: insertError } = await supabase.from('sessions').insert({
    client_id: cid || null,
    token,
    user_id: data.id,
    username: data.username,
    full_name: data.full_name || '',
    role: data.role,
    expires_at: expiresAt,
  });
  if (insertError) {
    return { success: false, reason: 'Failed to create session' };
  }

  return { success: true, token, user: { username: data.username, fullName: data.full_name, role: data.role } };
}

export async function register(username: string, password: string, fullName?: string): Promise<{ success: boolean; reason?: string }> {
  const supabase = getSupabase();
  const cid = getClientId();
  let query = supabase
    .from('users')
    .select('id')
    .eq('username', username);
  if (cid) query = query.eq('client_id', cid);
  const { data: existing } = await query.maybeSingle();

  if (existing) return { success: false, reason: 'Username already exists' };

  const maxUsers = await getUserLimit();
  if (maxUsers !== null) {
    let countQuery = supabase.from('users').select('id', { count: 'exact', head: true });
    if (cid) countQuery = countQuery.eq('client_id', cid);
    const { count } = await countQuery;
    if (count !== null && count >= maxUsers) {
      return { success: false, reason: 'User limit reached. Upgrade your license to add more users.' };
    }
  }

  const hash = await bcrypt.hash(password, 10);
  const { error } = await supabase.from('users').insert({
    client_id: cid || null, username, password_hash: hash, full_name: fullName || username, role: 'admin', is_active: true
  });

  if (error) return { success: false, reason: `Failed to create account: ${error.message}` };
  return { success: true };
}

export async function verifyToken(token: string): Promise<Session | null> {
  if (!token) return null;
  const supabase = getSupabase();
  const { data } = await supabase
    .from('sessions')
    .select('*')
    .eq('token', token)
    .maybeSingle();
  if (!data) return null;
  if (new Date(data.expires_at).getTime() < Date.now()) {
    await supabase.from('sessions').delete().eq('token', token);
    return null;
  }
  return {
    userId: data.user_id,
    username: data.username,
    fullName: data.full_name,
    role: data.role,
    createdAt: new Date(data.created_at).getTime(),
  };
}

export async function logout(token: string): Promise<void> {
  if (!token) return;
  const supabase = getSupabase();
  await supabase.from('sessions').delete().eq('token', token);
}

// Opportunistic cleanup of expired sessions (runs hourly)
setInterval(() => {
  try {
    if (!config.supabaseUrl) return;
    getSupabase()
      .from('sessions')
      .delete()
      .lt('expires_at', new Date().toISOString())
      .then(() => {}, () => {});
  } catch {
    // best-effort cleanup; ignore failures
  }
}, 60 * 60 * 1000).unref?.();
