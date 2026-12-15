import { Router, Request, Response } from 'express';
import * as license from '../services/licenseService';
import { asyncHandler } from '../utils/asyncHandler';
import { logger } from '../logger';

const router = Router();

router.get('/status', asyncHandler(async (_req: Request, res: Response) => {
  const result = await license.checkLicense();
  res.json({ activated: result.activated, reason: result.reason || null });
}));

router.post('/activate', asyncHandler(async (req: Request, res: Response) => {
  const { key } = req.body;
  if (!key) {
    res.status(400).json({ error: 'License key is required' });
    return;
  }
  const result = await license.activateLicense(key.trim());
  if (result.activated) {
    logger.info(`License activated: ${key} (customer: ${result.license.customer_name})`);
    res.json({ success: true, message: 'License activated successfully', customer: result.license.customer_name });
  } else {
    logger.info(`License activation failed: ${result.reason}`);
    res.status(400).json({ error: result.reason });
  }
}));

export default router;
