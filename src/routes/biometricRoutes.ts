import { Router, Response } from 'express';
import { q, getSupabase, fetchAll } from '../services/supabaseService';
import { getClientId } from '../services/licenseService';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { timeToMins, calcDuration } from '../helpers';
import { AuthenticatedRequest } from '../types';
import { logger } from '../logger';

const router = Router();

let biometricClient: any = null;

router.get('/', requireAuth, asyncHandler(async (_req: AuthenticatedRequest, res: Response) => {
  const connected = biometricClient ? biometricClient.isConnected() : false;
  res.json({
    connected,
    ip: biometricClient ? biometricClient.ip : null,
    connectionType: biometricClient ? biometricClient.getConnectionType() : null
  });
}));

router.post('/', requireAuth, asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { action, ip, port } = req.body;

  if (action === 'connect') {
    if (biometricClient) {
      try { await biometricClient.disconnect(); } catch (e) {}
      biometricClient = null;
    }
    const ZKAttendanceClient = require('zk-attendance-sdk');
    biometricClient = new ZKAttendanceClient(ip || '192.168.1.201', port || 4370, 5000);
    await biometricClient.createSocket();
    res.json({ success: true, message: `Connected to device at ${biometricClient.ip}` });
    return;
  }

  if (!biometricClient || !biometricClient.isConnected()) {
    res.status(400).json({ error: 'Biometric device not connected' });
    return;
  }

  if (action === 'disconnect') {
    await biometricClient.disconnect();
    biometricClient = null;
    res.json({ success: true, message: 'Device disconnected' });
    return;
  }

  if (action === 'info') {
    const [info, name, serial, version, platform, os, firmware, pin, faceOn, workCode, deviceTime] = await Promise.all([
      biometricClient.getInfo().catch(() => null),
      biometricClient.getDeviceName().catch(() => null),
      biometricClient.getSerialNumber().catch(() => null),
      biometricClient.getDeviceVersion().catch(() => null),
      biometricClient.getPlatform().catch(() => null),
      biometricClient.getOS().catch(() => null),
      biometricClient.getFirmware().catch(() => null),
      biometricClient.getPIN().catch(() => null),
      biometricClient.getFaceOn().catch(() => null),
      biometricClient.getWorkCode().catch(() => null),
      biometricClient.getTime().catch(() => null)
    ]);
    res.json({ success: true, info: { name, serial, version, platform, os, firmware, pin, faceOn, workCode, deviceTime, details: info } });
    return;
  }

  if (action === 'disable') {
    await biometricClient.disableDevice();
    res.json({ success: true, message: 'Device disabled (beeping stopped)' });
    return;
  }

  if (action === 'enable') {
    await biometricClient.enableDevice();
    res.json({ success: true, message: 'Device enabled' });
    return;
  }

  if (action === 'sync') {
    const logs = await biometricClient.getAttendances();
    const today = new Date().toISOString().split('T')[0];
    const allEmps = await fetchAll(() => q('employees').select('*').order('id'));
    const { data: settingsArr } = await q('settings').select('*').limit(1);
    const settings = settingsArr && settingsArr.length > 0 ? settingsArr[0] : {};
    let syncedCount = 0, skippedCount = 0;
    const recordsToUpsert: any[] = [];
    const processedKeys = new Set<string>();

    for (const log of logs) {
      if (!log) continue;
      const rawUserId = String(log.deviceUserId || log.userId || '').trim();
      const rawTime = log.recordTime || log.time;
      if (!rawUserId || !rawTime) { skippedCount++; continue; }
      const empId = rawUserId.length > 10 ? rawUserId.slice(0, 10) : rawUserId;
      let matchedEmp = allEmps.find((e: any) => e.id.toLowerCase() === empId.toLowerCase());
      if (!matchedEmp && /^\d+$/.test(empId)) {
        const padded = 'EMP' + empId.padStart(3, '0');
        matchedEmp = allEmps.find((e: any) => e.id.toLowerCase() === padded.toLowerCase());
        if (!matchedEmp) {
          const numVal = parseInt(empId);
          matchedEmp = allEmps.find((e: any) => { const m = e.id.match(/\d+$/); return m && parseInt(m[0]) === numVal; });
        }
      }
      if (!matchedEmp) { skippedCount++; continue; }
      const empCode = matchedEmp.id;
      let dateTime = rawTime;
      if (typeof rawTime === 'string') {
        dateTime = rawTime.replace(/[\/]/g, '-');
      } else if (rawTime instanceof Date) {
        dateTime = rawTime.toISOString();
      }
      const parts = (dateTime || '').split(/[T\s]/);
      const dateStr = parts[0];
      if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) { skippedCount++; continue; }
      const timeStr = parts[1] ? parts[1].substring(0, 8) : new Date().toTimeString().substring(0, 8);
      const key = `${empCode}_${dateStr}`;
      if (!processedKeys.has(key)) processedKeys.add(key);
      if (!recordsToUpsert.find((r: any) => r.emp_code === empCode && r.date === dateStr)) {
        const emp = allEmps.find((e: any) => e.id === empCode);
        const punches = [timeStr];
        const inTime = timeStr;
        const outTime = '';
        const [inH, inM] = inTime.split(':').map(Number);
        let totalMins = 0;
        const schMins = timeToMins(settings.rule_work_start || '09:00');
        const grace = settings.rule_grace || 15;
        let lateMins = Math.max(0, (inH * 60 + inM) - schMins);
        let penaltyHours = lateMins > grace ? 1 : 0;
        const hw = emp ? (emp.salary_type === 'Hourly' ? emp.hourly_rate : (emp.basic / (26 * 8))) : 0;
        const deductPercent = settings.rule_deduct_percent || 50;
        const deductions = Math.round(penaltyHours * (hw * (deductPercent / 100)) * 100) / 100;
        let status = lateMins > grace ? 'Late' : 'Present';
        recordsToUpsert.push({ emp_code: empCode, date: dateStr, punches, in_time: inTime, out_time: '', status, duration: 0, overtime: 0, deductions });
        syncedCount++;
      } else {
        const existing = recordsToUpsert.find((r: any) => r.emp_code === empCode && r.date === dateStr);
        if (!existing.punches.includes(timeStr)) {
          existing.punches.push(timeStr);
          existing.punches.sort();
          existing.out_time = existing.punches.length > 1 ? existing.punches[existing.punches.length - 1] : '';
          existing.duration = calcDuration(existing.punches);
          existing.status = existing.duration > 0 && existing.duration < 300 ? 'Half-Day' : (existing.duration >= 300 ? 'Present' : existing.status);
          existing.overtime = Math.max(0, existing.duration - 480);
        }
      }
    }

    if (recordsToUpsert.length > 0) {
      const supabase = getSupabase();
      recordsToUpsert.forEach((r: any) => r.client_id = getClientId());
      await supabase.from('attendance').upsert(recordsToUpsert, { onConflict: 'client_id,emp_code,date' });
    }
    res.json({ success: true, synced: syncedCount, skipped: skippedCount });
    return;
  }

  res.status(400).json({ error: `Unknown action: ${action}` });
}));

export default router;
