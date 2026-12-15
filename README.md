# PayrollHQ

**Premium Employee Attendance & Payroll Management System**

A self-hosted, desktop-first payroll and attendance platform for small and mid-sized businesses. Track employee attendance, manage loans & advances, compute statutory deductions (PF / ESI / PT), generate payslips, and sync biometric devices — all from a local Electron application backed by Supabase.

![PayrollHQ](logo/icon.png)

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-4.22-grey?logo=express)](https://expressjs.com/)
[![Supabase](https://img.shields.io/badge/Supabase-2.x-green?logo=supabase)](https://supabase.com/)
[![Electron](https://img.shields.io/badge/Electron-42-blue?logo=electron)](https://www.electronjs.org/)
[![Vitest](https://img.shields.io/badge/Vitest-4-yellow?logo=vitest)](https://vitest.dev/)
[![License: ISC](https://img.shields.io/badge/License-ISC-lightgrey)](LICENSE)

---

## About

PayrollHQ is a self-hosted, desktop-first payroll and attendance platform built for small and mid-sized businesses. It runs locally on your machine as an Electron app, keeps data in Supabase, and handles employee onboarding, attendance tracking, loans & advances, statutory deductions (PF / ESI / PT), payslip generation, and biometric device sync — without relying on a public cloud payroll service.

---

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Running in Development](#running-in-development)
- [Building the Desktop Installer](#building-the-desktop-installer)
- [API Overview](#api-overview)
- [Biometric Device Integration](#biometric-device-integration)
- [Testing](#testing)
- [Security](#security)
- [License](#license)

---

## Features

| Module | Capabilities |
|--------|--------------|
| **Authentication** | Username/password login, bcrypt hashing, session persistence in Supabase, role-based access (admin/viewer/editor), rate-limited login/register |
| **Employees** | Onboard employees with salary type (Fixed/Hourly), bank details, PF/ESI/PT compliance flags, avatar uploads |
| **Attendance** | Punch tracking with cross-midnight shift support, late/early-departure penalties, overtime calculation, half-day detection |
| **Payroll** | Monthly payroll computation engine, PF/ESI/PT statutory deductions, loan EMI deductions, net-salary floor at ₹0, lock/payroll-paid toggles |
| **Loans & Advances** | Loan issuance, repayment tracking, outstanding balance computation, payroll-linked recovery |
| **Settings** | Company profile (GST/PAN/TAN), work rules (start/end, grace, OT threshold), statutory rates, weekly-off day, theme color |
| **Biometric** | ZKTeco device connection over TCP/IP, real-time log sync, auto employee matching by enrollment ID |
| **Desktop** | Electron wrapper with system tray, auto-launch at login, local-access token gating, HTTPS option |
| **Mobile** | Capacitor-ready Android companion (employee portal) |

---

## Tech Stack

**Backend**
- [Node.js](https://nodejs.org/) + [TypeScript](https://www.typescriptlang.org/)
- [Express](https://expressjs.com/) web framework
- [Supabase](https://supabase.com/) (PostgreSQL) data layer via `@supabase/supabase-js`
- [Pino](https://getpino.io/) structured logging

**Desktop**
- [Electron](https://www.electronjs.org/) (frameless window, system tray, auto-launch)
- [electron-builder](https://www.electron.build/) (Windows NSIS installer, x64)

**Mobile**
- [Capacitor](https://capacitorjs.com/) (Android employee portal)

**Validation & Security**
- [Zod](https://zod.dev/) schema validation
- [bcryptjs](https://www.npmjs.com/package/bcryptjs) password hashing
- [Helmet](https://helmetjs.github.io/) security headers
- [CORS](https://www.npmjs.com/package/cors) with origin allow-list
- IP-based rate limiting on auth endpoints

**Testing**
- [Vitest](https://vitest.dev/) — 101 passing tests covering payroll calculation, attendance duration, OT/penalty logic, PF/ESI/PT, and PDF aggregation

---

## Project Structure

```
PayrollHQ/
├── electron/
│   └── main.js                 # Electron main process (tray, window, server bootstrap)
├── public/                     # Frontend SPA (HTML/CSS/JS served by Express)
│   ├── index.html              # Admin dashboard
│   ├── employee.html           # Employee portal
│   ├── app.js / employee-app.js
│   ├── styles.css, manifest.json, sw.js
│   └── *.html                  # Legal pages, contact, leadgen, etc.
├── src/
│   ├── index.ts                # HTTP/HTTPS server entry point
│   ├── app.ts                  # Express app, middleware, route mounting
│   ├── config.ts               # Runtime config (.env loader, host/port/Supabase)
│   ├── localToken.ts           # Local access token (localhost-only gating)
│   ├── logger.ts               # Pino logger with secret redaction
│   ├── types.ts                # Shared TypeScript interfaces
│   ├── helpers.ts              # Date/time/payroll formatting helpers
│   ├── middleware/
│   │   ├── auth.ts             # Session verification (cookie / Bearer)
│   │   ├── errorHandler.ts     # Centralized error middleware
│   │   └── validate.ts         # Zod request validation
│   ├── routes/
│   │   ├── authRoutes.ts       # Login / register / verify / logout
│   │   ├── employeeRoutes.ts   # Employee CRUD
│   │   ├── attendanceRoutes.ts # Attendance logs & summary
│   │   ├── payrollRoutes.ts    # Payroll calc / lock / paid toggle
│   │   ├── loanRoutes.ts       # Loans & repayments
│   │   ├── settingsRoutes.ts   # Company & rule settings
│   │   ├── systemRoutes.ts     # System info / health
│   │   ├── dbRoutes.ts         # Database utilities
│   │   ├── contactRoutes.ts    # Contact form
│   │   ├── licenseRoutes.ts    # License activation & validation
│   │   └── biometricRoutes.ts  # ZKTeco device control
│   ├── services/
│   │   ├── authService.ts      # Login, register, session TTL
│   │   ├── supabaseService.ts  # Supabase client + client-scoped query wrapper `q()`
│   │   ├── licenseService.ts   # Encrypted local license config (AES-256-GCM)
│   │   ├── biometricAgent.ts   # WebSocket server for biometric device sync (port 7788)
│   │   ├── attendanceService.ts# Attendance recalculation
│   │   └── emailService.ts     # Resend email stub
│   ├── utils/
│   │   ├── payrollCalc.ts      # Central payroll engine (single source of truth)
│   │   ├── attendanceCalc.ts   # Attendance status / OT / penalty computation
│   │   ├── asyncHandler.ts     # Express async error wrapper
│   │   └── ruleDefaults.ts     # Typed settings accessors with defaults
│   └── validators/
│       ├── *.Schemas.ts        # Zod schemas for every request body
│       └── index.ts
├── tests/
│   ├── payroll-calculation.test.ts
│   └── duration.test.ts
├── scripts/
│   ├── inline-env.js           # Post-build env inlining
│   └── generate-icons.js       # Icon generation
├── worker/                     # Cloudflare Workers stub (wrangler.toml)
├── logo/                       # App icons (ICO, PNG, various sizes)
├── supabase-schema.sql         # Supabase table definitions
├── auth-schema.sql             # Auth-specific schema
├── package.json
├── tsconfig.json
├── electron-builder.yml        # Windows NSIS packaging config
├── capacitor.config.json       # Capacitor mobile config
└── .env                        # Local secrets (gitignored — never commit)
```

---

## Prerequisites

- **Node.js** 18+ and **npm**
- A **Supabase** project (URL + anon/service role key)
- **Windows** (for building the `.exe` installer; development runs on any platform)

---

## Quick Start

### 1. Clone the repository

```bash
git clone https://github.com/PRATIKKADU53/PayrollHQ.git
cd PayrollHQ
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

Copy your environment variables into a `.env` file at the project root:

```env
PORT=3000
PAYROLLHQ_HOST=127.0.0.1
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_KEY=your-service-role-key
RESEND_API_KEY=optional-resend-key
PAYROLLHQ_ENCRYPTION_KEY=optional-encryption-key
```

> ⚠️ **Never commit `.env`.** It contains your Supabase service key. It is already listed in `.gitignore`.

### 4. Set up the database

Apply the schema to your Supabase project:

```sql
-- run supabase-schema.sql and auth-schema.sql in your Supabase SQL editor
```

### 5. Run the development server

```bash
npm run dev
```

The server starts on `http://127.0.0.1:3000` (localhost-only by default).

### 6. Run with Electron (desktop app)

```bash
npm run build          # compile TypeScript
npm run electron       # launch Electron window
```

---

## Configuration

Configuration is loaded from `.env` (or next to the packaged executable) via `src/config.ts`.

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | HTTP server port |
| `PAYROLLHQ_HOST` | `127.0.0.1` | Bind address. Set to `0.0.0.0` only if you explicitly want LAN access |
| `SUPABASE_URL` | — | Supabase project URL |
| `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_KEY` | — | Supabase API keys |
| `RESEND_API_KEY` | — | Optional email sending |
| `PAYROLLHQ_ENCRYPTION_KEY` | `payrollhq-v1-secure-key` | Key for encrypted local license config |
| `NODE_ENV` | — | Set to `production` for file logging and secure cookies |

### Security defaults

- The server binds to **127.0.0.1** by default — not reachable from the network.
- A **local access token** is generated on first run and stored in the app data directory. The Electron window loads `/?t=<token>`; a plain browser without the token receives `403 Forbidden`.
- Session cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` in production.
- Secrets (passwords, tokens, license keys) are redacted from logs.

---

## Running in Development

```bash
# Start the API server with hot reload
npm run dev

# Type-check without emitting
npm run typecheck

# Run the test suite
npm test

# Format / lint (if configured)
npx tsc --noEmit
```

---

## Building the Desktop Installer

```bash
# Compile TypeScript + build Windows NSIS installer (x64)
npm run dist

# Output: dist-electron/PayrollHQ Setup x.x.x.exe
```

Packaging details are in `electron-builder.yml`. The installer:
- Targets Windows x64 via NSIS (oneClick, per-user installable)
- Creates desktop + Start Menu shortcuts
- Runs the app after install finishes
- Uses the bundled `logo/icon.ico` for the executable and installer icon

> The packaged Electron binary is pre-icon-edited (`electron-dist/`). Rebuilding requires `rcedit` if you need to change the application icon.

---

## API Overview

All API routes are prefixed with `/api`. Most routes require a valid session cookie (`phq_session`) or `Authorization: Bearer <token>` header.

### Auth (`/api/auth`)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/login` | Authenticate user, set session cookie |
| `POST` | `/register` | Create new admin account (license user-limit aware) |
| `GET` | `/verify` | Validate current session |
| `POST` | `/logout` | Destroy session |

### Employees (`/api/employees`) — `requireAuth`
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/` | List employees |
| `POST` | `/` | Create employee |
| `PUT` | `/:id` | Update employee |
| `DELETE` | `/:id` | Delete employee |

### Attendance (`/api/attendance`) — `requireAuth`
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/` | List attendance logs |
| `POST` | `/` | Record / upsert attendance |
| `GET` | `/summary` | Monthly attendance summary per employee |

### Payroll (`/api/payroll`) — `requireAuth`
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/calculate` | Compute payroll records for a month |
| `POST` | `/lock` | Lock/persist a month's payroll |
| `PUT` | `/paid` | Toggle paid status for an employee |
| `GET` | `/` | List locked payroll months |

### Loans (`/api/loans`) — `requireAuth`
CRUD for loans, advances, and repayments with outstanding-balance computation.

### Settings (`/api/settings`) — `requireAuth`
Company profile, work rules, statutory rates, theme, and logo management.

### Biometric (`/api/biometric`) — `requireAuth`
Connect/disconnect ZKTeco devices and trigger log sync.

### System (`/api/system`) — `requireAuth`
Server health, license status, and system info.

---

## Biometric Device Integration

PayrollHQ includes a **biometric agent** (WebSocket server on port `7788`) for ZKTeco time-attendance terminals.

1. Connect the device via TCP/IP from `/api/biometric` (device IP + port, default `4370`).
2. The device pushes punch logs to the agent.
3. Logs are matched to employees by enrollment ID and written to the `attendance` table with auto-computed duration, OT, and status.

See `src/services/biometricAgent.ts` for the sync protocol.

---

## Testing

```bash
npm test
```

Suite: **101 tests passing** across 2 files:

- `tests/payroll-calculation.test.ts` — payroll engine (PF/ESI/PT/OT/late penalties, net-salary floor, hourly vs fixed, loans)
- `tests/duration.test.ts` — attendance duration, cross-midnight shifts, debounce, PDF report aggregation

Type-check:
```bash
npm run typecheck
```

---

## Security

- `.env` and `config.enc` (local license store) are **gitignored** and must never be committed.
- The default bind address is `127.0.0.1` only. To expose on LAN, set `PAYROLLHQ_HOST=0.0.0.0` — every request still requires the local access token.
- Passwords are hashed with bcrypt (10 rounds).
- Session tokens are stored in Supabase with TTL; expired sessions are cleaned hourly.
- All secrets are redacted from Pino logs.

---

## License

ISC License. See [LICENSE](LICENSE) for details.

---

## Support

For issues, feature requests, or deployment help, open a GitHub issue in this repository or contact the maintainer.

**PayrollHQ** — Built for payroll, designed for the desktop.