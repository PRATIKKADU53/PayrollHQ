/* ==========================================================================
   PAYROLLHQ - CORE APPLICATION SCRIPT (HYBRID ARCHITECTURE)
   ========================================================================== */

// --- Global Application State ---
let SERVER_URL = ''; // Detected local server URL, e.g. http://localhost:3000
let currentCalendarEmployee = null;
const nowDate = new Date();
let currentCalendarMonth = `${nowDate.getFullYear()}-${(nowDate.getMonth() + 1).toString().padStart(2, '0')}`;
let themeAccentColor = '#8b5cf6';

function fmtHrs(dec) {
  if (!dec && dec !== 0) return '--';
  const m = Math.round(dec * 60);
  return `${Math.floor(m / 60)}:${(m % 60).toString().padStart(2, '0')}`;
}

function fmtMins(m) {
  if (!m && m !== 0) return '--';
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h}:${min.toString().padStart(2, '0')}`;
}

// Map a day name ('Thursday') to JS getDay() index (Sunday = 0)
function dayNameToIndex(name) {
  const idx = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(name);
  return idx >= 0 ? idx : 4;
}

function fmtHM(t) {
  if (!t || t === '--') return '--';
  return t.length > 5 ? t.substring(0, 5) : t;
}

function fmtDate(raw) {
  if (!raw) return '--';
  let parts = raw.split('T')[0].split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  parts = raw.split('/');
  if (parts.length === 3) {
    const a = parseInt(parts[0]), b = parseInt(parts[1]);
    let month, day, year = parts[2];
    if (year.length === 2) year = '20' + year;
    if (a > 12) { day = parts[0]; month = parts[1]; }
    else { month = parts[0]; day = parts[1]; }
    return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
  }
  return raw;
}

// --- Dynamic Theme Swatch Customizer ---
function applyThemeAccent(color) {
  themeAccentColor = color;
  document.documentElement.style.setProperty('--primary-color', color);
  document.documentElement.style.setProperty('--primary-glow', `${color}40`); // Hex alpha opacity 25%
  
  // Highlight active swatch in UI
  document.querySelectorAll('#theme-swatch-picker .swatch').forEach(swatch => {
    if (swatch.dataset.color === color) {
      swatch.classList.add('active');
    } else {
      swatch.classList.remove('active');
    }
  });
}

// Helper to convert images to Base64 in frontend (uses Image+Canvas for reliability)
function loadImageAsBase64(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        resolve(dataUrl);
      } catch (e) {
        console.warn('Logo canvas conversion failed:', e);
        resolve(null);
      }
    };
    img.onerror = (e) => {
      console.warn('Logo image load failed:', e);
      resolve(null);
    };
    // Build absolute URL for reliability
    if (url.startsWith('http') || url.startsWith('data:')) {
      img.src = url;
    } else if (window.location.protocol === 'file:') {
      img.src = url; // relative path works for file://
    } else {
      img.src = `${window.location.origin}/${url.replace(/^\//, '')}`;
    }
  });
}

// Convert a picked image file to a compact PNG data URL for the company logo.
// Downscales to max 600px so report payloads stay small; output is always PNG
// so report generation (jsPDF) can rely on a single format.
function fileToLogoBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('No file selected')); return; }
    if (!/^image\/(png|jpe?g)$/.test(file.type)) { reject(new Error('Please choose a PNG or JPG image')); return; }
    if (file.size > 5 * 1024 * 1024) { reject(new Error('Image too large (max 5 MB)')); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const MAX = 600;
          const scale = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff'; // white backdrop so transparent logos print cleanly
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(new Error('Could not process image: ' + err.message));
        }
      };
      img.onerror = () => reject(new Error('Could not read image file'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

// Global API Dispatcher (server-only)
async function apiGet(path) {
  const headers = {};
  const token = getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${SERVER_URL}${path}`, { headers });
  if (res.ok) return await res.json();
  if (res.status === 401) { clearAuthToken(); location.reload(); }
  const body = await res.json().catch(() => ({}));
  throw new Error(`API failed: ${body.error || res.statusText}`);
}

async function apiPost(path, payload, method = 'POST') {
  const headers = { 'Content-Type': 'application/json' };
  const token = getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${SERVER_URL}${path}`, {
    method,
    headers,
    body: JSON.stringify(payload)
  });
  if (res.ok) return await res.json();
  if (res.status === 401) { clearAuthToken(); location.reload(); }
  const body = await res.json().catch(() => ({}));
  throw new Error(`API failed: ${body.error || res.statusText}`);
}

async function apiPut(path, payload) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${SERVER_URL}${path}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload)
  });
  if (res.ok) return await res.json();
  if (res.status === 401) { clearAuthToken(); location.reload(); }
  const body = await res.json().catch(() => ({}));
  throw new Error(`API failed: ${body.error || res.statusText}`);
}

async function autodetectServer() {
  const host = window.location.host;
  const tryUrl = `http://${host || 'localhost:3000'}`;
  try {
    const res = await fetch(`${tryUrl}/api/license/status`);
    if (res.ok) {
      SERVER_URL = tryUrl;
      console.log(`Node Server detected at ${SERVER_URL}`);
      return;
    }
  } catch (e) {
    try {
      const res = await fetch('http://localhost:3000/api/license/status');
      if (res.ok) {
        SERVER_URL = 'http://localhost:3000';
        console.log("Local Node Server detected on Port 3000");
        return;
      }
    } catch (err) {}
  }
}

// ==================== AUTH & LICENSE HELPERS ====================
function getAuthToken() { return localStorage.getItem('pp_auth_token'); }
function setAuthToken(token) { localStorage.setItem('pp_auth_token', token); }
function clearAuthToken() { localStorage.removeItem('pp_auth_token'); }

function showOverlay(id) {
  document.querySelectorAll('.auth-overlay').forEach(o => o.classList.remove('active'));
  const el = document.getElementById(id);
  if (el) el.classList.add('active');
}

function hideAllOverlays() {
  document.querySelectorAll('.auth-overlay').forEach(o => o.classList.remove('active'));
}

async function checkAuthState() {
  try {
    const licRes = await fetch(`${SERVER_URL}/api/license/status`);
    const licData = await licRes.json();
    if (!licData.activated) return 'activate';

    const token = getAuthToken();
    if (!token) return 'login';

    const verifyRes = await fetch(`${SERVER_URL}/api/auth/verify`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!verifyRes.ok) {
      clearAuthToken();
      return 'login';
    }
    return 'ready';
  } catch (e) {
    return 'activate';
  }
}

function handleLogout() {
  const token = getAuthToken();
  if (token) {
    fetch(`${SERVER_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    }).catch(() => {});
  }
  clearAuthToken();
  location.reload();
}

async function setupAuthForms() {
  document.getElementById('form-activation')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = document.getElementById('activation-key').value.trim();
    const btn = document.getElementById('btn-activate');
    const errEl = document.getElementById('activation-error');
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader-circle"></i> Activating...';
    try {
      const res = await fetch(`${SERVER_URL}/api/license/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });
      const data = await res.json();
      if (data.success) {
        errEl.classList.add('hidden');
        location.reload();
      } else {
        errEl.textContent = data.error || 'Activation failed';
        errEl.classList.remove('hidden');
      }
    } catch (err) {
      errEl.textContent = 'Connection error. Make sure the server is running.';
      errEl.classList.remove('hidden');
    }
    btn.disabled = false;
    btn.innerHTML = '<i data-lucide="unlock"></i> Activate License';
    lucide.createIcons();
  });

  document.getElementById('form-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    const btn = document.getElementById('btn-login');
    const errEl = document.getElementById('login-error');
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader-circle"></i> Signing in...';
    try {
      const res = await fetch(`${SERVER_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (data.success) {
        setAuthToken(data.token);
        errEl.classList.add('hidden');
        location.reload();
      } else {
        errEl.textContent = data.error || 'Invalid credentials';
        errEl.classList.remove('hidden');
      }
    } catch (err) {
      errEl.textContent = 'Connection error. Make sure the server is running.';
      errEl.classList.remove('hidden');
    }
    btn.disabled = false;
    btn.innerHTML = '<i data-lucide="log-in"></i> Sign In';
    lucide.createIcons();
  });

  // Toggle between Login and Register forms
  let showingLogin = true;
  document.getElementById('auth-toggle-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    showingLogin = !showingLogin;
    document.getElementById('form-login').classList.toggle('hidden', !showingLogin);
    document.getElementById('form-register').classList.toggle('hidden', showingLogin);
    document.getElementById('auth-title').textContent = showingLogin ? 'Sign In' : 'Create Account';
    document.getElementById('auth-subtitle').textContent = showingLogin ? 'Sign in to access the payroll portal' : 'Create your admin account';
    document.getElementById('auth-toggle-link').textContent = showingLogin ? 'Create a new account' : 'Already have an account? Sign in';
    document.getElementById('login-error').classList.add('hidden');
  });

  // Registration form
  document.getElementById('form-register')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('reg-username').value.trim();
    const fullName = document.getElementById('reg-fullname').value.trim();
    const password = document.getElementById('reg-password').value;
    const confirm = document.getElementById('reg-confirm').value;
    const btn = document.getElementById('btn-register');
    const errEl = document.getElementById('login-error');
    if (password !== confirm) {
      errEl.textContent = 'Passwords do not match';
      errEl.classList.remove('hidden');
      return;
    }
    if (password.length < 6) {
      errEl.textContent = 'Password must be at least 6 characters';
      errEl.classList.remove('hidden');
      return;
    }
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader-circle"></i> Creating account...';
    try {
      const res = await fetch(`${SERVER_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, fullName })
      });
      const data = await res.json();
      if (data.success) {
        errEl.classList.add('hidden');
        // Switch to login form with success message
        showingLogin = true;
        document.getElementById('form-login').classList.remove('hidden');
        document.getElementById('form-register').classList.add('hidden');
        document.getElementById('auth-title').textContent = 'Sign In';
        document.getElementById('auth-subtitle').textContent = 'Account created! Sign in to continue';
        document.getElementById('auth-toggle-link').textContent = 'Create a new account';
        document.getElementById('login-username').value = username;
      } else {
        const msg = data.error === 'Validation failed' && data.details
          ? data.details.map((d) => d.message).join('; ')
          : data.error || 'Registration failed';
        errEl.textContent = msg;
        errEl.classList.remove('hidden');
      }
    } catch (err) {
      errEl.textContent = 'Connection error: ' + (err.message || 'Server unreachable');
      errEl.classList.remove('hidden');
    }
    btn.disabled = false;
    btn.innerHTML = '<i data-lucide="user-plus"></i> Create Account';
    lucide.createIcons();
  });

  // Add logout button to sidebar
  const sidebarFooter = document.querySelector('.sidebar-footer');
  if (sidebarFooter) {
    const logoutBtn = document.createElement('button');
    logoutBtn.className = 'btn btn-xs btn-outline w-full mt-2';
    logoutBtn.innerHTML = '<i data-lucide="log-out"></i> Sign Out';
    logoutBtn.addEventListener('click', handleLogout);
    sidebarFooter.appendChild(logoutBtn);
    lucide.createIcons();
  }
}
// --- Dynamic Core Controllers & UI Renderers ---

// Update Live clock UI
function startClock() {
  const timeEl = document.getElementById('live-time');
  const dateEl = document.getElementById('live-date');
  
  setInterval(() => {
    const now = new Date();
    let hh = now.getHours();
    let mm = now.getMinutes().toString().padStart(2, '0');
    let ss = now.getSeconds().toString().padStart(2, '0');
    let ampm = hh >= 12 ? 'PM' : 'AM';
    hh = hh % 12 || 12;
    hh = hh.toString().padStart(2, '0');
    timeEl.textContent = `${hh}:${mm}:${ss} ${ampm}`;
    
    const options = { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' };
    dateEl.textContent = now.toLocaleDateString('en-IN', options);
  }, 1000);
}

// Toast notification helper
function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.style.position = 'fixed';
  toast.style.bottom = '24px';
  toast.style.right = '24px';
  toast.style.padding = '12px 24px';
  toast.style.borderRadius = '8px';
  toast.style.zIndex = '999';
  toast.style.fontSize = '13px';
  toast.style.fontWeight = '600';
  toast.style.boxShadow = '0 10px 30px rgba(0,0,0,0.5)';
  toast.style.border = '1px solid rgba(255, 255, 255, 0.08)';
  toast.style.transition = 'all 0.3s ease';
  
  if (type === 'success') {
    toast.style.backgroundColor = 'var(--emerald-glow)';
    toast.style.color = 'var(--emerald)';
  } else if (type === 'error') {
    toast.style.backgroundColor = 'var(--rose-glow)';
    toast.style.color = 'var(--rose)';
  } else {
    toast.style.backgroundColor = 'var(--cyan-glow)';
    toast.style.color = 'var(--cyan)';
  }

  toast.textContent = message;
  document.body.appendChild(toast);
  
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// 1. DASHBOARD CONTROLLER
async function loadDashboard() {
  const employees = await apiGet('/api/employees');
  const todayStr = new Date().toISOString().split('T')[0];
  const attendance = await apiGet('/api/attendance?date=' + todayStr);
  const loans = await apiGet('/api/loans');
  const settings = await apiGet('/api/settings');

  document.getElementById('stat-total-emp').textContent = employees.length;

  const todayLogs = attendance.filter(a => a.date === todayStr);
  const clockedIn = todayLogs.filter(a => a.in && !a.out).length;
  const fullyPresent = todayLogs.filter(a => a.in && a.out).length;
  document.getElementById('stat-active-punches').textContent = `${clockedIn + fullyPresent} / ${employees.length}`;

  let payrollEstimate = 0;
  employees.forEach(e => {
    if (e.salary.type === 'Hourly') {
      payrollEstimate += (160 * e.salary.hourlyRate);
    } else {
      payrollEstimate += (e.salary.basic);
    }
  });
  document.getElementById('stat-payroll-cost').textContent = `₹${payrollEstimate.toLocaleString('en-IN')}`;

  // removed loan dashboard widgets

  document.getElementById('snap-shift').textContent = `${settings.rules.workStart} - ${settings.rules.workEnd}`;
  document.getElementById('snap-grace').textContent = `${settings.rules.gracePeriod} Mins`;
  const bonusAmt = settings.rules.attendanceBonusAmount || 2000;
  document.getElementById('snap-late-title').textContent = `Late Arrival Rule (${settings.rules.workStart})`;
  document.getElementById('snap-early-title').textContent = `Early Departure Rule (${settings.rules.workEnd})`;
  const deductPct = settings.rules.deductPercent ?? 50;
  document.getElementById('snap-late-ded').textContent = `≥ ${settings.rules.latePenaltyMin} min = ${deductPct}% Hourly Wage Deducted`;
  document.getElementById('snap-early-ded').textContent = `≥ ${settings.rules.earlyPenaltyMin} min = ${deductPct}% Hourly Wage Deducted`;
  document.getElementById('snap-bonus-title').textContent = `Attendance Bonus (${fmtINR(bonusAmt)})`;
  document.getElementById('snap-bonus-value').textContent = fmtINR(bonusAmt);
  document.getElementById('snap-weekly-off').textContent = settings.rules.weeklyOff || 'Thursday';

  const feedContainer = document.getElementById('today-attendance-feed');
  feedContainer.innerHTML = '';

  const activePunches = attendance.filter(a => a.date === todayStr);
  
  if (activePunches.length === 0) {
    feedContainer.innerHTML = `
      <div class="empty-state py-4 text-center">
        <i data-lucide="alert-circle" class="text-muted"></i>
        <p class="mt-2 text-muted">No punches clocked today yet.</p>
      </div>`;
    lucide.createIcons();
    return;
  }

  activePunches.forEach(log => {
    const emp = employees.find(e => e.id === log.empCode);
    if (!emp) return;

    const penaltyDisplay = log.deductions > 0 ? `<span class="feed-duration text-rose">-₹${log.deductions} penalty</span>` : '';
    const row = document.createElement('div');
    row.className = 'today-feed-row';
    row.innerHTML = `
      <div class="feed-emp-details">
        <div class="feed-avatar">${emp.avatar}</div>
        <div class="feed-info">
          <span class="feed-name">${emp.name}</span>
          <span class="feed-code">${emp.id} • ${emp.designation}</span>
        </div>
      </div>
      <div class="feed-punches">
        <span class="feed-time-text text-indigo">IN: ${log.in || '--'} • OUT: ${log.out || '--'}</span>
        <span class="feed-duration">${log.duration ? fmtMins(log.duration) + ' Hrs worked' : 'Active Duty'}${penaltyDisplay ? ' • ' + penaltyDisplay : ''}</span>
      </div>`;
    feedContainer.appendChild(row);
  });
  
  lucide.createIcons();
}

async function loadLoanDashboard() {
  // Loan dashboard widgets removed
}

function showEmployeePickerModal(employees, onSelect) {
  const modal = document.getElementById('modal-emp-picker');
  const select = document.getElementById('emp-picker-select');
  const btnConfirm = document.getElementById('btn-confirm-emp-picker');

  select.innerHTML = '<option value="">— Choose an employee —</option>' +
    employees.map(e => `<option value="${e.id}">${e.id} - ${e.name}</option>`).join('');

  modal.classList.add('active');
  setTimeout(() => select.focus(), 50);

  function close() { modal.classList.remove('active'); }

  const onConfirm = () => {
    const empId = select.value;
    if (!empId) { showToast('Please select an employee', 'warning'); return; }
    const emp = employees.find(e => e.id === empId);
    if (emp) onSelect(emp);
    close();
  };

  select.addEventListener('keydown', (e) => { if (e.key === 'Enter') onConfirm(); if (e.key === 'Escape') close(); });

  btnConfirm.addEventListener('click', onConfirm);
  document.getElementById('btn-cancel-emp-picker').addEventListener('click', close);
  document.getElementById('close-emp-picker').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
}

// 2. EMPLOYEES DIRECTORY CONTROLLER
async function loadEmployees() {
  const employees = await apiGet('/api/employees');
  const searchVal = document.getElementById('search-emp').value.toLowerCase();
  const filterDept = document.getElementById('filter-dept').value;

  const tableBody = document.getElementById('employees-table-body');
  tableBody.innerHTML = '';

  const filtered = employees.filter(emp => {
    const matchesSearch = emp.name.toLowerCase().includes(searchVal) || 
                          emp.id.toLowerCase().includes(searchVal) ||
                          emp.designation.toLowerCase().includes(searchVal);
    const matchesDept = !filterDept || emp.department === filterDept;
    return matchesSearch && matchesDept;
  });

  if (filtered.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-muted">No employees registered.</td></tr>`;
    return;
  }

  filtered.forEach(emp => {
    const tr = document.createElement('tr');
    
    // Display different descriptions for hourly rates vs fixed
    let rateText = '';
    if (emp.salary.type === 'Hourly') {
      rateText = `<span class="badge badge-cyan">₹${emp.salary.hourlyRate}/Hr</span>`;
    } else {
      rateText = `₹${emp.salary.basic.toLocaleString('en-IN')}`;
    }

    tr.innerHTML = `
      <td><span class="badge badge-indigo">${emp.id}</span></td>
      <td>
        <div class="emp-cell">
          <div class="user-avatar">${emp.avatar}</div>
          <div class="emp-info">
            <span class="emp-name-txt">${emp.name}</span>
            <span class="emp-code-txt">${emp.contact}</span>
          </div>
        </div>
      </td>
      <td>
        <div class="emp-info">
          <span class="font-semibold">${emp.designation}</span>
          <span class="text-muted small-text">${emp.department}</span>
        </div>
      </td>
      <td>${rateText}</td>
      <td>
        <div class="flex flex-row" style="gap:4px;">
          <span class="badge ${emp.compliance.pf ? 'badge-emerald' : 'badge-rose'}">PF</span>
          <span class="badge ${emp.compliance.esi ? 'badge-emerald' : 'badge-rose'}">ESI</span>
          <span class="badge badge-cyan">${emp.compliance.ptState}</span>
        </div>
      </td>
      <td>
        <div class="emp-info">
          <span class="font-semibold">${emp.bank.name}</span>
          <span class="text-muted small-text">${emp.bank.account}</span>
        </div>
      </td>
      <td class="text-right">
        <div class="action-btns-cell">
          <button class="action-icon-btn btn-edit" data-id="${emp.id}" title="Edit Profile"><i data-lucide="edit-3"></i></button>
          <button class="action-icon-btn btn-delete" data-id="${emp.id}" title="Delete Profile"><i data-lucide="trash-2"></i></button>
        </div>
      </td>`;
    tableBody.appendChild(tr);
  });

  document.querySelectorAll('.btn-edit').forEach(btn => {
    btn.addEventListener('click', () => openEmployeeForm('EDIT', btn.dataset.id));
  });

  document.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', () => deleteEmployee(btn.dataset.id));
  });

  lucide.createIcons();
}

async function deleteEmployee(id) {
  if (confirm(`Are you absolutely sure you want to delete Employee ${id}? This deletes all their attendance logs and loans permanently.`)) {
    const res = await apiPost(`/api/employees/${id}`, {}, 'DELETE');
    if (res.success) {
      showToast(res.message);
      loadEmployees();
    } else {
      showToast(res.error, 'error');
    }
  }
}

// 3. ATTENDANCE CONTROLLER & CALENDAR
async function loadAttendancePortal() {
  const employees = await apiGet('/api/employees');
  const todayStr = new Date().toISOString().split('T')[0];
  const attendance = await apiGet('/api/attendance?date=' + todayStr);

  const cardsContainer = document.getElementById('attendance-status-cards');
  cardsContainer.innerHTML = '';

  if (employees.length === 0) {
    cardsContainer.innerHTML = `<div class="card glass text-center py-4 text-muted w-full" style="grid-column: 1/-1;">Please register employees to configure attendance logs.</div>`;
    return;
  }

  employees.forEach(emp => {
    const log = attendance.find(a => a.empCode === emp.id && a.date === todayStr);
    
    let statusLabel = 'Absent';
    let statusClass = 'badge-rose';
    let firstIn = '--';
    let lastOut = '--';
    let workedHrs = '--';

    if (log) {
      statusLabel = log.status;
      firstIn = log.in || '--';
      lastOut = log.out || '--';
      workedHrs = log.duration ? `${fmtMins(log.duration)} Hrs` : 'Active';
      
      if (log.status === 'Present') statusClass = 'badge-emerald';
      else if (log.status === 'Late') statusClass = 'badge-amber';
      else if (log.status === 'Half-Day') statusClass = 'badge-cyan';
    }

    const card = document.createElement('div');
    card.className = 'card glass att-card';
    const deductionAmt = log ? log.deductions : 0;
    const lateLabel = log && log.status === 'Late' ? `<span class="text-rose font-semibold small-text">Penalty: -₹${deductionAmt}</span>` : '';
    const earlyLabel = log && log.out && log.deductions > 0 && log.status !== 'Late' ? `<span class="text-rose font-semibold small-text">Penalty: -₹${deductionAmt}</span>` : '';

    card.innerHTML = `
      <div class="att-card-header">
        <div class="att-profile">
          <div class="att-avatar">${emp.avatar}</div>
          <div class="emp-info">
            <span class="font-bold">${emp.name}</span>
            <span class="text-muted small-text">${emp.id} • ${emp.designation}</span>
          </div>
        </div>
        <span class="badge ${statusClass}">${statusLabel}</span>
      </div>
      <div class="att-card-body">
        <div class="att-log-row">
          <span class="att-log-label">First Punch IN:</span>
          <span class="att-log-value ${firstIn === '--' ? 'null' : ''}">${firstIn}</span>
        </div>
        <div class="att-log-row">
          <span class="att-log-label">Last Punch OUT:</span>
          <span class="att-log-value ${lastOut === '--' ? 'null' : ''}">${lastOut}</span>
        </div>
        <div class="att-log-row">
          <span class="att-log-label">Duration Worked:</span>
          <span class="att-log-value text-indigo">${workedHrs}</span>
        </div>
        ${(lateLabel || earlyLabel) ? `<div class="att-log-row"><span class="att-log-label">Penalty Deducted:</span><span class="att-log-value text-rose font-semibold">-₹${deductionAmt}</span></div>` : ''}
      </div>`;
      
    card.addEventListener('click', () => openMonthlyCalendarModal(emp));
    cardsContainer.appendChild(card);
  });
}

// Add month navigation event listeners
document.getElementById('cal-prev')?.addEventListener('click', () => changeMonth(-1));
document.getElementById('cal-next')?.addEventListener('click', () => changeMonth(1));

function changeMonth(delta) {
  const [yearStr, monthStr] = currentCalendarMonth.split('-');
  let year = parseInt(yearStr);
  let month = parseInt(monthStr) - 1; // 0-indexed
  const date = new Date(year, month + delta);
  year = date.getFullYear();
  month = date.getMonth();
  const newMonthStr = (month + 1).toString().padStart(2, '0');
  currentCalendarMonth = `${year}-${newMonthStr}`;
  
  const picker = document.getElementById('cal-month-picker');
  if (picker) picker.value = currentCalendarMonth;
  
  document.getElementById('cal-current-month').textContent = date.toLocaleString('default', { month: 'long', year: 'numeric' });
  renderCalendarGrid();
}

// 4. MONTHLY GRID CALENDAR COMPILER
async function openMonthlyCalendarModal(employee) {
  currentCalendarEmployee = employee;
  document.getElementById('cal-emp-name').textContent = employee.name;
  document.getElementById('cal-emp-meta').textContent = `${employee.id} • ${employee.department} (${employee.designation})`;
  
  // Default to current month instead of hardcoded May 2026
  const now = new Date();
  const curYear = now.getFullYear();
  const curMonth = (now.getMonth() + 1).toString().padStart(2, '0');
  currentCalendarMonth = `${curYear}-${curMonth}`;
  
  const picker = document.getElementById('cal-month-picker');
  if (picker) picker.value = currentCalendarMonth;
  
  document.getElementById('cal-current-month').textContent = now.toLocaleString('default', { month: 'long', year: 'numeric' });
  
  await renderCalendarGrid();
  document.getElementById('modal-calendar').classList.add('active');
}

// Update renderCalendarGrid to support edit on cell click
async function renderCalendarGrid() {
  const grid = document.getElementById('calendar-days-grid');
  grid.innerHTML = '';

  const attendance = await apiGet(`/api/attendance?empCode=${encodeURIComponent(currentCalendarEmployee.id)}&month=${encodeURIComponent(currentCalendarMonth)}`);
  const settings = await apiGet('/api/settings');
  const weeklyOffDay = dayNameToIndex(settings.rules.weeklyOff);
  
  const [yearStr, monthStr] = currentCalendarMonth.split('-');
  const year = parseInt(yearStr);
  const monthIdx = parseInt(monthStr) - 1;

  const firstDay = new Date(year, monthIdx, 1).getDay();
  const totalDays = new Date(year, monthIdx + 1, 0).getDate();

  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement('div');
    empty.className = 'calendar-day-cell empty';
    grid.appendChild(empty);
  }

  for (let d = 1; d <= totalDays; d++) {
    const dayStr = `${yearStr}-${monthStr}-${d.toString().padStart(2, '0')}`;
    const dateObj = new Date(year, monthIdx, d);
    const dayOfWeek = dateObj.getDay();

    const cell = document.createElement('div');
    cell.className = 'calendar-day-cell';
    
    const numSpan = document.createElement('span');
    numSpan.className = 'day-number';
    numSpan.textContent = d;
    cell.appendChild(numSpan);

    const log = attendance.find(a => a.empCode === currentCalendarEmployee.id && a.date === dayStr);
    const dot = document.createElement('span');
    dot.className = 'day-cell-dot';
    
    const tooltip = document.createElement('div');
    tooltip.className = 'tooltip-box';
    
    if (log) {
      const hasBoth = log.in && log.out;
      const hasOne = (log.in || log.out) && !(log.in && log.out);
      if (hasBoth) {
        cell.classList.add('both-punches');
        tooltip.innerHTML = `<strong>${log.status === 'Late' ? 'Late Entry' : 'Present'}</strong><br>IN: ${log.in}<br>OUT: ${log.out}<br>Worked: ${fmtMins(log.duration)} hrs${log.deductions > 0 ? `<br>Penalty: ₹${log.deductions}` : ''}`;
      } else if (hasOne) {
        cell.classList.add('one-punch');
        const p = log.in || log.out;
        tooltip.innerHTML = `<strong>Partial Day</strong><br>Punch: ${p}<br>Only one clock log recorded`;
      } else {
        cell.classList.add('absent');
        tooltip.innerHTML = `<strong>Absent (No Clock Log)</strong><br>Unpaid Leave`;
      }
      cell.appendChild(dot);
      cell.appendChild(tooltip);
    } else if (dayOfWeek === weeklyOffDay) {
      cell.classList.add('weekly-off');
      tooltip.innerHTML = `<strong>${settings.rules.weeklyOff} Off Day</strong><br>Weekly Day Off`;
      cell.appendChild(tooltip);
    } else {
      const todayLimit = new Date();
      let joinedDate = new Date(currentCalendarEmployee.doj);
      
      const empPunches = attendance.filter(a => a.empCode === currentCalendarEmployee.id);
      if (empPunches.length > 0) {
        const dates = empPunches.map(a => a.date);
        dates.sort();
        const minPunchDate = new Date(dates[0]);
        if (minPunchDate < joinedDate) {
          joinedDate = minPunchDate;
        }
      }
      
      if (dateObj > todayLimit) {
        tooltip.innerHTML = `<strong>Upcoming Date</strong>`;
      } else if (dateObj < joinedDate) {
        tooltip.innerHTML = `<strong>Prior to Joining</strong>`;
      } else {
        cell.classList.add('absent');
        tooltip.innerHTML = `<strong>Absent (No Clock Log)</strong><br>Unpaid Leave`;
        cell.appendChild(dot);
      }
      cell.appendChild(tooltip);
    }

    // --- INLINE EDIT: single-click to edit IN/OUT ---
    cell.style.cursor = 'pointer';
    cell.title = 'Click to edit punch times';
    cell.addEventListener('click', () => {
          const existingLog = attendance.find(a => a.empCode === currentCalendarEmployee.id && a.date === dayStr);
          
          document.getElementById('edit-day-emp-code').value = currentCalendarEmployee.id;
          document.getElementById('edit-day-emp-name').value = `${currentCalendarEmployee.id} - ${currentCalendarEmployee.name}`;
          document.getElementById('edit-day-date').value = dayStr;
          
          let inVal = '';
          let outVal = '';
          if (existingLog) {
            inVal = existingLog.in ? existingLog.in.substring(0, 5) : '';
            outVal = existingLog.out ? existingLog.out.substring(0, 5) : '';
            document.getElementById('edit-day-absent').checked = false;
          } else {
            inVal = '';
            outVal = '';
            document.getElementById('edit-day-absent').checked = true;
          }
          
          document.getElementById('edit-day-in').value = inVal;
          document.getElementById('edit-day-out').value = outVal;
          
          const toggleInputs = () => {
            const isAbsent = document.getElementById('edit-day-absent').checked;
            document.getElementById('edit-day-in').disabled = isAbsent;
            document.getElementById('edit-day-out').disabled = isAbsent;
            if (isAbsent) {
              document.getElementById('edit-day-in').required = false;
            } else {
              document.getElementById('edit-day-in').required = true;
            }
          };
          toggleInputs();
          
          const checkEl = document.getElementById('edit-day-absent');
          const newCheckEl = checkEl.cloneNode(true);
          checkEl.parentNode.replaceChild(newCheckEl, checkEl);
          newCheckEl.addEventListener('change', toggleInputs);
          
          document.getElementById('modal-edit-day-attendance').classList.add('active');
        });

    grid.appendChild(cell);
  }
}

// 5. LOANS & ADVANCES LEDGER
let currentSlideLoan = null;
let editingTxnId = null;
let editingTxnIndex = -1;

async function loadLoansLedger() {
  const employees = await apiGet('/api/employees');
  const loans = await apiGet('/api/loans');

  const tableBody = document.getElementById('loans-table-body');
  tableBody.innerHTML = '';

  if (loans.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="8" class="text-center py-4 text-muted">No advances logged in the ledger.</td></tr>`;
    lucide.createIcons();
    return;
  }

  loans.forEach(loan => {
    const emp = employees.find(e => e.id === loan.empCode);
    const empName = emp ? emp.name : 'Unknown Employee';
    const outstanding = loan.outstanding || 0;
    const transactions = loan.transactions || [];
    
    const lastTxn = transactions.length > 0 ? transactions[transactions.length - 1] : null;

    let statusLabel = 'Active';
    let statusClass = 'badge-amber';
    if (outstanding <= 0) {
      statusLabel = 'Settled';
      statusClass = 'badge-emerald';
    }

    const tr = document.createElement('tr');
    tr.style.cursor = 'pointer';
    tr.dataset.empCode = loan.empCode;
    tr.dataset.loanId = loan.id;
    tr.innerHTML = `
      <td>
        <div class="emp-info">
          <span class="font-semibold">${empName}</span>
          <span class="text-muted small-text">${loan.empCode}</span>
        </div>
      </td>
      <td><span class="badge badge-indigo">${loan.id}</span></td>
      <td class="text-rose font-semibold">₹${(loan.totalGiven || 0).toLocaleString('en-IN')}</td>
      <td class="text-emerald font-semibold">₹${(loan.totalReceived || 0).toLocaleString('en-IN')}</td>
      <td class="font-bold ${outstanding > 0 ? 'text-rose' : 'text-emerald'}">₹${outstanding.toLocaleString('en-IN')}</td>
      <td><span class="badge ${statusClass}">${statusLabel}</span></td>
      <td class="small-text text-muted">${lastTxn ? fmtDate(lastTxn.date) : '--'}</td>
      <td class="text-right">
        <div class="loan-actions-dropdown">
          <button class="loan-action-btn manage" data-id="${loan.id}" data-emp="${loan.empCode}" title="Manage Advances"><i data-lucide="chevron-right"></i> Manage</button>
          <button class="action-icon-btn btn-delete-loan text-rose" data-id="${loan.id}" title="Delete"><i data-lucide="trash-2"></i></button>
        </div>
      </td>`;
    tableBody.appendChild(tr);

    tr.addEventListener('click', (e) => {
      if (e.target.closest('.loan-action-btn') || e.target.closest('.action-icon-btn')) return;
      openSlideLoanPanel(loan.empCode, loan.id).catch(err => showToast(err.message, 'error'));
    });
  });

  document.querySelectorAll('.loan-action-btn.manage').forEach(btn => {
    btn.addEventListener('click', () => openSlideLoanPanel(btn.dataset.emp, btn.dataset.id).catch(err => showToast(err.message, 'error')));
  });

  document.querySelectorAll('.btn-delete-loan').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const loanId = btn.dataset.id;
      if (confirm(`Delete this loan record? All transactions will be removed.`)) {
        try {
          const res = await apiPost(`/api/loans/${loanId}`, {}, 'DELETE');
          if (res && res.error) {
            showToast(res.error, 'error');
          } else {
            showToast('Loan deleted');
            loadLoansLedger();
            loadLoanDashboard();
          }
        } catch (err) {
          showToast(err.message || 'Failed to delete loan', 'error');
        }
      }
    });
  });

  lucide.createIcons();
}

// --- Slide-Over Panel ---
async function openSlideLoanPanel(empCode, loanId) {
  try {
    const employees = await apiGet('/api/employees');
    const loans = await apiGet('/api/loans');
    const loan = loans.find(l => l.id === loanId);
    const emp = employees.find(e => e.id === empCode);

    if (!loan || !emp) {
      showToast('Could not find loan or employee data', 'error');
      return;
    }

    currentSlideLoan = loan;
    editingTxnId = null;
    editingTxnIndex = -1;

    const now = new Date();
    const monthName = now.toLocaleString('default', { month: 'long', year: 'numeric' });

    document.getElementById('slide-emp-name').textContent = `${emp.name} (${emp.id})`;
    document.getElementById('slide-current-month').textContent = monthName;
    document.getElementById('slide-outstanding').textContent = `₹${(loan.outstanding || 0).toLocaleString('en-IN')}`;
    document.getElementById('slide-loan-id').value = loanId;
    document.getElementById('slide-emp-code').value = empCode;
    document.getElementById('slide-loan-title').textContent = `Loan: ${loan.id}`;
    document.getElementById('slide-loan-subtitle').textContent = `${emp.name} • ${emp.designation || ''}`;

    document.getElementById('slide-txn-amount').value = '';
    document.getElementById('slide-txn-date').value = new Date().toISOString().split('T')[0];
    document.getElementById('slide-txn-notes').value = '';

    renderSlideTransactionHistory(loan);

    document.getElementById('slide-loan-panel').classList.add('active');
    lucide.createIcons();
  } catch (err) {
    showToast('Failed to open advance panel: ' + err.message, 'error');
  }
}

function openSlidePanelNew(empCode, empName) {
  currentSlideLoan = { empCode, id: null, transactions: [], outstanding: 0, totalGiven: 0, totalReceived: 0 };
  editingTxnId = null;
  editingTxnIndex = -1;

  const now = new Date();
  const monthName = now.toLocaleString('default', { month: 'long', year: 'numeric' });

  document.getElementById('slide-emp-name').textContent = `${empName} (${empCode})`;
  document.getElementById('slide-current-month').textContent = monthName;
  document.getElementById('slide-outstanding').textContent = '₹0';
  document.getElementById('slide-loan-id').value = '';
  document.getElementById('slide-emp-code').value = empCode;
  document.getElementById('slide-loan-title').textContent = 'New Advance Account';
  document.getElementById('slide-loan-subtitle').textContent = `${empName}`;

  document.getElementById('slide-txn-amount').value = '';
  document.getElementById('slide-txn-date').value = new Date().toISOString().split('T')[0];
  document.getElementById('slide-txn-notes').value = '';

  document.getElementById('slide-txn-count').textContent = '0';
  document.getElementById('slide-txn-history').innerHTML = `
    <div class="empty-state py-4 text-center">
      <i data-lucide="clock" class="text-muted"></i>
      <p class="mt-2 text-muted small">No transactions yet. Use ADD LOAN to start.</p>
    </div>`;

  document.getElementById('slide-loan-panel').classList.add('active');
  lucide.createIcons();
}

function closeSlideLoanPanel() {
  document.getElementById('slide-loan-panel').classList.remove('active');
  currentSlideLoan = null;
  editingTxnId = null;
  editingTxnIndex = -1;
}

function renderSlideTransactionHistory(loan) {
  const transactions = (loan.transactions || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const body = document.getElementById('slide-txn-history');
  const count = document.getElementById('slide-txn-count');

  count.textContent = transactions.length;

  if (transactions.length === 0) {
    body.innerHTML = `
      <div class="empty-state py-4 text-center">
        <i data-lucide="clock" class="text-muted"></i>
        <p class="mt-2 text-muted small">No transactions yet</p>
      </div>`;
    return;
  }

  body.innerHTML = '';
  transactions.forEach(txn => {
    const isGiven = txn.type === 'LOAN_GIVEN';
    const div = document.createElement('div');
    div.className = 'txn-entry';
    div.innerHTML = `
      <div class="txn-badge ${isGiven ? 'given' : 'received'}">
        <i data-lucide="${isGiven ? 'arrow-up-right' : 'arrow-down-left'}"></i>
      </div>
      <div class="txn-info">
        <div class="txn-top">
          <span class="txn-type-label">${isGiven ? 'Loan Given' : 'Loan Repaid'}</span>
          <span class="txn-amount ${isGiven ? 'given' : 'received'}">${isGiven ? '+' : '-'}₹${txn.amount.toLocaleString('en-IN')}</span>
        </div>
        <div class="txn-bottom">
          <span class="txn-date">${fmtDate(txn.date)}${txn.payrollMonth ? ` • Payroll: ${txn.payrollMonth}` : ''}</span>
          <div class="txn-actions">
            <button class="edit-txn" data-id="${txn.id}" title="Edit"><i data-lucide="edit-3" style="width:14px;height:14px;"></i></button>
            <button class="delete-txn" data-id="${txn.id}" title="Delete"><i data-lucide="trash-2" style="width:14px;height:14px;"></i></button>
          </div>
        </div>
        ${txn.note ? `<div class="txn-notes">${txn.note}</div>` : ''}
      </div>`;
    body.appendChild(div);
  });

  body.querySelectorAll('.edit-txn').forEach(btn => {
    btn.addEventListener('click', () => editTransaction(btn.dataset.id));
  });

  body.querySelectorAll('.delete-txn').forEach(btn => {
    btn.addEventListener('click', () => deleteTransaction(btn.dataset.id));
  });

  lucide.createIcons();
}

async function editTransaction(txnId) {
  const loan = currentSlideLoan;
  if (!loan) return;
  const txns = loan.transactions || [];
  const txn = txns.find(t => t.id === txnId);
  if (!txn) return;

  editingTxnId = txnId;
  editingTxnIndex = txns.indexOf(txn);
  document.getElementById('slide-txn-amount').value = txn.amount;
  document.getElementById('slide-txn-date').value = txn.date;
  document.getElementById('slide-txn-notes').value = txn.note || '';
  document.getElementById('slide-loan-title').textContent = 'Edit Transaction';
}

async function deleteTransaction(txnId) {
  if (!confirm('Delete this transaction?')) return;
  try {
    const res = await apiPost(`/api/loans/transaction/${txnId}`, {}, 'DELETE');
    if (res && res.loan) {
      showToast('Transaction deleted');
      currentSlideLoan = res.loan;
      renderSlideTransactionHistory(res.loan);
      updateSlideSummary(res.loan);
      loadLoansLedger();
      loadLoanDashboard();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateSlideSummary(loan) {
  document.getElementById('slide-outstanding').textContent = `₹${(loan.outstanding || 0).toLocaleString('en-IN')}`;
}

async function handleLoanTransaction(type) {
  const empCode = document.getElementById('slide-emp-code').value;
  let loanId = document.getElementById('slide-loan-id').value;
  const amount = parseInt(document.getElementById('slide-txn-amount').value);
  const date = document.getElementById('slide-txn-date').value;
  const note = document.getElementById('slide-txn-notes').value;

  if (!amount || amount <= 0) {
    showToast('Please enter a valid amount', 'error');
    return;
  }

  if (editingTxnId) {
    try {
      const res = await apiPut(`/api/loans/transaction/${editingTxnId}`, { amount, date, note, loanId, txnIndex: editingTxnIndex });
      if (res && res.loan) {
        showToast('Transaction updated');
        currentSlideLoan = res.loan;
        editingTxnId = null;
        editingTxnIndex = -1;
        document.getElementById('slide-loan-title').textContent = `Loan Account: ${loanId || res.loan.id}`;
        document.getElementById('slide-txn-amount').value = '';
        document.getElementById('slide-txn-notes').value = '';
        renderSlideTransactionHistory(res.loan);
        updateSlideSummary(res.loan);
        loadLoansLedger();
        loadLoanDashboard();
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  try {
    const res = await apiPost('/api/loans/transaction', { empCode, type, amount, date, note });
    if (res && res.loan) {
      const label = type === 'LOAN_GIVEN' ? 'Loan issued' : 'Repayment recorded';
      showToast(`${label}: ₹${amount.toLocaleString('en-IN')}`);
      currentSlideLoan = res.loan;
      document.getElementById('slide-txn-amount').value = '';
      document.getElementById('slide-txn-notes').value = '';
      document.getElementById('slide-loan-id').value = res.loan.id;
      renderSlideTransactionHistory(res.loan);
      updateSlideSummary(res.loan);
      loadLoansLedger();
      loadLoanDashboard();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// 6. PAYROLL SHEET ENGINE
let CURRENT_PAYROLL_DATA = null;
let BONUS_AMOUNT = 2000; // populated from settings; attendance bonus toggle uses this

// Format a number as Indian Rupees, e.g. fmtINR(123456) -> "₹1,23,456"
function fmtINR(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN');
}

async function togglePaid(empId, month, cb) {
  const paid = cb.checked;
  const res = await apiPut('/api/payroll/paid', { month, empId, paid });
  if (res.success) {
    if (CURRENT_PAYROLL_DATA && CURRENT_PAYROLL_DATA.records) {
      const rec = CURRENT_PAYROLL_DATA.records.find(r => r.empId === empId);
      if (rec) rec.paid = paid;
    }
    // Update the status badge in the same row
    const badge = cb.closest('tr').querySelector('.paid-status-badge');
    if (badge) {
      badge.className = `badge ${paid ? 'badge-emerald' : 'badge-rose'} paid-status-badge`;
      badge.textContent = paid ? 'Paid' : 'Unpaid';
    }
    showToast(`${empId} → ${paid ? 'Paid' : 'Unpaid'}`);
  } else {
    cb.checked = !paid;
    showToast('Failed to update paid status', 'error');
  }
}

async function executePayrollCalculation() {
  const targetMonth = document.getElementById('payroll-month').value;
  CURRENT_PAYROLL_DATA = await apiPost('/api/payroll/calculate', { month: targetMonth });

  // Load the configured attendance bonus amount from settings
  try {
    const settings = await apiGet('/api/settings');
    BONUS_AMOUNT = settings.rules && settings.rules.attendanceBonusAmount ? settings.rules.attendanceBonusAmount : 2000;
  } catch (_) { BONUS_AMOUNT = 2000; }

  // Merge existing paid status from server
  let existingPaidMap = {};
  try {
    const lockedPayrolls = await apiGet('/api/payroll');
    const lockedMonth = (lockedPayrolls || []).find(p => p.month === targetMonth);
    if (lockedMonth) {
      lockedMonth.records.forEach(r => { existingPaidMap[r.empId] = r.paid; });
    }
  } catch (_) {}

  if (CURRENT_PAYROLL_DATA.records) {
    CURRENT_PAYROLL_DATA.records.forEach(r => {
      if (existingPaidMap[r.empId] === true) r.paid = true;
      else if (existingPaidMap[r.empId] === false) r.paid = false;
    });
  }

  const tableBody = document.getElementById('payroll-table-body');
  tableBody.innerHTML = '';

  if (!CURRENT_PAYROLL_DATA.records || CURRENT_PAYROLL_DATA.records.length === 0) {
    tableBody.innerHTML = `<tr><td colspan="13" class="text-center py-4 text-muted">Failed to parse calculations data.</td></tr>`;
    return;
  }

  CURRENT_PAYROLL_DATA.records.forEach(rec => {
    const tr = document.createElement('tr');
    
    const isPaid = rec.paid === true;

    let basicDesc = '';
    if (rec.salaryType === 'Hourly') {
      basicDesc = `<div>₹${rec.basic.toLocaleString('en-IN')}</div><div class="text-muted small-text">${fmtHrs(rec.totalHours)} hrs @ ₹${rec.hourlyRate}/Hr</div>`;
    } else {
      basicDesc = `₹${rec.basic.toLocaleString('en-IN')}`;
    }

    let grossDesc = `₹${rec.gross.toLocaleString('en-IN')}`;
    if (rec.attendanceBonus > 0) {
      grossDesc += `<div class="text-emerald small-text font-semibold">Att: +₹${rec.attendanceBonus.toLocaleString('en-IN')}</div>`;
    }

    tr.innerHTML = `
      <td><span class="badge badge-indigo">${rec.empId}</span></td>
      <td><strong>${rec.name}</strong></td>
      <td>${basicDesc}</td>
      <td>${grossDesc}</td>
      <td class="text-rose font-semibold">₹${rec.latePenalty.toLocaleString('en-IN')}</td>
      <td>₹${rec.pfEmp.toLocaleString('en-IN')}</td>
      <td>₹${rec.esiEmp.toLocaleString('en-IN')}</td>
      <td>₹${rec.pt.toLocaleString('en-IN')} (${rec.pt > 0 ? 'Applicable' : 'Exempt'})</td>
      <td class="text-center">
        <label class="bonus-toggle-label" title="Attendance Bonus ₹${BONUS_AMOUNT.toLocaleString('en-IN')}">
          <input type="checkbox" class="bonus-toggle-payroll" data-emp-id="${rec.empId}" data-month="${targetMonth}" ${rec.attendanceBonus >= BONUS_AMOUNT ? 'checked' : ''}>
          <span class="bonus-toggle-slider"></span>
        </label>
        <span class="small-text ${rec.attendanceBonus >= BONUS_AMOUNT ? 'text-emerald' : 'text-muted'}" style="display:block; font-size:9px; margin-top:2px;">${rec.attendanceBonus >= BONUS_AMOUNT ? '₹' + BONUS_AMOUNT.toLocaleString('en-IN') : '₹0'}</span>
      </td>
      <td class="small-text ${rec.outstandingLoan > 0 ? 'text-rose' : 'text-muted'}">${rec.outstandingLoan > 0 ? `₹${rec.outstandingLoan.toLocaleString('en-IN')}` : '--'}</td>
      <td class="font-bold text-indigo">₹${rec.net.toLocaleString('en-IN')}</td>
      <td class="text-center">
        <label class="paid-toggle-label">
          <input type="checkbox" class="paid-toggle" data-emp-id="${rec.empId}" ${isPaid ? 'checked' : ''}>
          <span class="paid-toggle-slider"></span>
        </label>
      </td>
      <td><span class="badge ${isPaid ? 'badge-emerald' : 'badge-rose'} paid-status-badge">${isPaid ? 'Paid' : 'Unpaid'}</span></td>`;
    tableBody.appendChild(tr);

    const cb = tr.querySelector('.paid-toggle');
    cb.addEventListener('change', function() {
      togglePaid(rec.empId, targetMonth, this);
    });

    const bonusCb = tr.querySelector('.bonus-toggle-payroll');
    bonusCb.addEventListener('change', async function() {
      const on = this.checked;
      const targetBonus = on ? BONUS_AMOUNT : 0;
      const diff = targetBonus - rec.attendanceBonus;
      rec.attendanceBonus = targetBonus;
      rec.gross += diff;
      rec.net += diff;

      const grossCell = tr.cells[3];
      let grossText = `₹${rec.gross.toLocaleString('en-IN')}`;
      if (rec.attendanceBonus > 0) {
        grossText += `<div class="text-emerald small-text font-semibold">Att: +₹${rec.attendanceBonus.toLocaleString('en-IN')}</div>`;
      }
      grossCell.innerHTML = grossText;

      const netCell = Array.from(tr.cells).find(c => c.textContent.includes('Net') || c.classList.contains('font-bold'));
      if (!netCell) {
        const cells = tr.querySelectorAll('td');
        cells[cells.length - 3].textContent = `₹${rec.net.toLocaleString('en-IN')}`;
      } else {
        netCell.textContent = `₹${rec.net.toLocaleString('en-IN')}`;
      }

      const label = this.closest('td').querySelector('.small-text');
      if (label) {
        label.textContent = on ? '₹' + BONUS_AMOUNT.toLocaleString('en-IN') : '₹0';
        label.className = `small-text ${on ? 'text-emerald' : 'text-muted'}`;
      }

      await saveAttendanceBonus(rec.empId, targetMonth, rec.attendanceBonus);
    });
  });

  lucide.createIcons();
}

// 7. COMPLIANCE & CHALLANS CONTROLLER
async function compileComplianceStatements() {
  const targetMonth = document.getElementById('reports-month').value;
  const data = await apiPost('/api/payroll/calculate', { month: targetMonth });

  let totalPFBaseWage = 0;
  let totalPFEmp = 0;
  let totalPFEmpr = 0;

  let totalESIGross = 0;
  let totalESIEmp = 0;
  let totalESIEmpr = 0;

  const ptMap = {
    "MH": { name: "Maharashtra", subs: 0, sum: 0 },
    "KA": { name: "Karnataka", subs: 0, sum: 0 },
    "WB": { name: "West Bengal", subs: 0, sum: 0 },
    "TN": { name: "Tamil Nadu", subs: 0, sum: 0 },
    "AP": { name: "Andhra Pradesh", subs: 0, sum: 0 },
    "GJ": { name: "Gujarat", subs: 0, sum: 0 }
  };

  const employees = await apiGet('/api/employees');
  let settings = null;
  try { settings = await apiGet('/api/settings'); } catch (_) {}
  const pfCap = settings && settings.statutory ? Number(settings.statutory.pfCap) : 15000;
  const pfEmpPct = settings && settings.statutory ? Number(settings.statutory.pfEmpPercent) : 12;
  const pfEmprPct = settings && settings.statutory ? Number(settings.statutory.pfEmprPercent) : 13.61;
  // Statutory split ratios inside the employer share (EPS/EPF/EDLI/admin)
  const SPLIT = { eps: 8.33, epf: 3.67, edli: 0.50, admin: 1.11 };
  const splitTotal = SPLIT.eps + SPLIT.epf + SPLIT.edli + SPLIT.admin; // 13.61
  const splitOf = (part) => (pfEmprPct * part) / splitTotal;
  const esiEmpPct = settings && settings.statutory ? Number(settings.statutory.esiEmpPercent) : 0.75;
  const esiEmprPct = settings && settings.statutory ? Number(settings.statutory.esiEmprPercent) : 3.25;
  const esiCap = settings && settings.statutory ? Number(settings.statutory.esiCap) : 21000;

  // Sync static rate labels with configured values
  const pfEmpLabel = document.getElementById('pf-emp-label');
  if (pfEmpLabel) pfEmpLabel.textContent = `Employee EPF Share (${pfEmpPct}%)`;
  const pfEmprLabel = document.getElementById('pf-empr-label');
  if (pfEmprLabel) pfEmprLabel.textContent = `Employer EPF Share (${pfEmprPct}% Total)`;
  const pfSplitTitle = document.getElementById('pf-split-title');
  if (pfSplitTitle) pfSplitTitle.textContent = `Split Details (Employer ${pfEmprPct}%):`;
  const esiEmpLabel = document.getElementById('esi-emp-label');
  if (esiEmpLabel) esiEmpLabel.textContent = `Employee Share (${esiEmpPct}%)`;
  const esiEmprLabel = document.getElementById('esi-empr-label');
  if (esiEmprLabel) esiEmprLabel.textContent = `Employer Share (${esiEmprPct}%)`;
  const esiNoteEl = document.getElementById('esi-note');
  if (esiNoteEl) esiNoteEl.textContent = `Note: Employees with standard gross monthly earnings exceeding ${fmtINR(esiCap)} are automatically excluded from monthly ESI calculations.`;

  data.records.forEach(rec => {
    if (rec.pfEmp > 0) {
      totalPFBaseWage += Math.min(rec.basic, pfCap);
      totalPFEmp += rec.pfEmp;
      totalPFEmpr += rec.pfEmpr;
    }
    if (rec.esiEmp > 0) {
      totalESIGross += rec.gross;
      totalESIEmp += rec.esiEmp;
      totalESIEmpr += rec.esiEmpr;
    }
    const emp = employees.find(e => e.id === rec.empId);
    if (emp && emp.compliance.ptState !== "None" && ptMap[emp.compliance.ptState]) {
      ptMap[emp.compliance.ptState].subs++;
      ptMap[emp.compliance.ptState].sum += rec.pt;
    }
  });

  document.getElementById('pf-base-wage').textContent = fmtINR(totalPFBaseWage);
  document.getElementById('pf-emp-share').textContent = fmtINR(totalPFEmp);
  document.getElementById('pf-empr-share').textContent = fmtINR(totalPFEmpr);
  document.getElementById('pf-total-due').textContent = fmtINR(totalPFEmp + totalPFEmpr);

  document.getElementById('pf-split-8').textContent = fmtINR(Math.round(totalPFBaseWage * splitOf(SPLIT.eps) / 100));
  document.getElementById('pf-split-3').textContent = fmtINR(Math.round(totalPFBaseWage * splitOf(SPLIT.epf) / 100));
  document.getElementById('pf-split-05').textContent = fmtINR(Math.round(totalPFBaseWage * splitOf(SPLIT.edli) / 100));
  document.getElementById('pf-split-11').textContent = fmtINR(Math.round(totalPFBaseWage * splitOf(SPLIT.admin) / 100));

  document.getElementById('esi-gross-wage').textContent = fmtINR(totalESIGross);
  document.getElementById('esi-emp-share').textContent = fmtINR(totalESIEmp);
  document.getElementById('esi-empr-share').textContent = fmtINR(totalESIEmpr);
  document.getElementById('esi-total-due').textContent = fmtINR(totalESIEmp + totalESIEmpr);

  const ptBody = document.getElementById('pt-report-rows');
  ptBody.innerHTML = '';
  
  Object.keys(ptMap).forEach(stateCode => {
    const state = ptMap[stateCode];
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="badge badge-indigo">${stateCode}</span></td>
      <td><strong>${state.name}</strong></td>
      <td>${state.subs} Active Employees</td>
      <td class="font-bold text-indigo">${fmtINR(state.sum)}</td>`;
    ptBody.appendChild(tr);
  });
  
  lucide.createIcons();
}

// --- Realtime save attendance bonus to employee ---
async function saveAttendanceBonus(empId, month, value) {
  try {
    const employees = await apiGet('/api/employees');
    const emp = employees.find(e => e.id === empId);
    if (!emp) return;
    const monthBonuses = { ...(emp.salary.monthlyBonuses || {}) };
    monthBonuses[month] = value;
    const res = await apiPut(`/api/employees/${empId}`, {
      salary: { monthlyBonuses: monthBonuses }
    });
    if (res && res.salary && res.salary.monthlyBonuses) {
      Object.assign(emp.salary, res.salary);
    }
  } catch (err) {
    console.error('Failed to save bonus', err);
    showToast(`Failed to save attendance bonus: ${err.message}`, 'error');
  }
}

// 8. INTERACTIVE PAYSLIP GENERATOR PORTAL
async function setupPayslipPortal() {
  // Hide previous payslip preview when tab loads
  document.getElementById('payslip-preview-area').classList.add('d-none');
  const employees = await apiGet('/api/employees');
  const empSelect = document.getElementById('payslip-emp');
  empSelect.innerHTML = '';

  employees.forEach(emp => {
    const opt = document.createElement('option');
    opt.value = emp.id;
    opt.textContent = `${emp.id} - ${emp.name}`;
    empSelect.appendChild(opt);
  });
}

async function compileAndPreviewPayslip() {
  try {
    const empId = document.getElementById('payslip-emp').value;
    const rangeMode = document.getElementById('payslip-range-mode').value;
    const employees = await apiGet('/api/employees');
    const emp = employees.find(e => e.id === empId);

    if (!emp) {
      showToast("Invalid employee selected", "error");
      return;
    }

  let finalBasic = 0;
  let finalAttBonus = 0;
  let finalOtPay = 0;
  let finalPF = 0;
  let finalESI = 0;
  let finalPT = 0;
  let finalLate = 0;
  let finalAdvance = 0;
  let daysWorked = 0;
  let workedHours = 0;
  let durationLabel = '';

  if (rangeMode === 'single') {
    const targetMonth = document.getElementById('payslip-single-month').value;
    const calc = await apiPost('/api/payroll/calculate', { month: targetMonth });
    const rec = calc.records.find(r => r.empId === empId);
    
    if (!rec) {
      showToast(`Calculation sheet not compiled for ${targetMonth}`, "error");
      return;
    }

    CURRENT_PAYROLL_DATA = calc;

    finalBasic = Number(rec.basic) || 0;
    finalAttBonus = Number(rec.attendanceBonus) || 0;
    finalOtPay = Number(rec.otPay) || 0;
    finalPF = Number(rec.pfEmp) || 0;
    finalESI = Number(rec.esiEmp) || 0;
    finalPT = Number(rec.pt) || 0;
    finalLate = Number(rec.latePenalty) || 0;
    daysWorked = Number(rec.daysWorked) || 0;
    workedHours = Number(rec.totalHours) || 0;
    durationLabel = targetMonth;
  } else {
    const fromMonth = document.getElementById('payslip-range-from').value;
    const toMonth = document.getElementById('payslip-range-to').value;

    const months = [];
    if (fromMonth <= toMonth) {
      let curr = fromMonth;
      while (curr <= toMonth) {
        months.push(curr);
        const [y, m] = curr.split('-').map(Number);
        const next = new Date(y, m, 1);
        curr = `${next.getFullYear()}-${(next.getMonth() + 1).toString().padStart(2, '0')}`;
      }
    }

    if (months.length === 0) {
      showToast("Invalid Date range selected", "error");
      return;
    }

    for (const m of months) {
      const calc = await apiPost('/api/payroll/calculate', { month: m });
      const rec = calc.records.find(r => r.empId === empId);
      if (rec) {
        finalBasic += Number(rec.basic) || 0;
        finalAttBonus += Number(rec.attendanceBonus) || 0;
        finalOtPay += Number(rec.otPay) || 0;
        finalPF += Number(rec.pfEmp) || 0;
        finalESI += Number(rec.esiEmp) || 0;
        finalPT += Number(rec.pt) || 0;
        finalLate += Number(rec.latePenalty) || 0;
        daysWorked += Number(rec.daysWorked) || 0;
        workedHours += Number(rec.totalHours) || 0;
      }
    }
    durationLabel = `${fromMonth} to ${toMonth}`;
  }

  const includeAdvance = document.getElementById('ps-include-advance').checked;
  let totalOutstandingAdvance = 0;

  if (includeAdvance) {
    try {
      const loans = await apiGet('/api/loans');
      const loan = loans.find(l => l.empCode === empId);
      if (loan && loan.transactions) {
        const advanceMonths = [];
        if (rangeMode === 'single') {
          advanceMonths.push(document.getElementById('payslip-single-month').value);
        } else {
          const from = document.getElementById('payslip-range-from').value;
          const to = document.getElementById('payslip-range-to').value;
          let curr = from;
          while (curr <= to) {
            advanceMonths.push(curr);
            const [y, m] = curr.split('-').map(Number);
            const next = new Date(y, m, 1);
            curr = `${next.getFullYear()}-${(next.getMonth() + 1).toString().padStart(2, '0')}`;
          }
        }
        finalAdvance = loan.transactions
          .filter(t => t.type === 'LOAN_RECEIVED' && (
            advanceMonths.includes(t.payrollMonth) ||
            advanceMonths.includes((t.date || '').substring(0, 7))
          ))
          .reduce((sum, t) => sum + (t.amount || 0), 0);
        totalOutstandingAdvance = loan.outstanding || 0;
      }
    } catch (err) {
      console.error('Failed to fetch advance data:', err);
    }
  }

  const grossEarnings = finalBasic + finalAttBonus + finalOtPay;
  const totalDeductions = finalPF + finalESI + finalPT + finalLate + finalAdvance;
  const netPayable = grossEarnings - totalDeductions;

  document.getElementById('ps-duration-label').textContent = durationLabel;
  document.getElementById('ps-emp-code').textContent = emp.id;
  document.getElementById('ps-emp-name').textContent = emp.name;
  document.getElementById('ps-emp-designation').textContent = emp.designation;
  document.getElementById('ps-emp-dept').textContent = emp.department;
  document.getElementById('ps-emp-doj').textContent = fmtDate(emp.doj);
  
  document.getElementById('ps-bank-name').textContent = emp.bank.name;
  document.getElementById('ps-bank-acc').textContent = emp.bank.account;
  document.getElementById('ps-bank-ifsc').textContent = emp.bank.ifsc;
  
  // Dynamically set company info from settings
  let settings = { company: {}, rules: {} };
  try {
    settings = await apiGet('/api/settings');
  } catch (err) {
    console.warn('Payslip settings unavailable:', err);
    showToast('Company settings could not be loaded; using default payslip details.', 'warning');
  }

  // Custom Days/Hours description
  if (emp.salary.type === 'Hourly') {
    document.getElementById('ps-worked-days').innerHTML = `<span>${fmtHrs(workedHours)} Hours (Hourly)</span>`;
  } else {
    const workDaysMonth = (settings.rules && settings.rules.workDaysMonth) || 22;
    document.getElementById('ps-worked-days').innerHTML = `<span>${daysWorked} / ${workDaysMonth} Days | ${fmtHrs(workedHours)} Hours</span>`;
  }

  // Earnings
  const earnBasicTd = document.getElementById('ps-earn-basic');
  if (emp.salary.type === 'Hourly') {
    // Show hours breakdown inside description
    earnBasicTd.previousElementSibling.textContent = `Basic Salary (Hourly: ${fmtHrs(workedHours)} hrs @ ₹${emp.salary.hourlyRate}/hr)`;
  } else {
    earnBasicTd.previousElementSibling.textContent = `Basic Salary (Fixed Monthly)`;
  }

  earnBasicTd.textContent = fmtINR(finalBasic);
  document.getElementById('ps-earn-ot').textContent = fmtINR(finalOtPay);
  document.getElementById('ps-earn-att-bonus').textContent = fmtINR(finalAttBonus);
  const bonusAmount = (settings.rules && settings.rules.attendanceBonusAmount) || 2000;
  const bonusLabelEl = document.getElementById('ps-earn-att-bonus-label');
  if (bonusLabelEl) bonusLabelEl.textContent = `Attendance Bonus (${fmtINR(bonusAmount)})`;

  // Deductions
  document.getElementById('ps-ded-pf').textContent = `₹${finalPF.toLocaleString('en-IN')}`;
  document.getElementById('ps-ded-esi').textContent = `₹${finalESI.toLocaleString('en-IN')}`;
  document.getElementById('ps-ded-pt').textContent = `₹${finalPT.toLocaleString('en-IN')}`;
  document.getElementById('ps-ded-late').textContent = `₹${finalLate.toLocaleString('en-IN')}`;

  // Advance / Loan Deduction
  const advanceRow = document.getElementById('ps-ded-advance-row');
  const outstandingRow = document.getElementById('ps-outstanding-row');
  if (includeAdvance) {
    advanceRow.classList.remove('d-none');
    outstandingRow.classList.remove('d-none');
    document.getElementById('ps-ded-advance').textContent = `₹${(finalAdvance || 0).toLocaleString('en-IN')}`;
    document.getElementById('ps-outstanding').textContent = `₹${(totalOutstandingAdvance || 0).toLocaleString('en-IN')}`;
  } else {
    advanceRow.classList.add('d-none');
    outstandingRow.classList.add('d-none');
  }

  // Totals
  document.getElementById('ps-total-earnings').textContent = `₹${grossEarnings.toLocaleString('en-IN')}`;
  document.getElementById('ps-total-deductions').textContent = `₹${totalDeductions.toLocaleString('en-IN')}`;
  document.getElementById('ps-net-payable').textContent = `₹${netPayable.toLocaleString('en-IN')}`;

  // Dynamically set company info from settings
  document.getElementById('ps-company-name').textContent = settings.company.name;
  document.getElementById('ps-company-address').textContent = settings.company.address;
  const gstEl = document.getElementById('ps-company-gst');
  if (gstEl) {
    gstEl.textContent = settings.company.gst ? `GSTIN: ${settings.company.gst}` : '';
    gstEl.style.display = settings.company.gst ? 'block' : 'none';
  }
  const logoEl = document.getElementById('ps-company-logo');
  if (logoEl) {
    if (settings.company && settings.company.logoBase64) {
      logoEl.src = settings.company.logoBase64;
    } else {
      // Absolute URL so the print window (about:blank) can load the bundled logo
      logoEl.src = `${window.location.origin}/logo.png`;
    }
  }

  // Fetch paid status from locked payroll
  const paidStatusEl = document.getElementById('ps-paid-status');
  const paidBoxEl = document.getElementById('ps-paid-box');
  try {
    const lockedPayrolls = await apiGet('/api/payroll');
    let isPaid = false;
    if (rangeMode === 'single') {
      const targetMonth = document.getElementById('payslip-single-month').value;
      const locked = (lockedPayrolls || []).find(p => p.month === targetMonth);
      if (locked) {
        const rec = locked.records.find(r => r.empId === empId);
        if (rec) isPaid = rec.paid === true;
      }
    }
    if (isPaid) {
      paidStatusEl.textContent = 'Paid';
      paidStatusEl.style.color = '#10b981';
      paidBoxEl.style.borderColor = '#10b981';
    } else {
      paidStatusEl.textContent = 'Unpaid';
      paidStatusEl.style.color = '#f43f5e';
      paidBoxEl.style.borderColor = '#f43f5e';
    }
  } catch (_) {
    paidStatusEl.textContent = '--';
  }

  document.getElementById('payslip-preview-area').classList.remove('d-none');
  showToast("Payslip compiled successfully. Ready for printing!");
  } catch (err) {
    console.error('Payslip compilation failed:', err);
    document.getElementById('payslip-preview-area').classList.add('d-none');
    showToast(`Payslip could not be compiled: ${err.message || 'Unexpected error'}`, 'error');
  }
}

/**
 * Print payslip in a dedicated window for TRUE WYSIWYG output.
 * Avoids @media print issues (browsers stripping colors/grids, etc.)
 */
function printPayslipInNewWindow() {
  const template = document.getElementById('payslip-print-template');
  if (!template || template.offsetHeight === 0) {
    showToast("Please compile a payslip first before printing.", "error");
    return;
  }

  // Clone the payslip content so we don't modify the original
  const content = template.cloneNode(true);

  // Clean up any hidden elements inside
  content.querySelectorAll('.d-none').forEach(el => el.classList.remove('d-none'));
  content.querySelectorAll('[class*="hidden"]').forEach(el => {
    if (typeof el.className === 'string') {
      el.className = el.className.replace(/hidden/g, '');
    }
  });

  // Get company name for the title
  const companyNameEl = content.querySelector('#ps-company-name');
  const durationEl = content.querySelector('#ps-duration-label');
  const titleText = (companyNameEl ? companyNameEl.textContent : 'PayrollHQ') + ' - Payslip';
  const durationText = durationEl ? durationEl.textContent : '';

  // Build full standalone HTML with embedded critical CSS
  const logoImg = content.querySelector('#ps-company-logo');
  // If logo is a base64 data URL, ensure it's accessible cross-origin
  // (already same origin, so fine)

  const printHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>${titleText} ${durationText}</title>
  <style>
    /* Force everything to print with colors */
    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
      box-sizing: border-box;
    }
    @page {
      margin: 15mm 12mm 15mm 12mm;
    }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-family: 'Plus Jakarta Sans', 'Inter', 'Segoe UI', Arial, sans-serif;
      color: #1e293b;
      font-size: 12pt;
      line-height: 1.3;
    }
    .payslip-print-layout {
      max-width: 100%;
      padding: 0;
    }
    .payslip-header-box {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #8b5cf6;
      padding-bottom: 12px;
      margin-bottom: 20px;
    }
    .payslip-header-box h3 {
      font-size: 16pt;
      font-weight: 800;
      color: #8b5cf6;
      margin: 0;
    }
    .payslip-header-box p {
      font-size: 9pt;
      color: #475569;
      margin: 2px 0 0 0;
    }
    .payslip-meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px 30px;
      font-size: 10pt;
      margin-bottom: 24px;
    }
    .payslip-meta-grid strong {
      color: #1e293b;
    }
    .payslip-meta-grid span {
      color: #334155;
      font-weight: 600;
    }
    .payslip-table-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      margin-bottom: 24px;
      page-break-inside: avoid;
    }
    .table-col.border-right {
      border-right: 1px solid #cbd5e1;
    }
    .col-table-header {
      background: #8b5cf6;
      padding: 8px 16px;
      font-size: 9pt;
      font-weight: 800;
      text-transform: uppercase;
      color: #ffffff;
      letter-spacing: 0.5px;
      border-bottom: 1px solid #7c3aed;
    }
    .payslip-table {
      width: 100%;
      border-collapse: collapse;
    }
    .payslip-table th {
      padding: 8px 16px;
      font-size: 8pt;
      text-transform: uppercase;
      color: #475569;
      text-align: left;
      border-bottom: 1px solid #e2e8f0;
      background: #f8fafc;
    }
    .payslip-table td {
      padding: 10px 16px;
      font-size: 10pt;
      color: #334155;
      border-bottom: 1px solid #f1f5f9;
    }
    .payslip-table tr:last-child td {
      border-bottom: none;
    }
    .payslip-table tbody tr:nth-child(even) td {
      background: #f9fafb;
    }
    .text-right {
      text-align: right;
    }
    .payslip-totals-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 1px solid #e2e8f0;
      padding-top: 16px;
      margin-top: 24px;
    }
    .left-totals p {
      margin: 4px 0;
      font-size: 11pt;
      color: #1e293b;
    }
    .right-net-box {
      background: #8b5cf6;
      color: #ffffff;
      padding: 10px 24px;
      border-radius: 4px;
      text-align: center;
    }
    .right-net-box span {
      font-size: 7pt;
      text-transform: uppercase;
      font-weight: 700;
      color: #ffffff;
      display: block;
    }
    .right-net-box h3 {
      color: #ffffff;
      margin: 4px 0 0 0;
      font-size: 16pt;
    }
    .right-paid-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      padding: 10px 24px;
      border-radius: 4px;
      text-align: center;
    }
    .right-paid-box span {
      font-size: 7pt;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
      display: block;
    }
    .right-paid-box h3 {
      margin: 4px 0 0 0;
      font-size: 14pt;
    }
    .payslip-footer {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-top: 1px solid #e2e8f0;
      padding-top: 16px;
      margin-top: 24px;
      page-break-inside: avoid;
    }
    .footer-notes p {
      font-size: 8pt;
      color: #64748b;
    }
    .signature-box {
      border-top: 2px dotted #8b5cf6;
      text-align: center;
      padding-top: 8px;
      padding-left: 16px;
      padding-right: 16px;
    }
    .signature-box span {
      font-size: 9pt;
      font-weight: 600;
      color: #1e293b;
    }
    .text-muted { color: #64748b; }
    .small-text { font-size: 8pt; }
    .font-semibold { font-weight: 600; }
    .mb-0 { margin-bottom: 0; }
    .text-rose { color: #f43f5e; }
    /* Logo sizing */
    #ps-company-logo {
      width: 80px;
      height: auto;
      object-fit: contain;
    }
    /* Advance row visibility - keep as-is from source */
    @media print {
      .d-none-print { display: none !important; }
    }
  </style>
</head>
<body>
  ${content.outerHTML}
  <script>
    // Auto-trigger print when window loads, then close
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 300);
    };
    // After print dialog closes, close the window
    window.onafterprint = function() {
      window.close();
    };
  <\/script>
</body>
</html>`;

  // Open a new window and write the HTML
  const printWindow = window.open('', '_blank', 'width=800,height=900,scrollbars=yes');
  if (!printWindow) {
    showToast("Popup blocked! Please allow popups for this site to print.", "error");
    return;
  }
  printWindow.document.write(printHtml);
  printWindow.document.close();
}

function populateMonthDropdowns(ids) {
  const targets = ids || ['payslip-single-month', 'payslip-range-from', 'payslip-range-to', 'payroll-month', 'reports-month'];
  const today = new Date();
  const months = [];
  for (let i = 24; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const label = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    months.push({ value: `${y}-${m}`, label });
  }
  targets.forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = months.map(m => `<option value="${m.value}">${m.label}</option>`).join('');
    sel.value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  });
}

// 9. SYSTEM SETTINGS CONTROLLER
async function loadSystemSettings() {
  const settings = await apiGet('/api/settings');

  document.getElementById('set-company-name').value = settings.company.name;
  document.getElementById('set-company-address').value = settings.company.address;
  document.getElementById('set-company-pan').value = settings.company.pan;
  document.getElementById('set-company-tan').value = settings.company.tan;
  document.getElementById('set-company-gst').value = settings.company.gst || '';
  document.getElementById('set-company-reg').value = settings.company.registration;

  // Company logo preview (custom upload or bundled default)
  const logoPreview = document.getElementById('set-company-logo-preview');
  if (logoPreview) {
    logoPreview.src = (settings.company && settings.company.logoBase64) || 'logo.png';
  }
  const removeLogoBtn = document.getElementById('btn-remove-company-logo');
  if (removeLogoBtn) {
    removeLogoBtn.style.display = selectedLogoBase64 ? 'inline-block' : 'none';
  }

  document.getElementById('set-rule-start').value = settings.rules.workStart;
  document.getElementById('set-rule-end').value = settings.rules.workEnd;
  document.getElementById('set-rule-grace').value = settings.rules.gracePeriod;
  document.getElementById('set-rule-deduct').value = settings.rules.deductPercent;
  document.getElementById('set-rule-late').value = settings.rules.latePenaltyMin;
  document.getElementById('set-rule-early').value = settings.rules.earlyPenaltyMin;
  document.getElementById('set-rule-weekly').value = settings.rules.weeklyOff || 'Thursday';
  document.getElementById('set-rule-workdays').value = settings.rules.workDaysMonth;
  document.getElementById('set-rule-bonus').value = settings.rules.attendanceBonusAmount;
  document.getElementById('set-rule-prorate').checked = !!settings.rules.prorateAbsentDays;

  document.getElementById('set-stat-pf-emp').value = settings.statutory.pfEmpPercent;
  document.getElementById('set-stat-pf-empr').value = settings.statutory.pfEmprPercent;
  document.getElementById('set-stat-pf-cap').value = settings.statutory.pfCap;
  document.getElementById('set-stat-esi-emp').value = settings.statutory.esiEmpPercent;
  document.getElementById('set-stat-esi-empr').value = settings.statutory.esiEmprPercent;
  document.getElementById('set-stat-esi-cap').value = settings.statutory.esiCap;
  document.getElementById('set-stat-pt').value = settings.statutory.ptAmount;

  applyThemeAccent(settings.themeColor || '#8b5cf6');
}

// --- Dynamic Punch Log operations ---
async function quickPunch(mode) {
  const empCode = document.getElementById('quick-punch-emp').value;
  if (!empCode) {
    showToast("Please select an employee for quick clocking", "error");
    return;
  }

  const todayStr = new Date().toISOString().split('T')[0];
  const timeStr = new Date().toLocaleTimeString('en-GB');
  
  const payload = { empCode, date: todayStr, time: timeStr };
  const res = await apiPost('/api/attendance', payload);
  
  if (res.error) {
    showToast(res.error, "error");
  } else if (res.success === false) {
    showToast(res.message, "error");
  } else {
    showToast(`Clocked ${mode} recorded for ${empCode} at ${timeStr}!`);
    loadDashboard();
    loadAttendancePortal();
  }
}

// --- File logs parsers ---
function parseImportedFile(file) {
  const format = document.getElementById('import-format').value;
  const reader = new FileReader();

  if (format === 'EXCEL' || format === 'FORMAT1') {
    reader.onload = async (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        
        // Convert sheet to 2D json grid (array of rows)
        const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" });
        
        const res = await apiPost('/api/attendance/bulk', { format, rows });
        
        if (res.error) {
          showToast(res.error, "error");
        } else {
          showToast(`Import Success! Processed: ${res.parsedCount} punches. Skips: ${res.skippedCount}.`);
          document.getElementById('modal-import').classList.remove('active');
          loadDashboard();
          loadAttendancePortal();
        }
      } catch (err) {
        console.error("Excel import processing error:", err);
        showToast("Failed to parse Excel file. Please ensure it is in the correct format.", "error");
      }
    };
    reader.readAsArrayBuffer(file);
  } else {
    reader.onload = async (e) => {
      const dataStr = e.target.result;
      const res = await apiPost('/api/attendance/bulk', { format, dataStr });

      if (res.error) {
        showToast(res.error, "error");
      } else {
        showToast(`Import Success! Processed: ${res.parsedCount} punches. Skips: ${res.skippedCount}.`);
        document.getElementById('modal-import').classList.remove('active');
        loadDashboard();
        loadAttendancePortal();
      }
    };
    reader.readAsText(file);
  }
}

// --- Setup Form utilities & modals handlers ---

function openEmployeeForm(mode = 'ADD', id = null) {
  const form = document.getElementById('form-employee');
  form.reset();
  
  document.getElementById('emp-doj').value = new Date().toISOString().split('T')[0];
  document.getElementById('emp-form-mode').value = mode;

  if (mode === 'ADD') {
    document.getElementById('emp-modal-title').textContent = 'Register New Employee';
    document.getElementById('emp-id').readOnly = false;
    
    // Default scheme fixed
    document.getElementById('emp-salary-type').value = 'Fixed';
    document.getElementById('salary-group-fixed').classList.remove('hidden');
    document.getElementById('salary-group-hourly').classList.add('hidden');
    
    document.getElementById('emp-salary-basic').required = true;
    document.getElementById('emp-salary-hourly-rate').required = false;
  } else {
    document.getElementById('emp-modal-title').textContent = `Edit Profile Details (${id})`;
    document.getElementById('emp-id').readOnly = true;
    
    apiGet(`/api/employees/${id}`).then(emp => {
      if (emp) {
        document.getElementById('emp-id').value = emp.id;
        document.getElementById('emp-name').value = emp.name;
        document.getElementById('emp-designation').value = emp.designation;
        document.getElementById('emp-department').value = emp.department;
        document.getElementById('emp-doj').value = emp.doj;
        document.getElementById('emp-contact').value = emp.contact;

        const sType = emp.salary.type || 'Fixed';
        document.getElementById('emp-salary-type').value = sType;
        
        if (sType === 'Hourly') {
          document.getElementById('salary-group-fixed').classList.add('hidden');
          document.getElementById('salary-group-hourly').classList.remove('hidden');
          document.getElementById('emp-salary-basic').required = false;
          document.getElementById('emp-salary-hourly-rate').required = true;
        } else {
          document.getElementById('salary-group-fixed').classList.remove('hidden');
          document.getElementById('salary-group-hourly').classList.add('hidden');
          document.getElementById('emp-salary-basic').required = true;
          document.getElementById('emp-salary-hourly-rate').required = false;
        }

        document.getElementById('emp-salary-basic').value = emp.salary.basic || 0;
        document.getElementById('emp-salary-hourly-rate').value = emp.salary.hourlyRate || 0;
        document.getElementById('emp-salary-ot').value = emp.salary.otRate || 0;

        document.getElementById('emp-comp-pf').checked = emp.compliance.pf;
        document.getElementById('emp-comp-esi').checked = emp.compliance.esi;
        document.getElementById('emp-comp-pt').value = emp.compliance.ptState || "None";

        document.getElementById('emp-bank-name').value = emp.bank.name;
        document.getElementById('emp-bank-account').value = emp.bank.account;
        document.getElementById('emp-bank-ifsc').value = emp.bank.ifsc;
        document.getElementById('emp-bank-method').value = emp.bank.method;
      }
    });
  }

  document.querySelectorAll('.form-tab-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('.form-tab-panel').forEach(panel => panel.classList.remove('active'));
  document.querySelector('.form-tab-btn[data-tab="tab-basic"]').classList.add('active');
  document.getElementById('tab-basic').classList.add('active');

  document.getElementById('modal-employee').classList.add('active');
}

// --- DOM Initialization & Core Event Bindings ---
async function compileAndPrintAttendanceReport(month) {
  const employees = await apiGet('/api/employees');
  const attendance = await apiGet('/api/attendance?month=' + encodeURIComponent(month));
  const settings = await apiGet('/api/settings');
  
  const printContainer = document.getElementById('attendance-report-print-template');
  printContainer.innerHTML = '';
  
  const [y, m] = month.split('-').map(Number);
  const dateObj = new Date(y, m - 1, 1);
  const monthName = dateObj.toLocaleString('default', { month: 'long', year: 'numeric' });
  
  let hasData = false;
  
  employees.forEach(emp => {
    const empLogs = attendance.filter(a => a.empCode === emp.id && a.date.startsWith(month));
    if (empLogs.length === 0) return;
    hasData = true;
    
    empLogs.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    
    const pageDiv = document.createElement('div');
    pageDiv.className = 'attendance-report-page';
    
    let tableRows = '';
    empLogs.forEach(log => {
      tableRows += `
        <tr>
          <td>${fmtDate(log.date)}</td>
          <td>${fmtHM(log.in)}</td>
          <td>${fmtHM(log.out)}</td>
          <td>${log.overtime ? fmtMins(log.overtime) : '--'}</td>
        </tr>`;
    });
    
    pageDiv.innerHTML = `
      <div class="attendance-report-header" style="display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #000000; padding-bottom:12px; margin-bottom:20px;">
        <div style="display:flex; align-items:center; gap:14px;">
          <img src="${(settings.company && settings.company.logoBase64) || 'logo.png'}" alt="Company Logo" style="width:80px; height:auto; object-fit:contain;">
          <div>
            <h3 style="margin:0; font-size:16pt; font-weight:800;">${settings.company.name}</h3>
            <p style="margin:2px 0 0 0; font-size:9pt; color:#475569;">${settings.company.address || ''}</p>
            ${settings.company.gst ? `<p style="margin:2px 0 0 0; font-size:9pt; font-weight:600; color:#475569;">GSTIN: ${settings.company.gst}</p>` : ''}
          </div>
        </div>
        <div style="text-align:right;">
          <h3 style="margin:0; font-size:14pt; font-weight:800; color:#000000;">Attendance Statement</h3>
          <span style="font-size:10pt; font-weight:600; color:#475569;">${monthName}</span>
        </div>
      </div>
      <div class="attendance-report-meta" style="margin-top:15px; margin-bottom:20px;">
        <div><strong>Employee Name:</strong> ${emp.name}</div>
        <div><strong>Employee Code:</strong> ${emp.id}</div>
        <div><strong>Month:</strong> ${monthName}</div>
        <div><strong>Department:</strong> ${emp.department}</div>
      </div>
      <table class="attendance-report-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Clock IN</th>
            <th>Clock OUT</th>
            <th>Overtime (Hours)</th>
          </tr>
        </thead>
        <tbody>
          ${tableRows}
        </tbody>
      </table>
    `;
    
    printContainer.appendChild(pageDiv);
  });
  
  if (!hasData) {
    showToast("No attendance logs found for " + monthName, "error");
    return;
  }
  
  document.body.classList.add('printing-attendance-report');
  window.print();
  document.body.classList.remove('printing-attendance-report');
}

// --- CLIENT-SIDE PDF GENERATION USING JSPDF & JSPDF-AUTOTABLE ---
async function generateEmployeeAttendancePDF(empId, month) {
  const employees = await apiGet('/api/employees');
  const emp = employees.find(e => e.id === empId);
  if (!emp) {
    showToast("Selected employee not found!", "error");
    return;
  }
  
  const settings = await apiGet('/api/settings');
  
  // Re-derive this month's attendance rows under the CURRENT shift rules so
  // the report always matches the latest settings, then fetch fresh data.
  try { await apiPost('/api/attendance/recalculate', { month }); } catch (e) { /* non-fatal */ }
  const attendance = await apiGet(`/api/attendance?empCode=${encodeURIComponent(empId)}&month=${encodeURIComponent(month)}`);
  
  // Calculate days of the month
  const [yearStr, monthStr] = month.split('-');
  const year = parseInt(yearStr);
  const monthIdx = parseInt(monthStr) - 1;
  const totalDays = new Date(year, monthIdx + 1, 0).getDate();
  
  const monthName = new Date(year, monthIdx, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
  const weeklyOffDay = dayNameToIndex(settings.rules.weeklyOff);
  
  let presentCount = 0;
  let absentCount = 0;
  let halfDayCount = 0;
  let offCount = 0;
  let totalMins = 0;
  let totalOTMins = 0;
  
  const tableData = [];
  
  for (let d = 1; d <= totalDays; d++) {
    const dayStr = `${yearStr}-${monthStr}-${d.toString().padStart(2, '0')}`;
    const dateObj = new Date(year, monthIdx, d);
    const dayOfWeek = dateObj.getDay();
    const dayName = dateObj.toLocaleString('default', { weekday: 'short' });
    
    let status = 'Absent';
    let clockIn = '--';
    let clockOut = '--';
    let duration = 0;
    let ot = 0;
    
    const log = attendance.find(a => a.empCode === empId && a.date === dayStr);
    
    if (log) {
      status = log.status;
      clockIn = fmtHM(log.in);
      clockOut = fmtHM(log.out);
      duration = log.duration || 0;
      ot = log.overtime || 0;
      
      if (status === 'Present' || status === 'Late') presentCount++;
      else if (status === 'Half-Day') halfDayCount++;
      else if (status === 'Absent') absentCount++;
      else if (status === 'Weekly Off') offCount++;
      
      totalMins += duration;
      totalOTMins += ot;
    } else if (dayOfWeek === weeklyOffDay) {
      status = 'Weekly Off';
      clockIn = '--';
      clockOut = '--';
      offCount++;
    } else {
      const todayLimit = new Date();
      let joinedDate = new Date(emp.doj);
      
      const empPunches = attendance.filter(a => a.empCode === emp.id);
      if (empPunches.length > 0) {
        const dates = empPunches.map(a => a.date);
        dates.sort();
        const minPunchDate = new Date(dates[0]);
        if (minPunchDate < joinedDate) {
          joinedDate = minPunchDate;
        }
      }
      
      if (dateObj > todayLimit) {
        status = '--';
      } else if (dateObj < joinedDate) {
        status = '--';
      } else {
        status = 'Absent';
        absentCount++;
      }
    }
    
    tableData.push([
      `${d.toString().padStart(2, '0')}/${monthStr}/${yearStr} (${dayName})`,
      status,
      clockIn,
      clockOut,
      duration > 0 ? `${fmtMins(duration)} hrs` : '--',
      ot > 0 ? `${fmtMins(ot)} hrs` : '--'
    ]);
  }
  
  // Initialize jsPDF
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  
  // --- Add Company Logo at top-left (28x28mm) ---
  const logoDataUrl = (settings.company && settings.company.logoBase64) || await loadImageAsBase64('logo.png');
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 12, 6, 28, 28);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.5);
    doc.rect(12, 6, 28, 28, 'S');
  }
  
  // Custom Typography & Aesthetics — text starts after logo (x=44)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(139, 92, 246); // Theme Accent Color (Indigo)
  doc.text(settings.company.name, 44, 14);
  
  doc.setFontSize(8);
  doc.setFont(undefined, 'normal');
  doc.setTextColor(100, 116, 139); // Slate Gray
  doc.text(settings.company.address || '', 44, 20);
  if (settings.company.gst) {
    doc.setFont(undefined, 'bold');
    doc.text(`GSTIN: ${settings.company.gst}`, 44, 25);
    doc.setFont(undefined, 'normal');
  }
  
  // Report title on the right
  doc.setFontSize(12);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('Monthly Attendance Statement', 196, 14, { align: 'right' });
  doc.setFontSize(9);
  doc.setFont(undefined, 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(monthName, 196, 20, { align: 'right' });
  
  // Divider
  doc.setDrawColor(139, 92, 246);
  doc.setLineWidth(0.8);
  doc.line(12, 37, 199, 37);
  
  // Employee Profile Grid
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59); // Dark Slate
  
  doc.setFont(undefined, 'bold');
  doc.text("Employee Code:", 14, 43);
  doc.setFont(undefined, 'normal');
  doc.text(emp.id, 47, 43);
  
  doc.setFont(undefined, 'bold');
  doc.text("Employee Name:", 14, 49);
  doc.setFont(undefined, 'normal');
  doc.text(emp.name, 47, 49);
  
  doc.setFont(undefined, 'bold');
  doc.text("Department:", 14, 55);
  doc.setFont(undefined, 'normal');
  doc.text(emp.department, 47, 55);
  
  doc.setFont(undefined, 'bold');
  doc.text("Designation:", 110, 43);
  doc.setFont(undefined, 'normal');
  doc.text(emp.designation, 138, 43);
  
  doc.setFont(undefined, 'bold');
  doc.text("Date of Joining:", 110, 49);
  doc.setFont(undefined, 'normal');
  doc.text(fmtDate(emp.doj), 138, 49);
  
  doc.setFont(undefined, 'bold');
  doc.text("Salary Scheme:", 110, 55);
  doc.setFont(undefined, 'normal');
  doc.text(emp.salary.type === 'Hourly' ? `Hourly (Rs.${emp.salary.hourlyRate}/hr)` : `Fixed Monthly`, 138, 55);
  
  // Divider
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.5);
  doc.line(14, 59, 196, 59);
  
  // Summary Stats Header
  doc.setFontSize(11);
  doc.setFont(undefined, 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text("MONTHLY ATTENDANCE SUMMARY", 14, 66);
  
  // Summary Slabs
  doc.setFontSize(9);
  doc.setFont(undefined, 'bold');
  
  // Box 1
  doc.setFillColor(243, 244, 246);
  doc.rect(14, 69, 42, 16, "F");
  doc.setTextColor(75, 85, 99);
  doc.text("Present / Half-Days", 18, 74);
  doc.setTextColor(17, 24, 39);
  doc.setFont(undefined, 'bold');
  doc.text(`${presentCount} Pres / ${halfDayCount} HD`, 18, 82);
  
  // Box 2
  doc.setFillColor(243, 244, 246);
  doc.rect(60, 69, 42, 16, "F");
  doc.setTextColor(75, 85, 99);
  doc.text("Absent Days", 64, 74);
  doc.setTextColor(239, 68, 68); // Red
  doc.text(`${absentCount} Absent`, 64, 82);
  
  // Box 3
  doc.setFillColor(243, 244, 246);
  doc.rect(106, 69, 42, 16, "F");
  doc.setTextColor(75, 85, 99);
  doc.text("Total Worked Hours", 110, 74);
  doc.setTextColor(139, 92, 246); // Primary theme color
  doc.text(`${fmtMins(totalMins)} hrs`, 110, 82);
  
  // Box 4
  doc.setFillColor(243, 244, 246);
  doc.rect(152, 69, 44, 16, "F");
  doc.setTextColor(75, 85, 99);
  doc.text("Total Overtime", 156, 74);
  doc.setTextColor(16, 185, 129); // Emerald
  doc.text(`${fmtMins(totalOTMins)} hrs`, 156, 82);
  
  // Table
  doc.autoTable({
    startY: 92,
    head: [['Date', 'Status', 'Clock IN', 'Clock OUT', 'Worked Time', 'Overtime']],
    body: tableData,
    theme: 'striped',
    headStyles: { fillColor: [139, 92, 246], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [249, 250, 251] },
    margin: { top: 88, left: 14, right: 14 },
    styles: { fontSize: 8.5 },
    columnStyles: {
      0: { cellWidth: 40 },
      1: { cellWidth: 24 },
      2: { cellWidth: 26 },
      3: { cellWidth: 26 },
      4: { cellWidth: 26 },
      5: { cellWidth: 26 }
    },
    didParseCell: function(data) {
      if (data.section === 'body') {
        const status = data.row.cells[1].text;
        if (status === 'Present') {
          data.cell.styles.textColor = [16, 185, 129];
        } else if (status === 'Late') {
          data.cell.styles.textColor = [245, 158, 11];
        } else if (status === 'Half-Day') {
          data.cell.styles.textColor = [6, 182, 212];
        } else if (status === 'Absent') {
          data.cell.styles.textColor = [239, 68, 68];
        } else if (status === 'Weekly Off') {
          data.cell.styles.textColor = [107, 114, 128];
        }
      }
    }
  });
  
  doc.save(`Attendance_Report_${emp.id}_${month}.pdf`);
  showToast(`Attendance PDF report for ${emp.name} downloaded successfully!`);
}

document.addEventListener('DOMContentLoaded', async () => {
  startClock();
  await autodetectServer();

  // Check auth state first
  const authState = await checkAuthState();
  if (authState === 'activate') {
    showOverlay('activation-overlay');
    setupAuthForms();
    lucide.createIcons();
    return;
  }
  if (authState === 'login') {
    showOverlay('login-overlay');
    setupAuthForms();
    lucide.createIcons();
    return;
  }

  hideAllOverlays();
  setupAuthForms();

  try {
    // Populate list dropdown selectors
    const employees = await apiGet('/api/employees');
  const qSelect = document.getElementById('quick-punch-emp');
  const attSelect = document.getElementById('att-emp-code');
  const globalReportEmpOptions = document.getElementById('global-report-emp-options');
  const globalMonthPicker = document.getElementById('global-month-picker');

  qSelect.innerHTML = '<option value="">Quick Punch...</option>';
  attSelect.innerHTML = '<option value="">Select Employee...</option>';
  if (globalReportEmpOptions) globalReportEmpOptions.innerHTML = '';

  const now = new Date();
  const currentMonthYear = `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`;
  if (globalMonthPicker) globalMonthPicker.value = currentMonthYear;

  employees.forEach(emp => {
    const optText = `${emp.id} - ${emp.name}`;
    qSelect.innerHTML += `<option value="${emp.id}">${optText}</option>`;
    attSelect.innerHTML += `<option value="${emp.id}">${optText}</option>`;
    if (globalReportEmpOptions) {
      globalReportEmpOptions.innerHTML += `<option value="${emp.id}">${emp.name} (${emp.department})</option>`;
    }
  });

  // Switch SPA Sheets Tabs
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      const target = link.dataset.target;
      
      document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
      document.querySelectorAll('.content-tab').forEach(t => t.classList.remove('active'));

      link.classList.add('active');
      document.getElementById(target).classList.add('active');

      document.getElementById('page-title').textContent = link.querySelector('span').textContent;

      if (target === 'dashboard') loadDashboard();
      if (target === 'employees') loadEmployees();
      if (target === 'attendance') loadAttendancePortal();
      if (target === 'loans') loadLoansLedger();
      if (target === 'reports') compileComplianceStatements();
      // Clear payslip preview when leaving payslip tab
      if (target !== 'payslips') {
        document.getElementById('payslip-preview-area').classList.add('d-none');
      }
      if (target === 'payslips') { populateMonthDropdowns(); setupPayslipPortal(); }
      if (target === 'payroll') { populateMonthDropdowns(); executePayrollCalculation(); }
      if (target === 'settings') loadSystemSettings();
    });
  });

  await loadDashboard();
  populateMonthDropdowns();

  // Employee Salary Config type selection change triggers
  document.getElementById('emp-salary-type').addEventListener('change', (e) => {
    const sType = e.target.value;
    const fixedGroup = document.getElementById('salary-group-fixed');
    const hourlyGroup = document.getElementById('salary-group-hourly');
    
    if (sType === 'Hourly') {
      fixedGroup.classList.add('hidden');
      hourlyGroup.classList.remove('hidden');
      document.getElementById('emp-salary-basic').required = false;
      document.getElementById('emp-salary-hourly-rate').required = true;
    } else {
      fixedGroup.classList.remove('hidden');
      hourlyGroup.classList.add('hidden');
      document.getElementById('emp-salary-basic').required = true;
      document.getElementById('emp-salary-hourly-rate').required = false;
    }
  });

  // Quick punch clickers
  document.getElementById('quick-punch-in').addEventListener('click', () => quickPunch('IN'));
  document.getElementById('quick-punch-out').addEventListener('click', () => quickPunch('OUT'));

  // Employee CRUD modal triggers
  document.getElementById('btn-add-employee').addEventListener('click', () => openEmployeeForm('ADD'));
  document.getElementById('close-emp-modal').addEventListener('click', () => document.getElementById('modal-employee').classList.remove('active'));
  document.getElementById('btn-cancel-employee').addEventListener('click', () => document.getElementById('modal-employee').classList.remove('active'));

  // Form Sub-tabs within Employee Modals
  document.querySelectorAll('.form-tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const targetPanel = btn.dataset.tab;
      document.querySelectorAll('.form-tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.form-tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(targetPanel).classList.add('active');
    });
  });

  // Save Employee Profile
  document.getElementById('form-employee').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
    const mode = document.getElementById('emp-form-mode').value;
    const code = document.getElementById('emp-id').value;

    let savedAttBonus = 0;
    let savedMonthlyBonuses = {};
    if (mode !== 'ADD') {
      try {
        const existing = await apiGet(`/api/employees/${code}`);
        if (existing && existing.salary) {
          if (existing.salary.attendanceBonus) savedAttBonus = existing.salary.attendanceBonus;
          if (existing.salary.monthlyBonuses) savedMonthlyBonuses = existing.salary.monthlyBonuses;
        }
      } catch (_) { savedAttBonus = 0; }
    }
    const payload = {
      id: code,
      name: document.getElementById('emp-name').value,
      designation: document.getElementById('emp-designation').value,
      department: document.getElementById('emp-department').value,
      doj: document.getElementById('emp-doj').value,
      contact: document.getElementById('emp-contact').value,
      salary: {
        type: document.getElementById('emp-salary-type').value,
        basic: parseInt(document.getElementById('emp-salary-basic').value) || 0,
        hourlyRate: parseFloat(document.getElementById('emp-salary-hourly-rate').value) || 0,
        otRate: parseFloat(document.getElementById('emp-salary-ot').value) || 0,
        attendanceBonus: savedAttBonus,
        monthlyBonuses: savedMonthlyBonuses
      },
      compliance: {
        pf: document.getElementById('emp-comp-pf').checked,
        esi: document.getElementById('emp-comp-esi').checked,
        ptState: document.getElementById('emp-comp-pt').value
      },
      bank: {
        name: document.getElementById('emp-bank-name').value,
        account: document.getElementById('emp-bank-account').value,
        ifsc: document.getElementById('emp-bank-ifsc').value,
        method: document.getElementById('emp-bank-method').value
      }
    };

    let res;
    if (mode === 'ADD') {
      res = await apiPost('/api/employees', payload);
    } else {
      res = await apiPost(`/api/employees/${code}`, payload, 'PUT');
    }

    if (res.error) {
      showToast(res.error, 'error');
    } else {
      showToast(`Employee profile for ${res.name} saved successfully!`);
      document.getElementById('modal-employee').classList.remove('active');
      loadEmployees();
    }
    } catch (err) { console.error('Employee save error:', err); showToast('Save failed: ' + err.message, 'error'); }
  });

  document.getElementById('search-emp').addEventListener('input', loadEmployees);
  document.getElementById('filter-dept').addEventListener('change', loadEmployees);

  // Manual Punch Modals
  document.getElementById('btn-manual-punch').addEventListener('click', () => {
    document.getElementById('form-attendance').reset();
    document.getElementById('att-date').value = new Date().toISOString().split('T')[0];
    document.getElementById('modal-attendance').classList.add('active');
  });
  document.getElementById('close-att-modal').addEventListener('click', () => document.getElementById('modal-attendance').classList.remove('active'));
  document.getElementById('btn-cancel-att').addEventListener('click', () => document.getElementById('modal-attendance').classList.remove('active'));

  document.getElementById('form-attendance').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      empCode: document.getElementById('att-emp-code').value,
      date: document.getElementById('att-date').value,
      time: document.getElementById('att-in').value + ":00"
    };

    await apiPost('/api/attendance', payload);
    const outTime = document.getElementById('att-out').value;
    if (outTime) {
      payload.time = outTime + ":00";
      await apiPost('/api/attendance', payload);
    }

    showToast("Manual attendance clock log saved!");
    document.getElementById('modal-attendance').classList.remove('active');
    loadAttendancePortal();
  });

  // Calendar prev/next navigation
  document.getElementById('close-cal-modal').addEventListener('click', () => document.getElementById('modal-calendar').classList.remove('active'));
  document.getElementById('btn-cal-prev').addEventListener('click', async () => {
    changeMonth(-1);
  });
  document.getElementById('btn-cal-next').addEventListener('click', async () => {
    changeMonth(1);
  });

  // Issue Advance - open slide panel for selected employee
  document.getElementById('btn-issue-loan').addEventListener('click', async () => {
    try {
      const employees = await apiGet('/api/employees');
      showEmployeePickerModal(employees, async (emp) => {
        const loans = await apiGet('/api/loans');
        let loan = loans.find(l => l.empCode === emp.id);
        if (!loan) {
          openSlidePanelNew(emp.id, emp.name);
        } else {
          openSlideLoanPanel(emp.id, loan.id);
        }
      });
    } catch (err) {
      showToast('Failed to open advance panel: ' + err.message, 'error');
    }
  });

  // Slide-over panel events
  document.getElementById('close-slide-loan').addEventListener('click', closeSlideLoanPanel);
  document.getElementById('btn-cancel-slide-loan').addEventListener('click', closeSlideLoanPanel);
  document.getElementById('slide-loan-panel').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSlideLoanPanel();
  });

  document.getElementById('btn-add-loan').addEventListener('click', () => handleLoanTransaction('LOAN_GIVEN'));
  document.getElementById('btn-deduct-loan').addEventListener('click', () => handleLoanTransaction('LOAN_RECEIVED'));

  // Import Log Modal
  document.getElementById('btn-import-sheet').addEventListener('click', () => {
    document.getElementById('form-import').reset();
    document.getElementById('import-file-info').classList.add('hidden');
    document.getElementById('btn-submit-import').disabled = true;
    document.getElementById('modal-import').classList.add('active');
  });
  document.getElementById('close-import-modal').addEventListener('click', () => document.getElementById('modal-import').classList.remove('active'));
  document.getElementById('btn-cancel-import').addEventListener('click', () => document.getElementById('modal-import').classList.remove('active'));

  const dragZone = document.getElementById('import-drag-zone');
  const fileInput = document.getElementById('import-file-input');

  document.getElementById('btn-select-file').addEventListener('click', () => fileInput.click());

  dragZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dragZone.classList.add('dragover');
  });

  dragZone.addEventListener('dragleave', () => dragZone.classList.remove('dragover'));

  dragZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dragZone.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      handleFileSelected(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files.length > 0) {
      handleFileSelected(fileInput.files[0]);
    }
  });

  let selectedImportFile = null;
  function handleFileSelected(file) {
    selectedImportFile = file;
    document.getElementById('import-file-name').textContent = file.name;
    document.getElementById('import-file-info').classList.remove('hidden');
    document.getElementById('btn-submit-import').disabled = false;
  }

  document.getElementById('btn-clear-file').addEventListener('click', () => {
    selectedImportFile = null;
    document.getElementById('import-file-info').classList.add('hidden');
    document.getElementById('btn-submit-import').disabled = true;
    fileInput.value = '';
  });

  document.getElementById('form-import').addEventListener('submit', (e) => {
    e.preventDefault();
    if (selectedImportFile) {
      parseImportedFile(selectedImportFile);
    }
  });

  function triggerPayrollCalculation() {
    const tableBody = document.getElementById('payroll-table-body');
    tableBody.innerHTML = '<tr><td colspan="13" class="text-center py-4 text-muted"><i class="fas fa-spinner fa-spin"></i> Computing payroll...</td></tr>';
    setTimeout(() => executePayrollCalculation(), 50);
  }

  document.getElementById('payroll-month').addEventListener('change', triggerPayrollCalculation);

  document.getElementById('reports-month').addEventListener('change', compileComplianceStatements);
  document.getElementById('btn-print-report').addEventListener('click', () => window.print());

  document.getElementById('btn-generate-payslip').addEventListener('click', compileAndPreviewPayslip);
  document.getElementById('btn-print-payslip').addEventListener('click', printPayslipInNewWindow);
  document.getElementById('payslip-range-mode').addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'single') {
      document.getElementById('box-single-month').classList.remove('hidden');
      document.getElementById('box-range-from').classList.add('hidden');
      document.getElementById('box-range-to').classList.add('hidden');
    } else {
      document.getElementById('box-single-month').classList.add('hidden');
      document.getElementById('box-range-from').classList.remove('hidden');
      document.getElementById('box-range-to').classList.remove('hidden');
    }
  });

  // Save Settings forms
  // Company logo handling: `selectedLogoBase64` holds the in-memory choice
  // ('' = remove, data URL = replace). It is only sent when the user picked
  // or removed a logo; otherwise the saved logo is left untouched.
  let selectedLogoBase64 = null;
  const logoFileInput = document.getElementById('set-company-logo-file');
  if (logoFileInput) {
    logoFileInput.addEventListener('change', async () => {
      const file = logoFileInput.files && logoFileInput.files[0];
      if (!file) return;
      try {
        selectedLogoBase64 = await fileToLogoBase64(file);
        document.getElementById('set-company-logo-preview').src = selectedLogoBase64;
        document.getElementById('btn-remove-company-logo').style.display = 'inline-block';
        showToast('Logo ready — save registry settings to apply');
      } catch (err) {
        showToast(err.message, 'error');
        logoFileInput.value = '';
      }
    });
    const removeLogoBtn = document.getElementById('btn-remove-company-logo');
    if (removeLogoBtn) {
      removeLogoBtn.addEventListener('click', () => {
        selectedLogoBase64 = '';
        document.getElementById('set-company-logo-preview').src = 'logo.png';
        removeLogoBtn.style.display = 'none';
        logoFileInput.value = '';
        showToast('Logo will be removed on save');
      });
    }
  }

  document.getElementById('form-settings-company').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        company: {
          name: document.getElementById('set-company-name').value,
          address: document.getElementById('set-company-address').value,
          pan: document.getElementById('set-company-pan').value,
          tan: document.getElementById('set-company-tan').value,
          gst: document.getElementById('set-company-gst').value,
          registration: document.getElementById('set-company-reg').value
        }
      };
      if (selectedLogoBase64 !== null) payload.company.logoBase64 = selectedLogoBase64;
      await apiPost('/api/settings', payload, 'PUT');
      selectedLogoBase64 = null;
      const logoFileInput = document.getElementById('set-company-logo-file');
      if (logoFileInput) logoFileInput.value = '';
      showToast("Company details updated successfully!");
      loadSystemSettings();
    } catch (err) {
      console.error('Company settings save error:', err);
      showToast('Save failed: ' + err.message, 'error');
    }
  });

  document.getElementById('form-settings-rules').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        rules: {
          workStart: document.getElementById('set-rule-start').value,
          workEnd: document.getElementById('set-rule-end').value,
          gracePeriod: parseInt(document.getElementById('set-rule-grace').value),
          deductPercent: parseFloat(document.getElementById('set-rule-deduct').value),
          latePenaltyMin: parseInt(document.getElementById('set-rule-late').value),
          earlyPenaltyMin: parseInt(document.getElementById('set-rule-early').value),
          weeklyOff: document.getElementById('set-rule-weekly').value,
          workDaysMonth: parseInt(document.getElementById('set-rule-workdays').value),
          attendanceBonusAmount: parseFloat(document.getElementById('set-rule-bonus').value),
          prorateAbsentDays: document.getElementById('set-rule-prorate').checked
        }
      };
      await apiPost('/api/settings', payload, 'PUT');
      showToast("Shift compliance rules updated successfully!");
      loadSystemSettings();
    } catch (err) {
      console.error('Rules save error:', err);
      showToast('Save failed: ' + err.message, 'error');
    }
  });

  document.getElementById('form-settings-statutory').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        statutory: {
          pfEmpPercent: parseFloat(document.getElementById('set-stat-pf-emp').value),
          pfEmprPercent: parseFloat(document.getElementById('set-stat-pf-empr').value),
          pfCap: parseFloat(document.getElementById('set-stat-pf-cap').value),
          esiEmpPercent: parseFloat(document.getElementById('set-stat-esi-emp').value),
          esiEmprPercent: parseFloat(document.getElementById('set-stat-esi-empr').value),
          esiCap: parseFloat(document.getElementById('set-stat-esi-cap').value),
          ptAmount: parseFloat(document.getElementById('set-stat-pt').value)
        }
      };
      await apiPost('/api/settings', payload, 'PUT');
      showToast("Statutory contribution rates updated successfully!");
      loadSystemSettings();
    } catch (err) {
      console.error('Statutory save error:', err);
      showToast('Save failed: ' + err.message, 'error');
    }
  });

  // Swatch dynamic pickers
  document.querySelectorAll('#theme-swatch-picker .swatch').forEach(swatch => {
    swatch.addEventListener('click', async () => {
      const color = swatch.dataset.color;
      applyThemeAccent(color);
      await apiPost('/api/settings', { themeColor: color }, 'PUT');
      showToast("UI dynamic accent color modified!");
    });
  });

  // Backup handlers
  document.getElementById('btn-export-backup').addEventListener('click', async () => {
    const db = await apiGet('/api/db');
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(db, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute("href", dataStr);
    dlAnchor.setAttribute("download", `payrollhq_backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(dlAnchor);
    dlAnchor.click();
    dlAnchor.remove();
    showToast("Core database JSON backup downloaded!");
  });

  document.getElementById('restore-file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const restored = JSON.parse(evt.target.result);
        const res = await apiPost('/api/db/restore', restored);
        if (res.success) {
          showToast(res.message);
          window.location.reload();
        } else {
          showToast(res.error, "error");
        }
      } catch (err) {
        showToast("Invalid JSON file uploaded", "error");
      }
    };
    reader.readAsText(file);
  });

  // --- Global Employee Attendance Report Picker Event Listeners ---
  document.getElementById('btn-global-emp-report')?.addEventListener('click', () => {
    document.getElementById('form-global-emp-report').reset();
    const gMonth = document.getElementById('global-month-picker').value || currentMonthYear;
    document.getElementById('global-report-month').value = gMonth;
    document.getElementById('modal-global-emp-report-box').classList.add('active');
  });

  document.getElementById('close-global-report-modal')?.addEventListener('click', () => {
    document.getElementById('modal-global-emp-report-box').classList.remove('active');
  });

  document.getElementById('btn-cancel-global-report')?.addEventListener('click', () => {
    document.getElementById('modal-global-emp-report-box').classList.remove('active');
  });

  document.getElementById('form-global-emp-report')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const empInput = document.getElementById('global-report-emp-select').value;
    const targetMonth = document.getElementById('global-report-month').value;
    
    const empCode = empInput.split(' ')[0].trim();
    const employees = await apiGet('/api/employees');
    const matched = employees.find(emp => emp.id.toLowerCase() === empCode.toLowerCase() || emp.name.toLowerCase() === empInput.toLowerCase());
    
    if (!matched) {
      showToast("Selected employee is not valid! Select a valid employee from the list.", "error");
      return;
    }
    
    document.getElementById('modal-global-emp-report-box').classList.remove('active');
    await generateEmployeeAttendancePDF(matched.id, targetMonth);
  });

  // --- Attendance Calendar Modal Month & Year Input Change Listener ---
  document.getElementById('cal-month-picker')?.addEventListener('change', async (e) => {
    currentCalendarMonth = e.target.value;
    const [y, m] = currentCalendarMonth.split('-');
    const dateObj = new Date(parseInt(y), parseInt(m) - 1, 1);
    document.getElementById('cal-current-month').textContent = dateObj.toLocaleString('default', { month: 'long', year: 'numeric' });
    await renderCalendarGrid();
  });

  // --- Edit Day Attendance Form Submission & Button Listeners ---
  document.getElementById('form-edit-day-attendance')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const empCode = document.getElementById('edit-day-emp-code').value;
    const date = document.getElementById('edit-day-date').value;
    const isAbsent = document.getElementById('edit-day-absent').checked;
    const clockIn = document.getElementById('edit-day-in').value;
    const clockOut = document.getElementById('edit-day-out').value;
    
    const res = await apiPost('/api/attendance/edit', {
      empCode,
      date,
      absent: isAbsent,
      in: isAbsent ? "" : clockIn,
      out: isAbsent ? "" : clockOut
    });
    
    if (res && res.error) {
      showToast(res.error, "error");
    } else {
      showToast(`Punch times updated for ${fmtDate(date)}`);
      document.getElementById('modal-edit-day-attendance').classList.remove('active');
      
      await renderCalendarGrid();
      loadDashboard();
      loadAttendancePortal();
    }
  });

  document.getElementById('close-edit-day-modal')?.addEventListener('click', () => {
    document.getElementById('modal-edit-day-attendance').classList.remove('active');
  });

  document.getElementById('btn-cancel-edit-day')?.addEventListener('click', () => {
    document.getElementById('modal-edit-day-attendance').classList.remove('active');
  });

  } catch (initErr) {
    console.error('Init error:', initErr);
    showToast('Failed to load: ' + initErr.message, 'error');
  }

  // ======================== REAL-TIME AUTO-REFRESH ========================
  let refreshInterval = null;
  let lastRefreshTime = null;

  function getActiveTab() {
    const activeLink = document.querySelector('.nav-link.active');
    return activeLink ? activeLink.getAttribute('data-target') : null;
  }

  function startAutoRefresh() {
    if (refreshInterval) clearInterval(refreshInterval);
    refreshInterval = setInterval(async () => {
      try {
        const tab = getActiveTab();
        if (!tab) return;
        if (tab === 'dashboard') loadDashboard();
        else if (tab === 'employees') loadEmployees();
        else if (tab === 'attendance') loadAttendancePortal();
        else if (tab === 'loans') loadLoansLedger();
        else if (tab === 'payroll') {
          const month = document.getElementById('payroll-month').value;
          if (month) executePayrollCalculation();
        }
        lastRefreshTime = new Date();
        const el = document.getElementById('auto-refresh-indicator');
        if (el) el.textContent = `Auto-refreshed ${lastRefreshTime.toLocaleTimeString()}`;
      } catch (e) { /* silent refresh failure */ }
    }, 30000);
  }

  // Add refresh indicator to header
  const headerRight = document.querySelector('.header-right');
  if (headerRight) {
    const indicator = document.createElement('span');
    indicator.id = 'auto-refresh-indicator';
    indicator.className = 'small-text text-muted';
    indicator.style.fontSize = '10px';
    indicator.style.marginRight = '8px';
    headerRight.prepend(indicator);
  }

  // Start auto-refresh and restart on tab switch
  startAutoRefresh();
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', () => {
      setTimeout(startAutoRefresh, 100);
    });
  });

  lucide.createIcons();
});
