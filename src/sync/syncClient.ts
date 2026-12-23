import {
  DeviceProfile,
  GroceryItem,
  GroceryList,
  HouseholdState,
  SyncMessage,
  SyncStatus,
  AutoListRule,
} from '../types';
import {
  getOutbox,
  addToOutbox,
  removeFromOutbox,
  OutboxItem,
} from '../storage/idb';

type SyncListener = (event: {
  type: string;
  state?: HouseholdState;
  item?: GroceryItem;
  list?: GroceryList;
  autoListRule?: AutoListRule;
  deletedItemId?: string;
  deletedListId?: string;
  deletedRuleId?: string;
  devices?: DeviceProfile[];
  householdName?: string;
  adminPinConfigured?: boolean;
}) => void;

type StatusListener = (status: SyncStatus) => void;

class SyncClient {
  private ws: WebSocket | null = null;
  private status: SyncStatus = 'disconnected';
  private syncListeners: Set<SyncListener> = new Set();
  private statusListeners: Set<StatusListener> = new Set();
  private reconnectTimer: any = null;
  private livenessTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private currentDevice: DeviceProfile | null = null;
  private isExplicitlyOffline = false;
  private authToken: string = typeof window !== 'undefined' ? localStorage.getItem('cartsync_auth_token') || '' : '';
  private pendingQueue: SyncMessage[] = [];
  private inFlightOutboxIds: Set<string> = new Set();
  private onReconnectCallbacks: Set<() => void> = new Set();

  public getAuthToken(): string {
    return this.authToken;
  }

  public setAuthToken(token: string): void {
    const cleanToken = (token || '').trim();
    if (this.authToken !== cleanToken) {
      this.authToken = cleanToken;
      if (typeof window !== 'undefined') {
        if (cleanToken) {
          localStorage.setItem('cartsync_auth_token', cleanToken);
        } else {
          localStorage.removeItem('cartsync_auth_token');
        }
      }
      // Reconnect WebSocket with new token credentials
      if (this.ws) {
        this.clearLivenessTimer();
        this.ws.close();
        this.ws = null;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine && !this.isExplicitlyOffline) {
        this.connect();
      }
    }
  }

  public onReconnect(cb: () => void): () => void {
    this.onReconnectCallbacks.add(cb);
    return () => this.onReconnectCallbacks.delete(cb);
  }

  public init(device: DeviceProfile): void {
    this.currentDevice = device;
    this.connect();

    // Listen to browser online/offline and visibilitychange events
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.isExplicitlyOffline = false;
        this.connect();
      });
      window.addEventListener('offline', () => {
        this.setStatus('offline');
        this.clearLivenessTimer();
        if (this.ws) {
          this.ws.close();
          this.ws = null;
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.handleVisibilityResume();
        }
      });
    }
  }

  private clearLivenessTimer(): void {
    if (this.livenessTimer !== null) {
      clearTimeout(this.livenessTimer);
      this.livenessTimer = null;
    }
  }

  private handleVisibilityResume(): void {
    // If connection was dropped or stalled while tab was backgrounded/sleeping
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.clearLivenessTimer();
      this.reconnectAttempts = 0;
      this.connect();
      return;
    }

    // If the socket still reports OPEN, verify it is not half-open/suspended
    if (this.ws.readyState === WebSocket.OPEN) {
      const socket = this.ws;
      this.clearLivenessTimer();
      try {
        socket.send(
          JSON.stringify({
            type: 'DEVICE_PING',
            deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
            timestamp: Date.now(),
            payload: this.currentDevice,
          })
        );
      } catch {
        this.ws = null;
        try {
          socket.close();
        } catch {
          // ignore close error on broken socket
        }
        this.setStatus('disconnected');
        this.reconnectAttempts = 0;
        this.connect();
        return;
      }

      this.livenessTimer = setTimeout(() => {
        this.livenessTimer = null;
        if (this.ws === socket) {
          this.ws = null;
          try {
            socket.close();
          } catch {
            // ignore close error on half-open socket
          }
          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            this.setStatus('offline');
          } else {
            this.setStatus('disconnected');
            this.reconnectAttempts = 0;
            this.connect();
          }
        }
      }, 4000);
    }
  }

  public updateDevice(device: DeviceProfile): void {
    this.currentDevice = device;
    if (this.status === 'connected') {
      this.send({
        type: 'DEVICE_PING',
        deviceId: device.id,
        timestamp: Date.now(),
        payload: device,
      });
    }
  }

  public getStatus(): SyncStatus {
    return this.status;
  }

  public onSync(listener: SyncListener): () => void {
    this.syncListeners.add(listener);
    return () => this.syncListeners.delete(listener);
  }

  public onStatusChange(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(newStatus: SyncStatus): void {
    if (this.status !== newStatus) {
      this.status = newStatus;
      this.statusListeners.forEach((l) => l(newStatus));
    }
  }

  public connect(): void {
    if (typeof window === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return;
    }

    if (!navigator.onLine) {
      this.setStatus('offline');
      return;
    }

    this.setStatus('connecting');

    try {
      // Determine ws url (support wss:// dynamically when behind SSL reverse proxies)
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.hostname || 'localhost';
      let wsUrl = window.location.port === '5173'
        ? `ws://${host}:3001`
        : `${protocol}//${window.location.host}/ws`;

      // Pass subprotocol-safe tokens via Sec-WebSocket-Protocol to avoid leaking them in URLs/logs.
      // Fall back to query parameter only if the token contains characters illegal in subprotocols.
      const isSubprotocolSafe = /^[a-zA-Z0-9_\-\.]+$/.test(this.authToken);
      if (this.authToken && !isSubprotocolSafe) {
        const sep = wsUrl.includes('?') ? '&' : '?';
        wsUrl = `${wsUrl}${sep}token=${encodeURIComponent(this.authToken)}`;
      }

      const socket = this.authToken && isSubprotocolSafe
        ? new WebSocket(wsUrl, ['cartsync-auth', this.authToken])
        : new WebSocket(wsUrl);

      this.ws = socket;

      socket.onopen = () => {
        this.reconnectAttempts = 0;
        this.setStatus('connected');

        if (this.currentDevice) {
          this.send({
            type: 'DEVICE_PING',
            deviceId: this.currentDevice.id,
            timestamp: Date.now(),
            payload: this.currentDevice,
          });
        }

        // Flush in-memory queued messages
        if (this.pendingQueue.length > 0) {
          const queue = [...this.pendingQueue];
          this.pendingQueue = [];
          for (const msg of queue) {
            this.send(msg);
          }
        }

        // Flush persistent offline outbox actions
        this.flushOutbox();

        // Notify reconnect listeners
        this.onReconnectCallbacks.forEach((cb) => {
          try {
            cb();
          } catch (e) {
            console.warn('[SyncClient] Reconnect callback error:', e);
          }
        });
      };

      socket.onmessage = (event) => {
        this.clearLivenessTimer();
        try {
          const msg: SyncMessage = JSON.parse(event.data);
          this.handleServerMessage(msg);
        } catch (err) {
          console.error('[SyncClient] Parse error:', err);
        }
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        this.clearLivenessTimer();
        this.ws = null;
        this.inFlightOutboxIds.clear();
        if (!navigator.onLine) {
          this.setStatus('offline');
        } else {
          this.setStatus('disconnected');
          this.scheduleReconnect();
        }
      };

      socket.onerror = () => {
        // Will trigger onclose
      };
    } catch (err) {
      this.setStatus('disconnected');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 10000);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (navigator.onLine && !this.isExplicitlyOffline) {
        this.connect();
      }
    }, delay);
  }

  private handleServerMessage(msg: SyncMessage): void {
    switch (msg.type) {
      case 'SYNC_STATE':
        this.syncListeners.forEach((l) =>
          l({
            type: 'SYNC_STATE',
            state: msg.payload as HouseholdState,
          })
        );
        break;

      case 'ITEM_UPSERT':
        this.syncListeners.forEach((l) =>
          l({
            type: 'ITEM_UPSERT',
            item: msg.payload as GroceryItem,
          })
        );
        break;

      case 'ITEM_DELETE':
        this.syncListeners.forEach((l) =>
          l({
            type: 'ITEM_DELETE',
            deletedItemId: msg.payload?.itemId,
          })
        );
        break;

      case 'LIST_UPSERT':
        this.syncListeners.forEach((l) =>
          l({
            type: 'LIST_UPSERT',
            list: msg.payload as GroceryList,
          })
        );
        break;

      case 'LIST_DELETE':
        this.syncListeners.forEach((l) =>
          l({
            type: 'LIST_DELETE',
            deletedListId: msg.payload?.listId,
          })
        );
        break;

      case 'AUTO_LIST_RULE_UPSERT':
        this.syncListeners.forEach((l) =>
          l({
            type: 'AUTO_LIST_RULE_UPSERT',
            autoListRule: msg.payload as AutoListRule,
          })
        );
        break;

      case 'AUTO_LIST_RULE_DELETE':
        this.syncListeners.forEach((l) =>
          l({
            type: 'AUTO_LIST_RULE_DELETE',
            deletedRuleId: msg.payload?.ruleId,
          })
        );
        break;

      case 'DEVICE_LIST':
        this.syncListeners.forEach((l) =>
          l({
            type: 'DEVICE_LIST',
            devices: msg.payload as DeviceProfile[],
          })
        );
        break;

      case 'HOUSEHOLD_NAME_UPDATE':
        this.syncListeners.forEach((l) =>
          l({
            type: 'HOUSEHOLD_NAME_UPDATE',
            householdName: msg.payload?.householdName,
          })
        );
        break;

      case 'ADMIN_PIN_UPDATE':
        this.syncListeners.forEach((l) =>
          l({
            type: 'ADMIN_PIN_UPDATE',
            adminPinConfigured: msg.payload?.adminPinConfigured,
          })
        );
        break;

      case 'BATCH_UPDATE':
        if (msg.payload) {
          this.syncListeners.forEach((l) =>
            l({
              type: 'SYNC_STATE',
              state: msg.payload as HouseholdState,
            })
          );
        }
        break;

      case 'ACK':
        if (msg.messageId) {
          removeFromOutbox(msg.messageId);
          this.inFlightOutboxIds.delete(msg.messageId);
        }
        break;
    }
  }

  public broadcastHouseholdName(name: string): void {
    this.send({
      type: 'HOUSEHOLD_NAME_UPDATE',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: { householdName: name },
    });
  }

  public broadcastAdminPin(pinHash: string | null): void {
    this.send({
      type: 'ADMIN_PIN_UPDATE',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: { pinHash },
    });
  }

  public broadcastDeviceDelete(deviceId: string): void {
    this.send({
      type: 'DEVICE_DELETE',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: { deviceId },
    });
  }

  public send(msg: SyncMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      // Buffer outgoing mutation messages to send as soon as connection is re-established
      if (msg.type !== 'DEVICE_PING' && msg.type !== 'ACK') {
        // Prevent unbounded queue growth (cap at 100 most recent mutations)
        if (this.pendingQueue.length > 100) {
          this.pendingQueue.shift();
        }
        this.pendingQueue.push(msg);

        // Also persist to outbox storage so mutations survive page reloads or tab closures
        if (
          msg.type === 'ITEM_UPSERT' ||
          msg.type === 'ITEM_DELETE' ||
          msg.type === 'LIST_UPSERT' ||
          msg.type === 'LIST_DELETE' ||
          msg.type === 'FINISH_SHOPPING_BATCH' ||
          msg.type === 'AUTO_LIST_RULE_UPSERT' ||
          msg.type === 'AUTO_LIST_RULE_DELETE' ||
          msg.type === 'HOUSEHOLD_NAME_UPDATE' ||
          msg.type === 'ADMIN_PIN_UPDATE' ||
          msg.type === 'DEVICE_DELETE'
        ) {
          addToOutbox({
            type: msg.type,
            payload: msg.payload,
          });
        }
      }
    }
  }

  public broadcastItemUpsert(item: GroceryItem): void {
    this.send({
      type: 'ITEM_UPSERT',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: item,
    });
  }

  public broadcastItemDelete(itemId: string): void {
    this.send({
      type: 'ITEM_DELETE',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: { itemId },
    });
  }

  public broadcastListUpsert(list: GroceryList): void {
    this.send({
      type: 'LIST_UPSERT',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: list,
    });
  }

  public broadcastListDelete(listId: string): void {
    this.send({
      type: 'LIST_DELETE',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: { listId },
    });
  }

  public broadcastAutoListRuleUpsert(rule: AutoListRule): void {
    this.send({
      type: 'AUTO_LIST_RULE_UPSERT',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: rule,
    });
  }

  public broadcastAutoListRuleDelete(ruleId: string): void {
    this.send({
      type: 'AUTO_LIST_RULE_DELETE',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload: { ruleId },
    });
  }

  public broadcastFinishShoppingBatch(payload: {
    deviceName: string;
    completedItemIds: string[];
    moveRemainingToUnavailable: boolean;
    uncheckedItemIds: string[];
    listId?: string;
  }): void {
    this.send({
      type: 'FINISH_SHOPPING_BATCH',
      deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
      timestamp: Date.now(),
      payload,
    });
  }


  public flushOutbox(): void {
    const queue = getOutbox();
    if (queue.length === 0) return;

    for (const item of queue) {
      if (this.inFlightOutboxIds.has(item.id)) continue;
      this.inFlightOutboxIds.add(item.id);
      this.send({
        type: item.type,
        deviceId: this.currentDevice ? this.currentDevice.id : 'unknown',
        timestamp: item.createdAt || Date.now(),
        messageId: item.id,
        payload: item.payload,
      });
    }
  }

  public recordToOutbox(type: OutboxItem['type'], payload: any): void {
    addToOutbox({ type, payload });
  }

  // Pull fresh state directly from the server database
  public async fetchServerState(): Promise<HouseholdState> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('Device is offline. An active internet connection is required to pull from the server database.');
    }

    const headers: Record<string, string> = {};
    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }

    const res = await fetch('/api/state', {
      method: 'GET',
      headers,
    });

    if (!res.ok) {
      throw new Error(`Failed to fetch server database: ${res.status} ${res.statusText}`);
    }

    return await res.json();
  }

  // Authenticated HTTP Fetch Client helper
  public async fetchWithAuth(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers || {});
    if (this.authToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${this.authToken}`);
    }
    return fetch(url, { ...init, headers });
  }

  // HTTP Fallback Sync
  public async httpSync(
    lists: GroceryList[],
    items: GroceryItem[],
    autoListRules?: AutoListRule[]
  ): Promise<HouseholdState | null> {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.authToken) {
        headers['Authorization'] = `Bearer ${this.authToken}`;
      }

      const response = await fetch('/api/sync', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          lists,
          items,
          autoListRules,
          device: this.currentDevice,
        }),
      });
      if (response.ok) {
        return await response.json();
      }
    } catch (err) {
      console.warn('[SyncClient] HTTP sync failed:', err);
    }
    return null;
  }
}

export const syncClient = new SyncClient();
