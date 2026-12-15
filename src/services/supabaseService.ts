import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config';
import { logger } from '../logger';

let supabase: SupabaseClient;

export function getSupabase(): SupabaseClient {
  if (!supabase) {
    if (!config.supabaseUrl || !config.supabaseKey) {
      logger.fatal('Missing SUPABASE_URL or SUPABASE_KEY in config');
      process.exit(1);
    }
    supabase = createClient(config.supabaseUrl, config.supabaseKey);
    logger.info('Supabase client initialized');
  }
  return supabase;
}

// Helper: returns the current client_id from the license config
function getCid(): string | null {
  try {
    return require('./licenseService').getClientId();
  } catch {
    return null;
  }
}

// Inject client_id into a single insert row or array of rows
function withClientId(value: any, cid: string): any {
  const inject = (row: any) => {
    if (row && typeof row === 'object' && row.client_id === undefined) {
      return { ...row, client_id: cid };
    }
    return row;
  };
  if (Array.isArray(value)) return value.map(inject);
  return inject(value);
}

// Client-scoped query wrapper — use instead of raw supabase.from()
// to automatically filter/scope by client_id (select/update/delete)
// and auto-inject client_id on insert/upsert.
export function q(table: string) {
  const cid = getCid();
  const from = getSupabase().from(table);
  if (!cid) return from as any;
  const _select = from.select.bind(from);
  const _update = from.update.bind(from);
  const _delete = from.delete.bind(from);
  const _insert = from.insert.bind(from);
  const _upsert = from.upsert.bind(from);
  from.select = (cols?: any, opts?: any) => _select(cols, opts).eq('client_id', cid) as any;
  from.update = (val?: any, opts?: any) => _update(val, opts).eq('client_id', cid) as any;
  from.delete = (opts?: any) => _delete(opts).eq('client_id', cid) as any;
  from.insert = (val: any, opts?: any) => _insert(withClientId(val, cid), opts) as any;
  from.upsert = (val: any, opts?: any) => _upsert(withClientId(val, cid), opts) as any;
  return from as any;
}

// PostgREST can cap a single response even when a table contains more rows.
// Use stable, paged queries for operations that must process a complete dataset.
export async function fetchAll<T = any>(buildQuery: () => any, pageSize = 1000): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await buildQuery().range(start, start + pageSize - 1);
    if (error) throw error;
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
