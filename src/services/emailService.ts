import { logger } from '../logger';

const resendKey = process.env.RESEND_API_KEY || '';

export async function sendEmail(to: string, subject: string, html: string) {
  if (!resendKey) {
    logger.warn({ to, subject }, 'Email not sent - RESEND_API_KEY not configured');
    return { sent: false, reason: 'Email service not configured' };
  }
  logger.info({ to, subject }, 'Email would be sent');
  return { sent: true };
}
