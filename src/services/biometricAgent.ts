import WebSocket from 'ws';
import { getSupabase, q } from './supabaseService';
import { getClientId } from './licenseService';
import { logger } from '../logger';
import { calcDuration } from '../helpers';

const AGENT_PORT = 7788;
let agentDeviceConnected = false;
let agentDeviceSn: string | null = null;
let agentLastSyncIndex: number | null = null;

async function getExistingAttendance(empCode: string, dateStr: string) {
  try {
    const { data } = await getSupabase()
      .from('attendance')
      .select('punches,in_time,out_time,status,duration,overtime,deductions')
      .eq('client_id', getClientId())
      .eq('emp_code', empCode)
      .eq('date', dateStr)
      .single();
    return data;
  } catch {
    return null;
  }
}

async function saveBioAttendance(records: any[]) {
  try {
    const { data: employees } = await getSupabase()
      .from('employees').select('id')
      .eq('client_id', getClientId());
    if (!employees || employees.length === 0) return;

    const map = new Map<string, any>();
    for (const r of records) {
      const enrollId = String(r.enrollid).trim();
      const time = r.time;
      if (!enrollId || !time) continue;
      const empId = enrollId.length > 10 ? enrollId.slice(0, 10) : enrollId;
      let emp = employees.find((e: any) => e.id.toLowerCase() === empId.toLowerCase());
      if (!emp && /^\d+$/.test(empId)) {
        const padded = 'EMP' + empId.padStart(3, '0');
        emp = employees.find((e: any) => e.id.toLowerCase() === padded.toLowerCase());
      }
      if (!emp) continue;

      const parts = time.split(/[T\s]/);
      const dateStr = parts[0].replace(/\//g, '-');
      const timeStr = parts[1] ? parts[1].substring(0, 8) : '00:00:00';
      if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

      const key = `${emp.id}_${dateStr}`;
      if (!map.has(key)) {
        const existing = await getExistingAttendance(emp.id, dateStr);
        let punches: string[] = [];
        let inTime = timeStr;
        let outTime = '';
        let status = 'Present';
        let duration = 0;
        let overtime = 0;
        let deductions = 0;

        if (existing) {
          const p = Array.isArray(existing.punches) ? existing.punches : (typeof existing.punches === 'string' ? JSON.parse(existing.punches) : []);
          punches = [...p];
          inTime = punches.length > 0 ? punches[0] : timeStr;
          outTime = punches.length > 1 ? punches[punches.length - 1] : '';
          status = existing.status || 'Present';
          duration = existing.duration || 0;
          overtime = existing.overtime || 0;
          deductions = existing.deductions || 0;
        }

        if (!punches.includes(timeStr)) {
          punches.push(timeStr);
          punches.sort();
          inTime = punches[0];
          outTime = punches.length > 1 ? punches[punches.length - 1] : '';
        }
        duration = calcDuration(punches);
        overtime = Math.max(0, duration - 480);
        status = duration >= 300 ? 'Present' : duration > 0 ? 'Half-Day' : 'Absent';

        map.set(key, { emp_code: emp.id, date: dateStr, punches, in_time: inTime, out_time: outTime, status, duration, overtime, deductions });
      }
    }

    for (const e of map.values()) {
      await getSupabase().from('attendance').upsert({
        client_id: getClientId(), emp_code: e.emp_code, date: e.date,
        punches: e.punches, in_time: e.in_time, out_time: e.out_time,
        status: e.status, duration: e.duration, overtime: e.overtime, deductions: e.deductions,
      }, { onConflict: 'client_id,emp_code,date' });
    }
    logger.info({ saved: map.size, records: records.length }, 'Bio attendance saved');
  } catch (e: any) {
    logger.error({ err: e }, 'Bio attendance save error');
  }
}

export function startBioAgent() {
  let agentWss;
  try {
    agentWss = new WebSocket.Server({ port: AGENT_PORT });
  } catch (e: any) {
    logger.warn({ port: AGENT_PORT, err: e.message }, 'Bio Agent port in use — skipping');
    return;
  }
  agentWss.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      logger.warn({ port: AGENT_PORT }, 'Bio Agent port in use — skipping');
    } else {
      logger.error({ err }, 'Bio Agent error');
    }
  });
  agentWss.on('listening', () => {
    logger.info({ port: AGENT_PORT }, 'Bio Agent listening');
  });

  agentWss.on('connection', (ws, req) => {
    const clientIp = req.socket.remoteAddress;
    logger.info({ clientIp }, 'Device connected');
    agentDeviceConnected = true;

    ws.on('message', async (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.cmd === 'reg') {
          agentDeviceSn = msg.sn || 'unknown';
          logger.info({ sn: agentDeviceSn }, 'Device registered');
          ws.send(JSON.stringify({ ret: 'reg', result: true, cloudtime: new Date().toISOString().replace('T', ' ').substring(0, 19) }));
          setTimeout(() => {
            if (agentLastSyncIndex) {
              ws.send(JSON.stringify({ cmd: 'getnewlog', stn: false }));
            } else {
              ws.send(JSON.stringify({ cmd: 'getalllog', stn: true }));
            }
          }, 1000);
        } else if (msg.cmd === 'sendlog') {
          const records = msg.record || [];
          if (records.length > 0) await saveBioAttendance(records);
          ws.send(JSON.stringify({ ret: 'sendlog', result: true, count: msg.count, logindex: msg.logindex, cloudtime: new Date().toISOString().replace('T', ' ').substring(0, 19) }));
        } else if (msg.cmd === 'senduser') {
          ws.send(JSON.stringify({ ret: 'senduser', result: true, cloudtime: new Date().toISOString().replace('T', ' ').substring(0, 19) }));
        } else if (msg.ret === 'getalllog' || msg.ret === 'getnewlog') {
          const records = msg.record || [];
          if (msg.result && records.length > 0) {
            await saveBioAttendance(records);
            if (msg.to) agentLastSyncIndex = parseInt(msg.to);
            if (msg.to < msg.count) { ws.send(JSON.stringify({ cmd: msg.ret, stn: false })); return; }
          }
          logger.info('Bio sync complete. Real-time mode.');
        }
      } catch (e: any) {
        logger.error({ err: e }, 'Bio message error');
      }
    });

    ws.on('close', () => {
      logger.info({ clientIp }, 'Device disconnected');
      agentDeviceConnected = false;
    });
    ws.on('error', (e) => logger.error({ err: e }, 'WS error'));
  });
}
