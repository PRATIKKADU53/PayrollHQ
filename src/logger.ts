import pino from 'pino';
import { config } from './config';

const useFileLogging = config.isProduction || process.env.ELECTRON_RUN === '1';

const transport = useFileLogging
  ? pino.destination({ dest: `${config.appDataDir}/server.log`, append: true, sync: false })
  : pino.transport({ target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } });

// Never log secrets: auth headers, passwords, license keys, session tokens
const redactPaths = [
  'req.headers.authorization',
  '*.password',
  '*.password_hash',
  '*.licenseKey',
  '*.license_key',
  '*.token',
  '*.secret',
];

export const logger = pino(
  {
    level: useFileLogging ? 'info' : 'debug',
    name: 'payrollhq',
    redact: { paths: redactPaths, censor: '[REDACTED]' },
  },
  transport
);

/** Scrub secret-shaped strings from any message before it reaches the log. */
export function sanitizeLogText(text: string): string {
  if (!text) return text;
  return text
    // License keys: 4 groups of 6 uppercase hex chars, e.g. A1B2C3-D4E5F6-...
    .replace(/\b[A-F0-9]{6}(?:-[A-F0-9]{6}){3}\b/g, '[REDACTED]')
    // Bearer tokens in any embedded text
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/g, 'Bearer [REDACTED]')
    // password=... / pwd=... in query strings or messages
    .replace(/(password|pwd|passwd|api[_-]?key|license[_-]?key)=[^&\s]+/gi, '$1=[REDACTED]');
}
