import { Router, Response } from 'express';
import { q } from '../services/supabaseService';
import { requireAuth, requireRole } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { AuthenticatedRequest } from '../types';
import { logger } from '../logger';

const router = Router();

router.post('/shutdown', requireAuth, requireRole('admin'), asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  logger.info('Shutdown requested via API');
  res.json({ success: true, message: 'Server shutting down...' });
  setTimeout(() => process.exit(0), 500);
}));

router.get('/th900-status', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const resp = await fetch('https://bio.kadu1.workers.dev/health', { signal: controller.signal });
    clearTimeout(timeout);
    if (resp.ok) {
      await resp.json();
      const { data: sync } = await q('sync_state').select('last_index').order('updated_at', { ascending: false }).limit(1);
      res.json({
        status: 'connected',
        device: 'Cloud Worker',
        workerUrl: 'bio.kadu1.workers.dev',
        lastSyncIndex: sync?.[0]?.last_index || null
      });
    } else {
      res.json({ status: 'offline', device: null, workerUrl: 'bio.kadu1.workers.dev', lastSyncIndex: null });
    }
  } catch (e) {
    res.json({ status: 'offline', device: null, workerUrl: 'bio.kadu1.workers.dev', lastSyncIndex: null });
  }
}));

export default router;
