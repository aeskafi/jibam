<div align="center">

<img src="build/icon.png" alt="Jibam Logo" width="96" height="96" />

# Jibam (جیبم)

### Offline-First Personal & Household Double-Entry Accounting

**Private, multi-currency, dual-calendar (Gregorian & Jalali) desktop finance manager for Windows, macOS, and Linux.**

[![CI](https://github.com/aeskafi/jibam/actions/workflows/ci.yml/badge.svg)](https://github.com/aeskafi/jibam/actions/workflows/ci.yml)
[![Release](https://github.com/aeskafi/jibam/actions/workflows/release.yml/badge.svg)](https://github.com/aeskafi/jibam/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

*English • فارسی (RTL) • Türkçe*

</div>

---

## Why Jibam?

Most personal finance apps either lock your financial history in the cloud, break when you live across multiple currencies, or double-count credit card repayments and currency exchanges as expenses.

**Jibam** is built to be your private, local-first financial ledger:
- **100% Local & Private**: Your entire database stays on your own computer in SQLite — with optional **AES-256-GCM at-rest vault encryption** and **App Lock** (PIN, 3×3 Pattern, Master Password, and OS Biometrics).
- **True Double-Entry Accuracy**: Credit card repayments, wallet-to-wallet transfers, and currency exchanges never inflate your income or expense totals.
- **Built for Multi-Currency & International Life**: Track checking accounts, credit cards, cash, and multi-currency safes across `TRY`, `USD`, `EUR`, `GBP`, `IRT`, `IRR`, `GEL`, `AED`, `CAD`, and more — with live FX rates and automatic offline cache fallback.
- **Native Dual Calendar & RTL**: Switch seamlessly between **Gregorian** and **Jalali (Shamsi)** calendars and **English**, **Persian (RTL + bundled Vazirmatn font)**, and **Turkish** at runtime.

---

## Key Features

### 1. Security, App Lock & Local Encrypted Vault
- **Multiple Unlock Methods (combinable)**:
  - **PIN Code** (4–12 digits, keypad + keyboard support)
  - **3×3 Pattern Lock** (interactive drag gesture grid)
  - **Master Password** (passphrase)
  - **OS Native Biometrics** (macOS Touch ID / Apple Watch, Windows Hello Face & Fingerprint, Linux `fprintd` / Polkit PAM)
- **AES-256-GCM Encrypted Database Vault**: Optionally encrypts `jibam.sqlite` into `jibam.vault` whenever Jibam locks or closes and removes the plaintext SQLite file from disk.
- **Main-Process IPC Gate**: While locked, all data IPC channels are blocked in the Electron main process.
- **OS Keychain Secret Protection**: Encrypts SMTP & backup ZIP passwords via Electron's `safeStorage` and strips credentials from exported JSON snapshots.
- **Auto-Lock Policies**: Configurable idle timer, lock on minimize, lock on system sleep/screen lock, brute-force cooldown, and `Ctrl/Cmd+L` instant lock.

### 2. Professional Reports & Multi-Format Export Sheet
- **Filter Anything**: Combine **date ranges** (presets + Jalali/Gregorian pickers), **price ranges** (in Base Currency or Original Currency), free-text search, multi-select **categories** (with subcategory expansion & uncategorized toggle), **wallets**, **merchants/people**, **transaction types**, **currencies**, **settlement status**, and **split transactions**.
- **Interactive Table Sheet & Grouped Views**: Inspect sortable detailed spreadsheets (with a 14-column visibility chooser and pinned Grand Totals row) or switch to **By Category**, **By Merchant/Person**, **By Wallet**, **By Month**, and **By Currency** summary sheets with click-to-drill-down.
- **Multi-Format Exports**:
  - **PDF (`.pdf`)** — Print-ready A4 Portrait/Landscape reports with KPI cards, repeating headers, page numbers, and full RTL/Persian/Turkish Unicode rendering.
  - **Excel (`.xlsx`)** — Multi-sheet workbooks (`Summary`, `Transactions`, `By Category`, `By Entity`, `By Wallet`, `By Month`, `By Currency`).
  - **CSV (`.csv`)** — UTF-8 with BOM for clean Excel compatibility.
  - **HTML (`.html`)**, **JSON (`.json`)**, and **1-Click Copy Sheet (TSV)** for pasting directly into Excel or Google Sheets.

### 3. Category Management, Hierarchy & Duplicate Merging
- Organize parent categories and subcategories with **Hierarchy View** and **Flat List** modes.
- Set multilingual category names (`EN`, `FA`, `TR`) and per-category monthly budgets with live transaction counts and spending totals.
- **Smart Duplicate Detector**: Automatically finds exact, plural, normalized, or overlapping duplicate categories and merges them in one click — atomically reassigning transactions, merchant defaults, recurring subscriptions, and child categories without losing history.
- Bulk organize, bulk merge, and safe delete with transaction reassignment.

### 4. Wallets, Multi-Currency Safe & Shared Expenses (Splits & Debts)
- **Wallets & Safe**: Track Checking, Credit Cards (with credit limit tracking), Physical Cash, Multi-Currency Safes (per-currency sub-balances), Digital Wallets, and Transit accounts, with 1-click balance reconciliation and archive support.
- **Entities & Person Ledgers**: Track merchants, employers/clients, and friends/family separately. Split expenses with one or multiple people, track loans (`RECEIVABLE` / `PAYABLE`), record settlements, waive debt (non-cash), reconcile person balances, and merge duplicate entities while preserving import aliases.
- **Recurring Subscriptions**: Schedule monthly or yearly bills with automatic logging on due dates.
- **Quick Duplicate Transaction**: One-click inline duplicate action on every transaction row to pre-fill the transaction modal (defaulting the date to today) for fast editing and saving as a new entry.

### 5. Adaptive Excel / CSV / JSON Import & Safe Backups
- **Smart Import Wizard**: Drag-and-drop `.xlsx`, `.xls`, `.csv`, `.json`, or `.json.gz` files. Auto-detects layout patterns (debit/credit, signed amounts, multi-currency, canonical), normalizes mixed Jalali/Turkish/ISO/Excel dates, skips summary/error rows, and clusters noisy merchant names using fuzzy matching.
- **Full Snapshot Backup & Safe Restore**: Export to `.sqlite`, `.json.gz`, or `.xlsx`; restore cleanly with an automatic pre-restore safety backup first.
- **Google Drive Encrypted Backups**: Optional Google Sign-In (Desktop OAuth 2.0 + PKCE) that uploads client-side **AES-256-GCM encrypted** snapshots (`JIBAMGD1`) to your private Google Drive `appDataFolder`, with scheduled auto-backups (`DAILY`, `WEEKLY`, `MONTHLY`), retention pruning, and one-click restore. Credentials and passphrases are protected locally via OS `safeStorage`.
- **Automated Email Backups**: Optional scheduled backups (`DAILY`, `WEEKLY`, `MONTHLY`) via SMTP with AES-256 password-protected `.zip` attachments.

---

## Download & Installation

### Pre-built Installers (Recommended)
Download the latest installer for your operating system from the [**Releases**](https://github.com/aeskafi/jibam/releases) page:

| Platform | Available Formats |
| :--- | :--- |
| **Windows** | `.exe` (NSIS installer, x64) |
| **macOS** | `.dmg` (Apple Silicon `arm64` & Intel `x64`) |
| **Linux** | `.AppImage` & `.deb` (x64) |

> **Note on unsigned open-source builds**: Because releases are community-built without paid Apple/Microsoft signing certificates, macOS Gatekeeper or Windows SmartScreen may show a one-time warning on first launch. Every release includes a `SHA256SUMS.txt` file so you can verify download integrity.

### Where Your Data Lives Locally
Jibam stores your database strictly on your local machine inside Electron's standard application data folder:
- **Linux**: `~/.config/jibam/jibam.sqlite` (or `jibam.vault` when encrypted)
- **macOS**: `~/Library/Application Support/jibam/jibam.sqlite`
- **Windows**: `%APPDATA%\jibam\jibam.sqlite`

---

## Run & Build from Source

### Prerequisites
- **Node.js 20+** (20.19+ or 22 LTS recommended)
- **npm** (comes with Node.js)

### Quick Start
```bash
# 1. Clone the repository
git clone https://github.com/aeskafi/jibam.git
cd jibam

# 2. Install dependencies
npm ci

# 3. Rebuild better-sqlite3 for Electron (required when running Electron locally)
npm run rebuild

# 4. Run in development mode (Vite HMR + Electron)
npm run dev
```

### Common Scripts
```bash
# Typecheck renderer, shared, and Electron main/preload
npm run typecheck

# Run unit tests (Node runtime — right after `npm ci`)
npm test

# Run unit tests against the Electron-rebuilt better-sqlite3 binary
npm run test:electron

# Build production renderer (dist/) and Electron bundles (dist-electron/)
npm run build

# Build & launch desktop app locally (Linux/macOS helper)
npm run desktop:run

# Package platform installers into release/
npm run dist:linux
npm run dist:win
npm run dist:mac
```

---

## Architecture & Project Structure

```text
jibam/
├── .github/workflows/
│   ├── ci.yml                   # Cross-platform CI (Ubuntu, Windows, macOS)
│   └── release.yml              # Multi-platform tagged release builder & publisher
├── src/
│   ├── main/                    # Electron Main Process & Preload
│   │   ├── main.ts              # Window lifecycle, IPC lock gate, PDF renderer, menu config
│   │   ├── preload.ts           # Context-isolated window.jibamApi bridge
│   │   ├── db/
│   │   │   ├── schema.ts        # SQLite DDL, migrations & indexes (WAL mode, FK ON)
│   │   │   ├── seed.ts          # Default settings, multilingual categories, wallets & FX
│   │   │   └── ledger.ts        # Double-entry repository, reports engine, category merge & ETL
│   │   └── services/
│   │       ├── security.ts      # PIN/Pattern/Password scrypt auth, AES-256-GCM vault, safeStorage
│   │       ├── biometrics.ts    # macOS Touch ID, Windows Hello, Linux fprintd / Polkit PAM
│   │       ├── reports.ts       # PDF (Chromium), multi-sheet XLSX, CSV, HTML & JSON exporter
│   │       ├── fx.ts            # Live FX (open.er-api.com -> frankfurter.app) + offline cache
│   │       ├── backup.ts        # .sqlite, sanitized .json.gz, .xlsx export; safe restore; AES ZIP
│   │       ├── googleDrive.ts   # Google OAuth 2.0 PKCE + AES-256-GCM Drive appDataFolder backups
│   │       └── emailScheduler.ts# node-cron + Nodemailer automated email backups
│   ├── shared/                  # Shared between Main, Renderer, and Tests
│   │   ├── types.ts             # Domain, DB, report & security TypeScript interfaces
│   │   ├── ipc.ts               # Typed JibamApi IPC contract
│   │   ├── currencies.ts        # Currency metadata & Intl money formatting
│   │   ├── calendar.ts          # Gregorian <-> Jalali & messy date normalization
│   │   └── etl.ts               # SheetJS multi-sheet parser, snapshot/seed ETL, fuzzy clustering
│   ├── utils/
│   │   └── dateEngine.ts        # Self-contained Jalali/Gregorian date engine with year guards
│   └── renderer/                # React 19 + Tailwind CSS Frontend
│       ├── App.tsx              # App shell, lock gate, quick-lock, shortcuts, theme/lang switcher
│       ├── i18n/                # Translations (en, fa RTL, tr)
│       ├── components/          # LockScreen, PatternGrid, SecuritySettingsPanel, GoogleDriveBackupPanel, TransactionModal, SmartDatePicker
│       └── pages/               # Dashboard, Ledger, Reports, Categories, Wallets, Entities, Recurring, Import, Settings
├── scripts/
│   ├── build-electron.mjs       # esbuild bundler for Electron main & preload
│   └── launch-desktop.sh        # Local desktop build & launch helper
└── tests/
    ├── ledger.test.ts           # Double-entry, splits, categories merge, reports & export tests
    ├── calendar-etl.test.ts     # Dual-calendar & adaptive ETL tests
    ├── google-drive.test.ts     # AES-256-GCM Drive encryption & snapshot roundtrip tests
    └── security.test.ts         # App lock, brute-force cooldown, AES-256 vault & safeStorage tests
```

---

## Core Double-Entry Model

| Transaction Type | Wallet Impact | P&L (Income/Expense) | Person Debt Ledger |
| :--- | :--- | :--- | :--- |
| `EXPENSE` | Deducts from source wallet | Counts as Expense | Adds split share(s) to person(s) if split |
| `INCOME` | Credits source wallet | Counts as Income | Excluded (separate from personal debt) |
| `EXPENSE_REFUND` | Credits source wallet | Nets against Expense | — |
| `TRANSFER` | Moves source → target wallet | Excluded (no double-counting) | — |
| `EXCHANGE` | Moves source curr → target curr | Excluded (no double-counting) | — |
| `RECEIVABLE` / `PAYABLE` | Deducts / credits wallet | Excluded | Updates person receivable / payable |
| `DEBT_SETTLEMENT` | Credits wallet | Excluded | Reduces person balance |
| `DEBT_WAIVER` / `DEBT_ADJUSTMENT` | Zero wallet impact | Excluded | Non-cash forgiveness / reconciliation |
| `EXPENSE_BY_PERSON` | Zero wallet impact | Counts as Household Expense | Credits paying person's ledger |
| `BALANCE_ADJUSTMENT` | Adjusts wallet balance | Excluded | — |

---

## Automated Releases (CI/CD)

This repository includes GitHub Actions workflows in `.github/workflows/`:
- **CI (`ci.yml`)**: Runs typecheck, unit tests, and production builds on **Ubuntu**, **Windows**, and **macOS** on every push/PR to `main`.
- **Multi-Platform Release (`release.yml`)**: Push a semantic version tag to automatically build and publish installers for all 3 platforms with `SHA256SUMS.txt`:
  ```bash
  git tag v1.1.0
  git push origin v1.1.0
  ```

---

## Contributing

Contributions, bug reports, translations, and feature ideas are warmly welcome!
1. Fork the repository and create a feature branch (`git checkout -b feat/your-feature`).
2. Run `npm run typecheck` and `npm test` (or `npm run test:electron`) to verify everything passes.
3. Open a Pull Request describing your changes.

---

## License

Released under the [MIT License](LICENSE).
