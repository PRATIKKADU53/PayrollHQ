const SUPABASE_URL = 'https://ctsthkmrrkoirlzuydmk.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN0c3Roa21ycmtvaXJsenV5ZG1rIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAwOTA2MTksImV4cCI6MjA5NTY2NjYxOX0.EpWHXTigxsD_Id0dYKzs04fD1wW8V5U4DRcNHJLui6M';

async function rpc(fn, params) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      'apikey': ANON_KEY,
      'Authorization': 'Bearer ' + ANON_KEY,
      'Content-Type': 'application/json'
    },
    body: params ? JSON.stringify(params) : '{}'
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(err);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json') && res.status !== 204) return res.json();
  return null;
}

let session = null;
let currentMonth = null;
let attendanceData = {};
let today = new Date();

// --- Login ---

async function loadCompanies() {
  try {
    const data = await rpc('list_companies');
    const sel = document.getElementById('company-select');
    data.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.company_name;
      opt.textContent = c.company_name;
      sel.appendChild(opt);
    });
    sel.disabled = false;
  } catch (e) {
    showLoginError('Failed to load companies');
  }
}

document.getElementById('company-select').addEventListener('change', validateLogin);
document.getElementById('emp-code-input').addEventListener('input', validateLogin);

function validateLogin() {
  const company = document.getElementById('company-select').value;
  const code = document.getElementById('emp-code-input').value.trim();
  document.getElementById('login-btn').disabled = !company || !code;
}

document.getElementById('login-btn').addEventListener('click', async () => {
  const company = document.getElementById('company-select').value;
  const code = document.getElementById('emp-code-input').value.trim();
  if (!company || !code) return;
  const btn = document.getElementById('login-btn');
  btn.disabled = true;
  btn.textContent = 'Signing in...';
  document.getElementById('login-error').textContent = '';

  try {
    const data = await rpc('employee_login', {
      p_company: company,
      p_emp_code: code
    });
    if (!data || data.length === 0) {
      showLoginError('Invalid company or employee ID');
      btn.disabled = false;
      btn.textContent = 'Login';
      return;
    }
    session = {
      clientId: data[0].ret_client_id,
      empCode: data[0].ret_emp_id,
      empName: data[0].ret_emp_name,
      weeklyOff: data[0].ret_weekly_off || 'Thursday',
      companyName: company
    };
    localStorage.setItem('emp_session', JSON.stringify(session));
    enterApp();
  } catch (e) {
    showLoginError('Connection error. Try again.');
    btn.disabled = false;
    btn.textContent = 'Login';
  }
});

function showLoginError(msg) {
  document.getElementById('login-error').textContent = msg;
}

// --- App Entry ---

function enterApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-screen').classList.remove('hidden');
  document.getElementById('header-name').textContent = session.empName;
  document.getElementById('header-code').textContent = 'ID: ' + session.empCode;

  const now = new Date();
  currentMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  loadMonth(currentMonth);
}

document.getElementById('logout-btn').addEventListener('click', () => {
  session = null;
  localStorage.removeItem('emp_session');
  document.getElementById('app-screen').classList.add('hidden');
  document.getElementById('login-screen').classList.remove('hidden');
  document.getElementById('login-btn').disabled = false;
  document.getElementById('login-btn').textContent = 'Login';
});

document.getElementById('prev-month').addEventListener('click', () => {
  const [y, m] = currentMonth.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  currentMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  loadMonth(currentMonth);
});

document.getElementById('next-month').addEventListener('click', () => {
  const [y, m] = currentMonth.split('-').map(Number);
  if (y > today.getFullYear() || (y === today.getFullYear() && m >= today.getMonth() + 1)) return;
  const d = new Date(y, m, 1);
  currentMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  loadMonth(currentMonth);
});

// --- Load Month Data ---

async function loadMonth(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const monthName = new Date(y, m - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
  document.getElementById('month-label').textContent = monthName;

  const canGoNext = !(y > today.getFullYear() || (y === today.getFullYear() && m >= today.getMonth() + 1));
  document.getElementById('next-month').style.opacity = canGoNext ? '1' : '.3';

  try {
    const data = await rpc('get_employee_attendance', {
      p_emp_code: session.empCode,
      p_client_id: session.clientId,
      p_month: monthStr
    });
    attendanceData = {};
    if (data) {
      data.forEach(row => {
        attendanceData[row.date] = row;
      });
    }
  } catch (e) {
    attendanceData = {};
  }
  renderCalendar(monthStr);
}

// --- Render Calendar ---

function renderCalendar(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const firstDay = new Date(y, m - 1, 1).getDay();
  const totalDays = new Date(y, m, 0).getDate();
  const grid = document.getElementById('calendar-grid');
  grid.innerHTML = '';

  const weeklyOffDay = dayNameToIndex(session.weeklyOff);

  let present = 0, absent = 0, halfDay = 0, totalOT = 0;

  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement('div');
    empty.className = 'cal-cell empty-cell';
    grid.appendChild(empty);
  }

  for (let d = 1; d <= totalDays; d++) {
    const dayStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dateObj = new Date(y, m - 1, d);
    const dayOfWeek = dateObj.getDay();
    const cell = document.createElement('div');
    cell.className = 'cal-cell';

    const log = attendanceData[dayStr];

    if (dateObj > today) {
      cell.classList.add('future-day');
    } else if (log) {
      const status = log.status === 'Late' ? 'Present' : log.status;
      if (status === 'Present') present++;
      else if (status === 'Half-Day') halfDay++;
      else if (status === 'Absent') absent++;
      totalOT += (log.overtime || 0);

      cell.classList.add('status-' + status);
      if (status === 'Weekly Off' || dayOfWeek === weeklyOffDay) {
        cell.classList.remove('status-' + status);
        cell.classList.add('status-Weekly-Off');
      }
      if (log.note) cell.classList.add('has-note');
    } else if (dayOfWeek === weeklyOffDay) {
      cell.classList.add('status-Weekly-Off');
    } else {
      cell.classList.add('status-Absent');
      absent++;
    }

    const numSpan = document.createElement('span');
    numSpan.className = 'day-num';
    numSpan.textContent = d;
    cell.appendChild(numSpan);

    const statusSpan = document.createElement('span');
    statusSpan.className = 'day-status';
    if (log && dateObj <= today) {
      statusSpan.textContent = log.status === 'Late' ? 'Late' : log.status === 'Present' ? '' : log.status;
    } else if (dayOfWeek === weeklyOffDay && dateObj <= today) {
      statusSpan.textContent = 'OFF';
    }
    cell.appendChild(statusSpan);

    cell.addEventListener('click', () => openNote(dayStr, log));
    grid.appendChild(cell);
  }

  document.getElementById('stat-present').textContent = present;
  document.getElementById('stat-absent').textContent = absent;
  document.getElementById('stat-halfday').textContent = halfDay;
  document.getElementById('stat-ot').textContent = fmtMins(totalOT);
}

// --- Note Modal ---

function openNote(dayStr, log) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const dateLabel = dateObj.toLocaleString('default', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  document.getElementById('modal-title').textContent = dateLabel;
  document.getElementById('modal-status').textContent = log ? log.status : 'Absent';
  document.getElementById('modal-in').textContent = log && log.in_time ? log.in_time.substring(0, 5) : '--';
  document.getElementById('modal-out').textContent = log && log.out_time ? log.out_time.substring(0, 5) : '--';
  document.getElementById('modal-duration').textContent = log && log.duration ? fmtMins(log.duration) + ' hrs' : '--';
  document.getElementById('modal-note').value = log && log.note ? log.note : '';
  document.getElementById('modal-note').dataset.date = dayStr;
  document.getElementById('save-note-btn').disabled = false;
  document.getElementById('save-note-btn').textContent = 'Save Note';
  document.getElementById('note-modal').classList.add('active');
}

document.getElementById('close-modal-btn').addEventListener('click', () => {
  document.getElementById('note-modal').classList.remove('active');
});

document.getElementById('note-modal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    document.getElementById('note-modal').classList.remove('active');
  }
});

document.getElementById('save-note-btn').addEventListener('click', async () => {
  const date = document.getElementById('modal-note').dataset.date;
  const note = document.getElementById('modal-note').value.trim();
  const btn = document.getElementById('save-note-btn');
  btn.disabled = true;
  btn.textContent = 'Saving...';

  try {
    await rpc('update_attendance_note', {
      p_emp_code: session.empCode,
      p_client_id: session.clientId,
      p_date: date,
      p_note: note
    });
    btn.textContent = 'Saved!';
    if (attendanceData[date]) {
      attendanceData[date].note = note;
    }
    renderCalendar(currentMonth);
    setTimeout(() => {
      document.getElementById('note-modal').classList.remove('active');
    }, 600);
  } catch (e) {
    btn.textContent = 'Failed - Try Again';
    btn.disabled = false;
  }
});

function fmtMins(m) {
  if (!m && m !== 0) return '--';
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h}:${String(min).padStart(2, '0')}`;
}

// Map a day name ('Thursday') to JS getDay() index (Sunday = 0)
function dayNameToIndex(name) {
  const idx = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(name);
  return idx >= 0 ? idx : 4;
}

// --- Init ---

(function init() {
  const saved = localStorage.getItem('emp_session');
  if (saved) {
    session = JSON.parse(saved);
    enterApp();
    return;
  }
  loadCompanies();
})();
