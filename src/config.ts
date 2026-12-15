import fs from 'fs';
import path from 'path';
import os from 'os';

function loadEnv(): void {
  const candidates = [
    path.join(__dirname, '..', '.env'),
    path.join(process.cwd(), '.env'),
    path.join(os.homedir(), 'payrollhq.env'),
  ];
  try {
    const resPath = (process as any).resourcesPath;
    if (resPath) {
      candidates.unshift(path.join(resPath, '.env'));
      candidates.unshift(path.join(resPath, '..', '.env'));
    }
  } catch {}
  if (process.env.APP_DIR) candidates.unshift(path.join(process.env.APP_DIR, '.env'));
  let envPath = '';
  for (const c of candidates) {
    try { if (fs.existsSync(c)) { envPath = c; break; } } catch {}
  }
  if (!envPath) return;
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.substring(0, eqIdx).trim();
    const val = trimmed.substring(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}
loadEnv();

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  // Secure default: bind to this PC only. The app must NEVER be reachable from
  // the network unless the owner explicitly opts in via PAYROLLHQ_HOST=0.0.0.0
  // (e.g. in a .env file next to the app). NOTE: even with LAN binding, every
  // request still requires the local access token (see localToken.ts), so a
  // plain browser gets 403 either way.
  host: process.env.PAYROLLHQ_HOST || '127.0.0.1',
  supabaseUrl: process.env.SUPABASE_URL || '',
  supabaseKey: process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || '',
  appDataDir: process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'payrollhq')
    : path.join(os.homedir(), '.payrollhq'),
  isProduction: process.env.NODE_ENV === 'production',
  sessionTtlMs: 24 * 60 * 60 * 1000,
  rateLimit: {
    login: { max: 5, windowMs: 60000 },
    register: { max: 3, windowMs: 60000 },
  },
};
