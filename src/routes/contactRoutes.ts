import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { logger } from '../logger';

const router = Router();

const contactSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Valid email is required'),
  subject: z.enum(['Support', 'Bug Report', 'Feature Request', 'Billing']),
  message: z.string().min(10, 'Message must be at least 10 characters'),
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const data = contactSchema.parse(req.body);
    logger.info({ name: data.name, email: data.email, subject: data.subject }, 'Contact form submission');
    // In production, would send email via Resend/SendGrid
    res.json({ success: true, message: 'Thank you! We will get back to you shortly.' });
  } catch (e: any) {
    if (e instanceof z.ZodError) {
      res.status(400).json({ error: e.issues[0].message });
    } else {
      res.status(500).json({ error: 'Failed to submit form' });
    }
  }
});

export default router;
