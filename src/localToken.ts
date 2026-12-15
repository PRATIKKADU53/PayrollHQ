import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { config } from './config';

/**
 * Local access token (Jupyter-style secret).
 *
 * The PayrollHQ server is a localhost-only HTTP server, but that alone would
 * still let ANY app or browser on this PC open http://localhost:3000 and see
 * the login page. To prevent that, the server only answers requests that
 * carry this secret — as `?t=<token>` on the first page load (the Electron
 * window URL) and as an HttpOnly cookie afterwards. A regular browser cannot
 * obtain the token, so it gets 403 on everything.
 *
 * The token is generated once and persisted in the app data dir, so the
 * Electron window (which reads the same file at startup) always matches the
 * server.
 */
let cached: string | null = null;

export function getLocalToken(): string {
  if (cached) return cached;
  const file = path.join(config.appDataDir, 'local.token');
  try {
    if (fs.existsSync(file)) {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (existing.length >= 32) {
        cached = existing;
        return cached;
      }
    }
    fs.mkdirSync(config.appDataDir, { recursive: true });
    const token = crypto.randomBytes(24).toString('hex'); // 48 hex chars
    fs.writeFileSync(file, token, { encoding: 'utf8', mode: 0o600 });
    cached = token;
  } catch (e) {
    // Last resort: in-memory token only (window still gets it this run).
    cached = crypto.randomBytes(24).toString('hex');
  }
  return cached;
}
