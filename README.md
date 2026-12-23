# CartSync — Local-First Grocery & Household Lists

A sleek, mobile-first, local-first grocery and household shopping list **Progressive Web Application (PWA)** with real-time multi-device synchronization, automatic device attribution, and embedded SQLite persistence.

Built with **Vite, React 18, TypeScript, Tailwind CSS, Lucide Icons, IndexedDB, Node.js 22 (`node:sqlite`), Express, and WebSockets**.

---

## Screenshots

| Desktop (Light) | Desktop (Dark) |
| :---: | :---: |
| ![CartSync Desktop Light Mode](docs/screenshots/desktop-light.png) | ![CartSync Desktop Dark Mode](docs/screenshots/desktop-dark.png) |

<p align="center">
  <img src="docs/screenshots/mobile-list.png" alt="CartSync Mobile View" width="320" />
</p>

---

## Key Highlights

### Modern & Mobile-First UI
- Uncluttered, calm aesthetic inspired by Apple Reminders and Things 3 with full **Light** and **Dark** themes.
- Sticky bottom thumb-friendly quick-add bar for effortless one-handed entry while walking supermarket aisles.
- Horizontal list switcher pills with live active item count badges; `+ New`, edit, and delete actions tucked cleanly into the header and list `...` menus to prevent clutter on small screens.
- Smooth horizontal swipe gestures (`useSwipeListNavigation`) to switch between lists on touch devices.
- Distraction-free completed items accordion with bulk **Uncheck all** / **Clear** actions and undo toast feedback.
- Hardware / browser back button interception (`useModalBackNavigation`) for fluid modal dismissal on Android and mobile browsers.
- Universal pull-down-to-dismiss bottom sheets (`usePullDownDismiss` + `PullDownHandle`) with rubber-band elasticity and velocity flick detection.

### Local-First Dual-Database & Real-Time Sync
- **Client Storage**: Browser IndexedDB (`cartsync_db`) with `localStorage` fallback. Works 100% offline with instant, zero-latency updates even in basement aisles with no cell signal.
- **Server Storage**: Embedded **SQLite (`server/cartsync.db`)** via Node 22 native `node:sqlite`. Zero external database services required — ACID-compliant, durable, and self-contained.
- **Real-Time WebSockets**: Bi-directional push synchronization with automatic reconnect, half-open socket detection on `visibilitychange`, and authoritative tombstone-based conflict resolution.
- **Outbox & Sync Status**: Live connection badge (`Live`, `Syncing`, `Offline`) opening `SyncStatusModal` with peer count, sync health, and manual authoritative sync.

### Security, Household Access & Admin Control Center
- **Household PSK Authentication**: Optional `HOUSEHOLD_SECRET` token protection across REST `/api/*` endpoints and WebSocket handshakes (`cartsync-auth` subprotocol or `?token=`) using timing-safe comparison.
- **Household PIN & Master Admin Passcode**: Optional lock screen and restricted admin settings.
- **WebAuthn Biometrics**: TouchID, FaceID, and Windows Hello support for passwordless administrative unlocks.
- **Admin Control Center (`AdminModal`)**: Database backup/export (with validation), household reset utilities, and security configuration.

### Smart Input, Duplicate Detection & Auto-Routing
- **Natural Language Parsing**: Extracts quantities, units, and categories automatically (e.g., *"3 Honeycrisp apples"*, *"Oat milk 2L"*, *"Eggs dozen"*).
- **Category Manager (`CategoryManagerModal`)**: Customize aisle ordering and display.
- **Auto-List Routing (`AutoListRulesModal`)**: Automatically route matching items to dedicated lists (e.g., medications to *Pharmacy*, bulk goods to *Costco*).
- **Intelligent Duplicate Detection**: Matches incoming items against active items using case/whitespace normalization and plural folding while preserving explicit qualifiers/modifiers (e.g., `Soap - Daddy` vs `Soap - Mommy`, `Milk (Almond)` vs `Milk (Oat)`).

### Device Attribution & Multi-Device Contributors
- Automatically detects device type (Phone, Tablet, Desktop, Laptop, Home Hub) and assigns friendly names (e.g., *Kitchen iPad*, *Dad Phone*).
- Customizable device name, avatar color, and icon.
- **Contributor Badges & LIFO Decrement Stack**: Tracks the primary creator and subsequent incrementing devices (`+1` themed pill). Decrementing reverses the most recent contributor in LIFO order.
- **Glassmorphic Event Toasts**: Frosted banners for item creation and deletion (with Undo); quantity adjustments stay silent.

### Dedicated Shop Mode & PWA
- **Shop Mode (`ShopModeView`)**: Full-screen, high-contrast OLED true-black aisle view with progress meter, haptic feedback (`triggerHaptic`), and Screen Wake Lock (`useShopModeWakeLock`) with 4-minute inactivity auto-release.
- **Installable PWA**: `manifest.json`, offline service worker caching, and a non-intrusive `AppUpdateBanner` prompting users when a new version is available.

---

## Project Structure

```text
cartsync/
├── docs/screenshots/      # README UI screenshots (desktop light/dark, mobile)
├── public/                # Static PWA assets, icons, manifest, service worker
├── scripts/               # Version bumping utilities (bump-version.js, next-version.js)
├── server/                # Express + WebSocket + native node:sqlite backend
│   ├── db.js              # SQLite schema, migrations, and queries
│   └── index.js           # REST API, WS server, static serving
├── src/
│   ├── components/        # UI components, modals, drawers, Shop Mode
│   ├── context/           # React contexts (app state, sync, theme, auth)
│   ├── hooks/             # Swipe, wake lock, pull-to-dismiss, back nav, SW updates
│   ├── storage/           # IndexedDB / localStorage persistence & schema
│   ├── sync/              # WebSocket client, outbox, conflict resolution
│   ├── types/             # Shared TypeScript definitions
│   └── utils/             # Smart categorizer, duplicate detection, device detector
├── tests/                 # 49 Vitest test suites
├── Dockerfile             # Multi-stage Alpine container (BUILDPLATFORM-safe)
└── docker-compose.yml     # Single-command deployment with persistent SQLite volume
```

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Development Mode (Frontend + Backend)
Run the SQLite & WebSocket sync server:
```bash
npm run server
```
Server runs on `http://localhost:3001` (WebSocket: `ws://localhost:3001`). SQLite persists to `server/cartsync.db`.

In a second terminal, start the Vite dev server:
```bash
npm run dev
```
Frontend runs on `http://localhost:5173`.

### 3. Production Build
```bash
npm run build
```
Output is written to `dist/` and served directly by `npm start` / `npm run server`.

### 4. Preview Production Build
```bash
npm run preview
```

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite development server (`localhost:5173`) |
| `npm run server` / `npm start` | Start Node 22 Express + SQLite + WebSocket server (`localhost:3001`) |
| `npm run build` | Type-check (`tsc`) and build production bundle to `dist/` |
| `npm run preview` | Preview the production `dist/` bundle locally |
| `npm test` | Run all Vitest test suites |
| `npm run bump:patch` | Bump patch version via `scripts/bump-version.js` |
| `npm run bump:minor` | Bump minor version via `scripts/bump-version.js` |
| `npm run bump:major` | Bump major version via `scripts/bump-version.js` |

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3001` | HTTP & WebSocket server port |
| `HOUSEHOLD_SECRET` | *(unset)* | Optional Pre-Shared Key (PSK) required for `/api/*` and WebSocket connections |

---

## Docker & Containerization

CartSync ships with a multi-stage Alpine `Dockerfile` that builds the frontend on `$BUILDPLATFORM` (avoiding QEMU arm64 crashes) and serves both the static PWA and the Node 22 SQLite/WebSocket server on port `3001`.

### Quickstart with Docker Compose (Recommended)
```bash
docker compose up --build -d
```
Access the app at `http://localhost:3001`. Data persists in the `cartsync-sqlite-data` volume.

### Standalone Docker Run
```bash
# Build image
docker build -t cartsync:latest .

# Run with persistent volume
docker run -d \
  -p 3001:3001 \
  -v cartsync-data:/app/data \
  --name cartsync-app \
  cartsync:latest
```

---

## Testing

CartSync includes **49 automated Vitest test suites** covering:
- Shop Mode OLED view, wake lock inactivity timer, and haptic feedback
- Pull-to-dismiss bottom sheets, velocity flick, and nested scroll handling
- PSK token authentication, timing-safe comparison, WS upgrade 401, and security headers
- Admin PIN security, WebAuthn biometrics, and backup validation
- Service worker network-first updates and update banner lifecycle
- Intelligent duplicate detection, plural normalization, and modifier distinction
- Multi-device contributor badge stacking and LIFO decrement reversal
- Authoritative sync, outbox acknowledgements, tombstones, and half-open WS recovery
- Smart natural language categorization, unit extraction, and auto-list routing
- List CRUD, edit/rename metadata, cascade operations, and delete slider confirmation
- Responsive UI/UX, contrast, and touch target checks
- Docker multi-stage build and CI/CD workflow verification

Run the full test suite with:
```bash
npm test
```
