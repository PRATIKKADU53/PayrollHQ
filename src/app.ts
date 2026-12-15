import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import { logger } from './logger';
import { errorHandler } from './middleware/errorHandler';
import { requireAuth } from './middleware/auth';

import authRoutes from './routes/authRoutes';
import licenseRoutes from './routes/licenseRoutes';
import employeeRoutes from './routes/employeeRoutes';
import attendanceRoutes from './routes/attendanceRoutes';
import loanRoutes from './routes/loanRoutes';
import payrollRoutes from './routes/payrollRoutes';
import settingsRoutes from './routes/settingsRoutes';
import systemRoutes from './routes/systemRoutes';
import dbRoutes from './routes/dbRoutes';
import contactRoutes from './routes/contactRoutes';

const app = express();
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' http://localhost:* https://*.supabase.co wss://*.workers.dev; frame-ancestors 'none'";

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

app.use(cors({
  origin: ['http://localhost:3000', 'http://127.0.0.1:3000', /^http:\/\/localhost:\d+$/, 'file://', 'capacitor://', 'ionic://'],
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));

app.use((req, _res, next) => {
  logger.debug({ method: req.method, url: req.url, ip: req.ip }, 'Request');
  next();
});

// ---- Local access gate (token) ----
// The app is meant to be used ONLY from its own Electron window. A plain
// browser hitting http://localhost:3000 must see nothing but 403.
// The window authenticates with ?t=<token> on first load; the server then
// sets an HttpOnly cookie so all subsequent same-origin requests pass.
import { getLocalToken } from './localToken';
const LOCAL_TOKEN = getLocalToken();

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

app.use((req, res, next) => {
  const queryToken = typeof req.query.t === 'string' ? req.query.t : '';
  const cookieToken = parseCookies(req.headers.cookie).phq_t || '';
  if (queryToken !== LOCAL_TOKEN && cookieToken !== LOCAL_TOKEN) {
    return res.status(403).send('Forbidden');
  }
  if (queryToken === LOCAL_TOKEN && cookieToken !== LOCAL_TOKEN) {
    res.cookie('phq_t', LOCAL_TOKEN, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
  }
  next();
});

const apiRouter = express.Router();

apiRouter.use('/auth', authRoutes);
apiRouter.use('/license', licenseRoutes);

apiRouter.use('/employees', requireAuth, employeeRoutes);
apiRouter.use('/attendance', requireAuth, attendanceRoutes);
apiRouter.use('/loans', requireAuth, loanRoutes);
apiRouter.use('/payroll', requireAuth, payrollRoutes);
apiRouter.use('/settings', requireAuth, settingsRoutes);
apiRouter.use('/system', requireAuth, systemRoutes);
apiRouter.use('/db', requireAuth, dbRoutes);
apiRouter.use('/contact', contactRoutes);

app.use('/api', apiRouter);

app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, filePath) => {
    const ext = path.extname(filePath);
    if (ext === '.html') {
      res.setHeader('Content-Security-Policy', CSP);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.get('*', (_req, res) => {
  const fallbackPath = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(fallbackPath)) {
    res.setHeader('Content-Security-Policy', CSP);
    res.sendFile(fallbackPath);
  } else {
    res.status(404).json({ error: 'Not found' });
  }
});

app.use(errorHandler);

export default app;
