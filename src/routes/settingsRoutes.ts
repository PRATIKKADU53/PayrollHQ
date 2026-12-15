import { Router, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { q, getSupabase } from '../services/supabaseService';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { updateSettingsSchema } from '../validators';
import { asyncHandler } from '../utils/asyncHandler';
import { formatSettings } from '../helpers';
import { recalculateAttendance } from '../services/attendanceService';
import { config } from '../config';
import { AuthenticatedRequest } from '../types';
import { logger } from '../logger';

const router = Router();
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
// User-uploaded logo lives in the app data dir (writable). The bundled
// public/logo.png inside app.asar is read-only and only a fallback.
const LOGO_FILE = path.join(config.appDataDir, 'company-logo.png');
const LOGO_DATA_PREFIX = 'data:image/png;base64,';

function readLogoBase64(): string {
  const candidates = [LOGO_FILE, path.join(PUBLIC_DIR, 'logo.png')];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return `${LOGO_DATA_PREFIX}${fs.readFileSync(p).toString('base64')}`;
      }
    } catch (e) {
      logger.warn('Failed to read logo ' + p + ': ' + e);
    }
  }
  return '';
}

router.get('/', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const { data } = await q('settings').select('*').limit(1);
  let s = data && data.length > 0 ? data[0] : {};
  res.json(formatSettings(s, readLogoBase64()));
}));

router.put('/', requireAuth, validate(updateSettingsSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const updated = req.body;

  // Persist the uploaded company logo (PNG data URL) to the writable app data
  // dir. An empty string removes the custom logo (falls back to the bundled
  // default). Never trust the payload: strict prefix + size + magic bytes.
  if (updated.company?.logoBase64 !== undefined && typeof updated.company.logoBase64 === 'string') {
    const raw = updated.company.logoBase64;
    try {
      if (raw === '') {
        if (fs.existsSync(LOGO_FILE)) fs.unlinkSync(LOGO_FILE);
      } else if (raw.startsWith(LOGO_DATA_PREFIX)) {
        const buf = Buffer.from(raw.slice(LOGO_DATA_PREFIX.length), 'base64');
        if (buf.length > 2 * 1024 * 1024) throw new Error('logo exceeds 2 MB');
        if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) {
          throw new Error('not a PNG');
        }
        fs.mkdirSync(config.appDataDir, { recursive: true });
        fs.writeFileSync(LOGO_FILE, buf);
      }
    } catch (e) {
      logger.warn('Company logo save failed: ' + (e as Error).message);
    }
  }

  const payload: Record<string, any> = {};
  if (updated.company?.name !== undefined) payload.company_name = updated.company.name;
  if (updated.company?.address !== undefined) payload.company_address = updated.company.address;
  if (updated.company?.pan !== undefined) payload.company_pan = updated.company.pan;
  if (updated.company?.tan !== undefined) payload.company_tan = updated.company.tan;
  if (updated.company?.gst !== undefined) payload.company_gst = updated.company.gst;
  if (updated.company?.registration !== undefined) payload.company_reg = updated.company.registration;
  if (updated.rules?.workStart !== undefined) payload.rule_work_start = updated.rules.workStart;
  if (updated.rules?.workEnd !== undefined) payload.rule_work_end = updated.rules.workEnd;
  if (updated.rules?.gracePeriod !== undefined) payload.rule_grace = updated.rules.gracePeriod;
  if (updated.rules?.latePenaltyMin !== undefined) payload.rule_late_pen = updated.rules.latePenaltyMin;
  if (updated.rules?.earlyPenaltyMin !== undefined) payload.rule_early_pen = updated.rules.earlyPenaltyMin;
  if (updated.rules?.weeklyOff !== undefined) payload.rule_weekly_off = updated.rules.weeklyOff;
  if (updated.rules?.deductPercent !== undefined) payload.rule_deduct_percent = updated.rules.deductPercent;
  if (updated.rules?.otThresholdMin !== undefined) payload.rule_ot_threshold_min = updated.rules.otThresholdMin;
  if (updated.rules?.halfDayMin !== undefined) payload.rule_half_day_min = updated.rules.halfDayMin;
  if (updated.rules?.punchDebounceSec !== undefined) payload.rule_punch_debounce_sec = updated.rules.punchDebounceSec;
  if (updated.rules?.workDaysMonth !== undefined) payload.rule_work_days_month = updated.rules.workDaysMonth;
  if (updated.rules?.attendanceBonusAmount !== undefined) payload.attendance_bonus_amount = updated.rules.attendanceBonusAmount;
  if (updated.rules?.prorateAbsentDays !== undefined) payload.prorate_absent_days = updated.rules.prorateAbsentDays;
  if (updated.statutory?.pfEmpPercent !== undefined) payload.pf_emp_percent = updated.statutory.pfEmpPercent;
  if (updated.statutory?.pfEmprPercent !== undefined) payload.pf_empr_percent = updated.statutory.pfEmprPercent;
  if (updated.statutory?.pfCap !== undefined) payload.pf_cap = updated.statutory.pfCap;
  if (updated.statutory?.esiEmpPercent !== undefined) payload.esi_emp_percent = updated.statutory.esiEmpPercent;
  if (updated.statutory?.esiEmprPercent !== undefined) payload.esi_empr_percent = updated.statutory.esiEmprPercent;
  if (updated.statutory?.esiCap !== undefined) payload.esi_cap = updated.statutory.esiCap;
  if (updated.statutory?.ptAmount !== undefined) payload.pt_amount = updated.statutory.ptAmount;
  if (updated.themeColor !== undefined) payload.theme_color = updated.themeColor;

  // Use the q() helper so client_id is injected only when a license is active;
  // with no license, the column's DB default (uuid_nil) applies instead of a
  // NOT NULL violation. Never trust the upsert blindly — surface errors.
  const { data, error } = await q('settings').upsert(payload).select().single();
  if (error || !data) {
    logger.error('Settings save failed: ' + (error?.message || 'no row returned'));
    res.status(500).json({ error: 'Failed to save settings' });
    return;
  }

  // Re-derive all stored attendance rows with the updated rules so existing
  // logs (and therefore reports) reflect the new shift settings immediately.
  try {
    await recalculateAttendance();
  } catch (e) {
    logger.warn('Attendance recalc after settings update failed: ' + e);
  }

  res.json(formatSettings(data, ''));
}));

export default router;
