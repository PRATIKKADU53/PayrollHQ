// TH900 Biometric Sync - Cloudflare Worker
// Secrets: SUPABASE_URL, SUPABASE_ANON
// Optional: TZ_OFFSET (minutes from UTC, default 330 for IST)

function makeClient(env) {
  const SUPABASE_URL = env.SUPABASE_URL;
  const SUPABASE_ANON = env.SUPABASE_ANON;

  async function sfetch(path, options = {}) {
    const url = `${SUPABASE_URL}${path}`;
    const headers = {
      'apikey': SUPABASE_ANON,
      'Authorization': `Bearer ${SUPABASE_ANON}`,
      'Content-Type': 'application/json',
      ...options.headers
    };
    const res = await fetch(url, { ...options, headers });
    const text = await res.text();
    try { return { data: JSON.parse(text), error: null, status: res.status }; }
    catch (e) { return { data: null, error: text, status: res.status }; }
  }

  return { sfetch };
}

function calcDuration(punches) {
  if (!punches || punches.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < punches.length - 1; i += 2) {
    const [h1, m1] = punches[i].split(':').map(Number);
    const [h2, m2] = punches[i + 1].split(':').map(Number);
    let diff = (h2 * 60 + m2) - (h1 * 60 + m1);
    // Cross-midnight shift (e.g. 22:00 → 06:00): add a full day
    if (diff < 0) diff += 1440;
    total += diff;
  }
  return total;
}

function parseDeviceTime(rawTime, offsetMin = 0) {
  const parts = rawTime.split(/[T\s]/);
  const datePart = parts[0].replace(/\//g, '-');
  const timePart = parts[1] ? parts[1].substring(0, 8) : '00:00:00';
  if (!datePart || !/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return null;
  const d = new Date(`${datePart}T${timePart}+00:00`);
  if (isNaN(d.getTime())) return null;
  const local = new Date(d.getTime() + offsetMin * 60000);
  const y = local.getFullYear();
  const m = String(local.getMonth() + 1).padStart(2, '0');
  const day = String(local.getDate()).padStart(2, '0');
  const h = String(local.getHours()).padStart(2, '0');
  const min = String(local.getMinutes()).padStart(2, '0');
  const s = String(local.getSeconds()).padStart(2, '0');
  return { date: `${y}-${m}-${day}`, time: `${h}:${min}:${s}` };
}

async function lookupClientId(db, deviceSn) {
  const { data } = await db.sfetch(
    `/rest/v1/device_registry?device_sn=eq.${encodeURIComponent(deviceSn)}&select=client_id`,
    { method: 'GET' }
  );
  return (data && data.length > 0) ? data[0].client_id : null;
}

async function lookupEmployees(db, clientId) {
  const { data } = await db.sfetch(
    `/rest/v1/employees?client_id=eq.${encodeURIComponent(clientId)}&select=id`,
    { method: 'GET' }
  );
  return data || [];
}

// Client-configurable thresholds (fall back to legacy defaults 480 / 300)
async function lookupSettings(db, clientId) {
  const { data } = await db.sfetch(
    `/rest/v1/settings?client_id=eq.${encodeURIComponent(clientId)}&select=rule_ot_threshold_min,rule_half_day_min`,
    { method: 'GET' }
  );
  const row = data && data.length > 0 ? data[0] : {};
  return {
    otThreshold: row.rule_ot_threshold_min != null ? Number(row.rule_ot_threshold_min) : 480,
    halfDayMin: row.rule_half_day_min != null ? Number(row.rule_half_day_min) : 300,
  };
}

async function getExistingAttendance(db, clientId, empCode, date) {
  const { data } = await db.sfetch(
    `/rest/v1/attendance?client_id=eq.${encodeURIComponent(clientId)}&emp_code=eq.${encodeURIComponent(empCode)}&date=eq.${date}&select=punches,in_time,out_time,status,duration,overtime,deductions`,
    { method: 'GET' }
  );
  if (data && data.length > 0) return data[0];
  return null;
}

async function getLastSync(db, deviceSn) {
  const { data } = await db.sfetch(
    `/rest/v1/sync_state?device_sn=eq.${encodeURIComponent(deviceSn)}&select=last_index`,
    { method: 'GET' }
  );
  if (data && data.length > 0 && data[0].last_index != null) return parseInt(data[0].last_index);
  return null;
}

async function saveLastSync(db, deviceSn, lastIndex) {
  await db.sfetch('/rest/v1/sync_state?on_conflict=device_sn', {
    method: 'POST',
    body: JSON.stringify({ device_sn: deviceSn, last_index: lastIndex, updated_at: new Date().toISOString() }),
    headers: { 'Prefer': 'resolution=merge-duplicates' }
  });
}

async function upsertAttendance(db, clientId, records, employees, offsetMin = 0, thresholds = {}) {
  const map = new Map();
  let matched = 0;
  const otThreshold = thresholds.otThreshold || 480;
  const halfDayMin = thresholds.halfDayMin || 300;

  for (const r of records) {
    const enrollId = String(r.enrollid).trim();
    const rawTime = r.time;
    if (!enrollId || !rawTime) continue;

    const local = parseDeviceTime(rawTime, offsetMin);
    if (!local) continue;
    const { date: dateStr, time: timeStr } = local;

    let empId = enrollId.length > 10 ? enrollId.slice(0, 10) : enrollId;
    let emp = employees.find(e => e.id.toLowerCase() === empId.toLowerCase());
    if (!emp && /^\d+$/.test(empId)) {
      const padded = "EMP" + empId.padStart(3, '0');
      emp = employees.find(e => e.id.toLowerCase() === padded.toLowerCase());
    }
    if (!emp) continue;

    const key = `${emp.id}_${dateStr}`;
    if (!map.has(key)) {
      const existing = await getExistingAttendance(db, clientId, emp.id, dateStr);
      let punches = [];
      let inTime = timeStr;
      let outTime = '';
      let status = 'Present';
      let duration = 0;
      let overtime = 0;
      let deductions = 0;

      if (existing) {
        const existingPunches = Array.isArray(existing.punches)
          ? existing.punches
          : (typeof existing.punches === 'string' ? JSON.parse(existing.punches) : []);
        punches = [...existingPunches];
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
      overtime = Math.max(0, duration - otThreshold);
      status = duration >= halfDayMin ? 'Present' : duration > 0 ? 'Half-Day' : 'Absent';

      map.set(key, { emp_code: emp.id, date: dateStr, punches, in_time: inTime, out_time: outTime, status, duration, overtime, deductions });
    }
    matched++;
  }

  if (map.size === 0) return { saved: 0, matched };

  for (const e of map.values()) {
    const result = await db.sfetch('/rest/v1/attendance?on_conflict=client_id,emp_code,date', {
      method: 'POST',
      body: JSON.stringify({
        client_id: clientId, emp_code: e.emp_code, date: e.date,
        punches: e.punches, in_time: e.in_time, out_time: e.out_time,
        status: e.status, duration: e.duration, overtime: e.overtime, deductions: e.deductions
      }),
      headers: { 'Prefer': 'resolution=merge-duplicates' }
    });
    if (result.error) console.error(`[UPSERT ERROR] ${e.emp_code} ${e.date}: ${result.error}`);
  }
  return { saved: map.size, matched };
}

function now() {
  return new Date().toISOString().replace('T', ' ').substring(0, 19);
}

// ---- HTTP endpoint ----
async function handleRequest(request, env) {
  const { sfetch } = makeClient(env);
  const url = new URL(request.url);

  if (url.pathname === '/health' || url.pathname === '/') {
    return new Response(JSON.stringify({ status: 'ok', worker: 'th900-biometric-sync' }),
      { headers: { 'Content-Type': 'application/json' } });
  }

  if (url.pathname === '/api/sync-status' && request.method === 'GET') {
    const sn = url.searchParams.get('sn');
    if (!sn) return new Response(JSON.stringify({ error: 'Missing sn' }), { status: 400 });
    const lastIndex = await getLastSync({ sfetch }, sn);
    return new Response(JSON.stringify({ device_sn: sn, last_index: lastIndex }),
      { headers: { 'Content-Type': 'application/json' } });
  }

  return new Response('OK', { status: 200 });
}

// ---- WebSocket handler ----
async function handleWebSocket(request, env) {
  const { sfetch } = makeClient(env);
  const pair = new WebSocketPair();
  const [client, server] = [pair[0], pair[1]];
  server.accept();

  const offsetMin = parseInt(env.TZ_OFFSET) || 0;

  let deviceSn = null;
  let clientId = null;
  let employees = [];
  let thresholds = {};

  const send = (data) => { try { server.send(JSON.stringify(data)); } catch (e) {} };
  const log = (msg) => console.log(`[${deviceSn || '?'}] ${msg}`);

  server.addEventListener('message', async (event) => {
    try {
      const msg = JSON.parse(event.data);
      log(`<- ${JSON.stringify(msg).substring(0, 200)}`);

      if (msg.cmd === 'reg') {
        deviceSn = msg.sn;
        log(`Device registered: ${deviceSn}`);
        clientId = await lookupClientId({ sfetch }, deviceSn);
        if (!clientId) {
          log(`WARN: No client_id for device ${deviceSn}`);
          send({ ret: 'reg', result: false });
          return;
        }
        employees = await lookupEmployees({ sfetch }, clientId);
        thresholds = await lookupSettings({ sfetch }, clientId);
        log(`Mapped to client ${clientId}, ${employees.length} employees`);
        send({ ret: 'reg', result: true, cloudtime: now() });

        const lastIndex = await getLastSync({ sfetch }, deviceSn);
        if (lastIndex) {
          log(`Requesting new logs since ${lastIndex}...`);
          send({ cmd: 'getnewlog', stn: false });
        } else {
          log('No sync state, requesting ALL logs...');
          send({ cmd: 'getalllog', stn: true });
        }
        return;
      }

      if (!clientId) { send({ ret: 'unknown', result: false }); return; }

      if (msg.cmd === 'sendlog') {
        const records = msg.record || [];
        if (records.length > 0) {
          await upsertAttendance({ sfetch }, clientId, records, employees, offsetMin, thresholds);
        }
        send({ ret: 'sendlog', result: true, count: msg.count, logindex: msg.logindex, cloudtime: now() });
        return;
      }

      if (msg.cmd === 'senduser') {
        send({ ret: 'senduser', result: true, cloudtime: now() });
        return;
      }

      if (msg.ret === 'getalllog' || msg.ret === 'getnewlog') {
        const records = msg.record || [];
        if (msg.result && records.length > 0) {
          await upsertAttendance({ sfetch }, clientId, records, employees, offsetMin, thresholds);
          log(`Historical: ${records.length} records`);
          if (msg.to) await saveLastSync({ sfetch }, deviceSn, parseInt(msg.to));
          if (msg.to < msg.count) { send({ cmd: msg.ret, stn: false }); return; }
        }
        log('Historical sync complete. Real-time mode.');
        return;
      }

      log(`Unhandled: ${msg.ret || msg.cmd}`);
    } catch (e) {
      log(`Error: ${e.message}`);
    }
  });

  server.addEventListener('close', () => { log('Disconnected'); deviceSn = null; clientId = null; });
  server.addEventListener('error', (e) => { log(`Error: ${e.message}`); });

  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env) {
    const upgrade = request.headers.get('Upgrade');
    if (upgrade && upgrade.toLowerCase() === 'websocket') {
      return handleWebSocket(request, env);
    }
    return handleRequest(request, env);
  }
};
