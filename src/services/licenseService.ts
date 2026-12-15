import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import os from 'os';
import { getSupabase } from './supabaseService';

const CONFIG_DIR = process.platform === 'win32'
  ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'payrollhq')
  : path.join(os.homedir(), '.payrollhq');

const CONFIG_PATH = path.join(CONFIG_DIR, 'config.enc');
const ALGORITHM = 'aes-256-gcm';
// Encryption key: prefer env override (PAYROLLHQ_ENCRYPTION_KEY); fall back to the
// legacy hardcoded derivation so existing config.enc files keep working.
const ENCRYPTION_KEY = crypto.createHash('sha256')
  .update(process.env.PAYROLLHQ_ENCRYPTION_KEY || 'payrollhq-v1-secure-key')
  .digest('hex')
  .substring(0, 32);

function encrypt(text: string): string {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY), iv);
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return JSON.stringify({ iv: iv.toString('hex'), content: encrypted, authTag });
}

function decrypt(encryptedText: string): string | null {
  try {
    const { iv, content, authTag } = JSON.parse(encryptedText);
    const decipher = crypto.createDecipheriv(ALGORITHM, Buffer.from(ENCRYPTION_KEY), Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));
    let decrypted = decipher.update(content, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (e) {
    return null;
  }
}

export function getConfig(): any {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const encrypted = fs.readFileSync(CONFIG_PATH, 'utf8');
      const decrypted = decrypt(encrypted);
      if (decrypted) return JSON.parse(decrypted);
    }
  } catch (e) {}
  return { licenseKey: '', activated: false };
}

export function saveConfig(config: any): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
  const encrypted = encrypt(JSON.stringify(config));
  fs.writeFileSync(CONFIG_PATH, encrypted);
}

export async function validateLicense(licenseKey: string): Promise<{ activated: boolean; reason?: string; license?: any }> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('licenses')
    .select('*')
    .eq('license_key', licenseKey)
    .maybeSingle();

  if (error) return { activated: false, reason: 'License server error' };
  if (!data) return { activated: false, reason: 'Invalid license key' };
  if (!data.is_active) return { activated: false, reason: 'License is deactivated' };
  if (data.expires_at && new Date(data.expires_at) < new Date()) {
    return { activated: false, reason: 'License has expired' };
  }

  await supabase.from('licenses').update({ last_validated_at: new Date().toISOString() }).eq('id', data.id);

  return { activated: true, license: data };
}

export async function checkLicense(): Promise<{ activated: boolean; reason?: string }> {
  const config = getConfig();
  if (!config.licenseKey) return { activated: false, reason: 'No license key configured' };
  return await validateLicense(config.licenseKey);
}

export async function activateLicense(licenseKey: string): Promise<{ activated: boolean; reason?: string; license?: any }> {
  const result = await validateLicense(licenseKey);
  if (result.activated) {
    saveConfig({
      licenseKey,
      clientId: result.license.id,
      activated: true,
      activatedAt: new Date().toISOString()
    });
  }
  return result;
}

export function getClientId(): string | null {
  const config = getConfig();
  return config.clientId || null;
}

export function generateLicenseKey(): string {
  const segments: string[] = [];
  for (let i = 0; i < 4; i++) {
    segments.push(crypto.randomBytes(3).toString('hex').toUpperCase());
  }
  return segments.join('-');
}

export { CONFIG_DIR, CONFIG_PATH };
