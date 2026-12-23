import express from 'express';
import http from 'http';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { cartSyncDb, validateBackupPayload } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.resolve(__dirname, '../dist');

const PORT = process.env.PORT || 3001;

const app = express();
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});

function getAllowedCorsOrigins() {
  const raw = process.env.CORS_ALLOWED_ORIGINS || '';
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

app.use(
  cors({
    origin(origin, callback) {
      // Allow requests with no Origin header (same-origin, curl, mobile apps)
      if (!origin) {
        return callback(null, true);
      }

      const allowedOrigins = getAllowedCorsOrigins();
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      if (process.env.NODE_ENV !== 'production') {
        try {
          const parsed = new URL(origin);
          if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
            return callback(null, true);
          }
        } catch (_) {
          // Malformed Origin header - fall through to reject
        }
      }

      return callback(null, false);
    },
  })
);
app.use(express.json());

// Timing-safe comparison for secrets / bearer tokens
export function tokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return false;
  }
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// Shared Household Pre-Shared Key (Bearer Token)
export function getHouseholdSecret() {
  return process.env.HOUSEHOLD_SECRET || process.env.SYNC_AUTH_TOKEN || '';
}

// HTTP Authentication Middleware for /api/* routes (excluding /api/health)
export function authMiddleware(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const secret = getHouseholdSecret();
  if (!secret) {
    return next(); // Open mode for local development
  }

  // Exempt healthcheck for Docker and container orchestration probes
  if (req.path === '/health' || req.originalUrl === '/api/health') {
    return next();
  }

  const authHeader = req.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : null;

  if (!tokensEqual(token, secret)) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid or missing household authentication token',
    });
  }

  next();
}

// Public Health Check Endpoint for Docker, Kubernetes, and reverse proxy probes
app.get('/api/health', (req, res) => {
  const state = cartSyncDb.getState();
  res.json({
    status: 'ok',
    app: 'CartSync Grocery Sync Server',
    database: 'sqlite3 (cartsync.db)',
    version: state.version || 2,
    schemaVersion: state.version || 2,
    releaseVersion: process.env.APP_VERSION || '1.0.0',
    gitCommit: process.env.GIT_COMMIT || 'development',
    activeWsConnections: wss ? wss.clients.size : 0,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: Date.now(),
  });
});

// Intercept and authenticate all other /api routes
app.use('/api', authMiddleware);

// API v1: External Integration Endpoints
app.get('/api/v1/items', (req, res) => {
  const { listId, status, completed } = req.query;
  const filters = {};

  if (listId) {
    filters.listId = String(listId);
  }
  if (status) {
    filters.status = String(status);
  }
  if (completed !== undefined) {
    filters.completed = completed === 'true' || completed === '1';
  }

  const items = cartSyncDb.getItems(filters);
  res.json({
    items,
    count: items.length,
  });
});

app.get('/api/state', (req, res) => {
  res.json(cartSyncDb.getState());
});

app.get('/api/backup', (req, res) => {
  const state = cartSyncDb.getState();
  res.json({
    app: 'CartSync',
    version: state.version || 2,
    exportedAt: new Date().toISOString(),
    ...state,
  });
});

app.post('/api/backup/restore', (req, res) => {
  const validation = validateBackupPayload(req.body);
  if (!validation.valid) {
    return res.status(400).json({
      error: 'Invalid backup payload',
      message: validation.error,
    });
  }

  try {
    const result = cartSyncDb.restoreBackup(req.body);
    const restoredState = result.state || result;
    broadcast({
      type: 'SYNC_STATE',
      deviceId: 'server',
      timestamp: Date.now(),
      payload: restoredState,
    });
    res.json({ status: 'restore_successful', state: restoredState });
  } catch (err) {
    res.status(500).json({ error: 'Restore failed', message: err.message });
  }
});

app.get('/api/history', (req, res) => {
  const deviceName = req.query.deviceName;
  if (!deviceName) {
    return res.json([]);
  }
  const history = cartSyncDb.getDeviceHistory(String(deviceName).trim());
  res.json(history);
});

app.post('/api/sync', (req, res) => {
  const syncedState = cartSyncDb.syncState(req.body);

  broadcast({
    type: 'SYNC_STATE',
    deviceId: req.body.device ? req.body.device.id : 'server',
    timestamp: Date.now(),
    payload: syncedState,
  });

  res.json(syncedState);
});

app.post('/api/reset', (req, res) => {
  const freshState = cartSyncDb.resetDatabase();

  broadcast({
    type: 'SYNC_STATE',
    deviceId: 'server',
    timestamp: Date.now(),
    payload: freshState,
  });

  res.json({ status: 'reset_successful', state: freshState });
});


// Serve static frontend assets in production if dist/ exists
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// Extract authentication token from incoming WebSocket request
export function extractWsToken(req) {
  if (!req) return null;

  // 1. Query parameters: ?token=xyz or ?auth=xyz (deprecated for clients; prefer Sec-WebSocket-Protocol or Authorization header to avoid leaking secrets in URLs/logs)
  try {
    const parsedUrl = new URL(req.url, 'http://localhost');
    const queryToken =
      parsedUrl.searchParams.get('token') ||
      parsedUrl.searchParams.get('auth') ||
      parsedUrl.searchParams.get('key') ||
      parsedUrl.searchParams.get('bearer');
    if (queryToken) return queryToken.trim();
  } catch (_) {}

  // 2. Authorization header: Bearer <token>
  const authHeader = req.headers && (req.headers['authorization'] || req.headers['Authorization']);
  if (authHeader) {
    const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
    if (match) return match[1].trim();
  }

  // 3. Sec-WebSocket-Protocol: e.g. "cartsync-auth, <token>" or "cartsync-auth.<token>" or "<token>"
  const wsProtocol = req.headers && req.headers['sec-websocket-protocol'];
  if (wsProtocol) {
    const parts = String(wsProtocol)
      .split(',')
      .map((p) => p.trim());
    for (const part of parts) {
      if (part.startsWith('cartsync-auth.')) {
        return part.replace('cartsync-auth.', '').trim();
      }
    }
    const candidates = parts.filter(
      (p) => p !== 'cartsync-auth' && p !== 'bearer' && p !== 'websocket'
    );
    if (candidates.length > 0) {
      return candidates[0];
    }
    if (parts.length === 1 && parts[0] !== 'cartsync-auth') {
      return parts[0];
    }
  }

  return null;
}

// Create HTTP and WebSocket Server
const server = http.createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 1024 * 1024, // 1 MiB cap
  handleProtocols: (protocols) => {
    const secret = getHouseholdSecret();
    if (protocols.has('cartsync-auth')) return 'cartsync-auth';
    if (secret && protocols.has(secret)) return secret;
    return Array.from(protocols)[0] || false;
  },
});

server.on('upgrade', (req, socket, head) => {
  const secret = getHouseholdSecret();
  if (secret) {
    const token = extractWsToken(req);
    if (!tokensEqual(token, secret)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

// Periodic ping/pong heartbeat to detect dead or background-frozen connections
const HEARTBEAT_INTERVAL_MS = 30000;
const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      console.log('[WS] Terminating unresponsive zombie connection');
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_INTERVAL_MS);

// Ensure timer does not prevent process termination in tests or shutdown
if (heartbeatInterval.unref) {
  heartbeatInterval.unref();
}

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

function broadcast(message, senderWs = null) {
  const payloadStr = JSON.stringify(message);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN && client !== senderWs) {
      client.send(payloadStr);
    }
  });
}

// Connected clients device map
const clientDeviceMap = new Map();

wss.on('connection', (ws, req) => {
  console.log(`[WS] Client connected from ${req.socket.remoteAddress}`);
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // Also support custom application-level heartbeat if needed
  ws.on('ping', () => {
    ws.isAlive = true;
  });

  // Send current state from SQLite immediately on connection
  const currentState = cartSyncDb.getState();
  ws.send(
    JSON.stringify({
      type: 'SYNC_STATE',
      deviceId: 'server',
      timestamp: Date.now(),
      payload: currentState,
    })
  );

  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      const { type, deviceId, payload, timestamp, messageId } = message;

      if (!type) return;

      const sendAck = () => {
        if (messageId && ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'ACK',
            messageId,
            ok: true,
            timestamp: Date.now(),
          }));
        }
      };

      switch (type) {
        case 'DEVICE_PING': {
          if (payload && payload.id) {
            clientDeviceMap.set(ws, payload.id);
            cartSyncDb.upsertDevice(payload);

            const devices = cartSyncDb.getState().devices;
            broadcast({
              type: 'DEVICE_LIST',
              deviceId: payload.id,
              timestamp: Date.now(),
              payload: devices,
            });
          }
          break;
        }

        case 'DEVICE_DELETE': {
          if (payload && payload.deviceId) {
            cartSyncDb.deleteDevice(payload.deviceId);
            sendAck();
            const devices = cartSyncDb.getState().devices;
            broadcast({
              type: 'DEVICE_LIST',
              deviceId: deviceId || 'server',
              timestamp: Date.now(),
              payload: devices,
            });
          }
          break;
        }

        case 'ITEM_UPSERT': {
          if (payload && payload.id) {
            const canonicalItem = cartSyncDb.upsertItem(payload);
            sendAck();
            broadcast({
              ...message,
              payload: canonicalItem,
            }, ws);
          }
          break;
        }

        case 'ITEM_DELETE': {
          if (payload && payload.itemId) {
            cartSyncDb.deleteItem(payload.itemId);
            sendAck();
            broadcast(message, ws);
          }
          break;
        }

        case 'LIST_UPSERT': {
          if (payload && payload.id) {
            cartSyncDb.upsertList(payload);
            sendAck();
            broadcast(message, ws);
          }
          break;
        }

        case 'LIST_DELETE': {
          if (payload && payload.listId) {
            cartSyncDb.deleteList(payload.listId);
            sendAck();
            broadcast(message, ws);
          }
          break;
        }

        case 'AUTO_LIST_RULE_UPSERT': {
          if (payload && payload.id) {
            cartSyncDb.upsertAutoListRule(payload);
            sendAck();
            broadcast(message, ws);
          }
          break;
        }

        case 'AUTO_LIST_RULE_DELETE': {
          if (payload && payload.ruleId) {
            cartSyncDb.deleteAutoListRule(payload.ruleId);
            sendAck();
            broadcast(message, ws);
          }
          break;
        }

        case 'HOUSEHOLD_NAME_UPDATE': {
          if (payload && payload.householdName) {
            const updatedName = cartSyncDb.setHouseholdName(payload.householdName);
            sendAck();
            broadcast({
              type: 'HOUSEHOLD_NAME_UPDATE',
              deviceId: deviceId || 'server',
              timestamp: Date.now(),
              payload: { householdName: updatedName },
            });
          }
          break;
        }

        case 'ADMIN_PIN_UPDATE': {
          if (payload) {
            const state = cartSyncDb.getState();
            if (state.adminPinConfigured && !cartSyncDb.verifyAdminPin(payload.currentPinHash)) {
              ws.send(JSON.stringify({
                type: 'ADMIN_PIN_UPDATE_ERROR',
                error: 'Invalid current admin PIN',
              }));
              break;
            }
            cartSyncDb.setAdminPin(payload.pinHash || null);
            sendAck();
            broadcast({
              type: 'ADMIN_PIN_UPDATE',
              deviceId: deviceId || 'server',
              timestamp: Date.now(),
              payload: { adminPinConfigured: Boolean(payload.pinHash) },
            });
          }
          break;
        }

        case 'BATCH_UPDATE': {
          if (payload) {
            if (payload.householdName) {
              cartSyncDb.setHouseholdName(payload.householdName);
            }
            if (Array.isArray(payload.lists)) {
              for (const l of payload.lists) {
                cartSyncDb.upsertList(l);
              }
            }
            if (Array.isArray(payload.items)) {
              for (const i of payload.items) {
                cartSyncDb.upsertItem(i);
              }
            }
            if (Array.isArray(payload.autoListRules)) {
              for (const r of payload.autoListRules) {
                cartSyncDb.upsertAutoListRule(r);
              }
            }
            sendAck();
            broadcast(message, ws);
          }
          break;
        }

        case 'FINISH_SHOPPING_BATCH': {
          if (payload) {
            const updatedState = cartSyncDb.executeFinishShoppingBatch({
              deviceName: payload.deviceName,
              completedItemIds: payload.completedItemIds || [],
              moveRemainingToUnavailable: Boolean(payload.moveRemainingToUnavailable),
              uncheckedItemIds: payload.uncheckedItemIds || [],
              listId: payload.listId || null,
            });
            sendAck();

            if (updatedState && updatedState.state) {
              // Broadcast state update to all clients including sender
              const syncMsg = {
                type: 'SYNC_STATE',
                deviceId: deviceId || 'server',
                timestamp: Date.now(),
                payload: updatedState.state,
              };
              broadcast(syncMsg, ws);
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify(syncMsg));
              }
            }
          }
          break;
        }


        default:
          console.log('[WS] Unknown message type:', type);
      }
    } catch (err) {
      console.error('[WS] Error processing message:', err);
    }
  });

  ws.on('close', () => {
    const devId = clientDeviceMap.get(ws);
    clientDeviceMap.delete(ws);
    console.log(`[WS] Client disconnected (${devId || 'unknown'})`);
  });

  ws.on('error', (err) => {
    console.warn(`[WS] Client error: ${err.message}`);
  });
});

server.listen(PORT, () => {
  console.log(`🛒 CartSync SQLite Grocery Server running on http://localhost:${PORT}`);
  console.log(`🔌 WebSocket Server ready on ws://localhost:${PORT}`);
  if (process.env.NODE_ENV === 'production' && !getHouseholdSecret()) {
    console.warn(
      '⚠️  [SECURITY WARNING] Neither HOUSEHOLD_SECRET nor SYNC_AUTH_TOKEN is set in production mode. API and WebSocket endpoints are running unauthenticated.'
    );
  }
});

let isShuttingDown = false;
function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`[Server] Received ${signal}, shutting down gracefully...`);
  clearInterval(heartbeatInterval);

  wss.clients.forEach((ws) => {
    try {
      ws.close(1001, 'Server shutting down');
    } catch (_) {}
  });

  wss.close(() => {
    server.close(() => {
      cartSyncDb.close();
      console.log('[Server] Shutdown complete');
      process.exit(0);
    });
  });

  // Fallback force-exit if open sockets stall shutdown
  const forceTimer = setTimeout(() => {
    cartSyncDb.close();
    process.exit(1);
  }, 5000);
  if (forceTimer.unref) forceTimer.unref();
}

if (process.env.NODE_ENV !== 'test') {
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
}
