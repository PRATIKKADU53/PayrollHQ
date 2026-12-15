import { Router, Request, Response } from 'express';
import { loginSchema, registerSchema } from '../validators';
import { validate } from '../middleware/validate';
import { requireAuth, SESSION_COOKIE } from '../middleware/auth';
import * as auth from '../services/authService';
import { asyncHandler } from '../utils/asyncHandler';
import { config } from '../config';
import { logger } from '../logger';

const router = Router();

const rateLimitMap = new Map<string, { count: number; windowStart: number }>();

function rateLimit(key: string, maxAttempts: number, windowMs: number): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  const entry = rateLimitMap.get(key);
  if (!entry || now - entry.windowStart > windowMs) {
    rateLimitMap.set(key, { count: 1, windowStart: now });
    return { allowed: true };
  }
  entry.count++;
  if (entry.count > maxAttempts) {
    return { allowed: false, retryAfter: Math.ceil((windowMs - (now - entry.windowStart)) / 1000) };
  }
  return { allowed: true };
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.isProduction,
    path: '/',
    maxAge: config.sessionTtlMs,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

router.post('/login', validate(loginSchema), asyncHandler(async (req: Request, res: Response) => {
  const clientIp = req.socket.remoteAddress || 'unknown';
  const rl = rateLimit(`login:${clientIp}`, config.rateLimit.login.max, config.rateLimit.login.windowMs);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many login attempts. Retry in ${rl.retryAfter}s` });
    return;
  }
  const { username, password } = req.body;
  const result = await auth.login(username, password);
  if (result.success && result.token) {
    setSessionCookie(res, result.token);
    logger.info({ username: req.body.username }, 'User logged in');
    res.json({ success: true, token: result.token, user: result.user });
  } else {
    res.status(401).json({ error: result.reason });
  }
}));

router.post('/register', validate(registerSchema), asyncHandler(async (req: Request, res: Response) => {
  const clientIp = req.socket.remoteAddress || 'unknown';
  const rl = rateLimit(`register:${clientIp}`, config.rateLimit.register.max, config.rateLimit.register.windowMs);
  if (!rl.allowed) {
    res.status(429).json({ error: `Too many registration attempts. Retry in ${rl.retryAfter}s` });
    return;
  }
  const { username, password, fullName } = req.body;
  const result = await auth.register(username, password, fullName);
  if (result.success) {
    res.json({ success: true, message: 'Account created successfully' });
  } else {
    res.status(400).json({ error: result.reason });
  }
}));

router.get('/verify', requireAuth, asyncHandler(async (req: any, res: Response) => {
  res.json({ valid: true, user: { username: req.session.username, fullName: req.session.fullName, role: req.session.role } });
}));

router.post('/logout', requireAuth, asyncHandler(async (req: Request, res: Response) => {
  let token: string | undefined;
  const cookieHeader = req.headers['cookie'];
  if (cookieHeader) {
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
    if (match && match[1]) token = decodeURIComponent(match[1]);
  }
  if (!token) {
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) token = authHeader.split(' ')[1];
  }
  if (token) await auth.logout(token);
  clearSessionCookie(res);
  res.json({ success: true });
}));

export default router;
