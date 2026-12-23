import React from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { syncClient } from '../src/sync/syncClient';
import { GroceryProvider } from '../src/context/GroceryContext';
import type { DeviceProfile } from '../src/types';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  static instances: MockWebSocket[] = [];

  public url: string;
  public readyState = MockWebSocket.CONNECTING;
  public sent: string[] = [];
  public onopen: (() => void) | null = null;
  public onmessage: ((event: { data: string }) => void) | null = null;
  public onclose: (() => void) | null = null;
  public onerror: (() => void) | null = null;
  public shouldThrowOnSend = false;
  public closeCalls = 0;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    if (this.shouldThrowOnSend) {
      throw new Error('Socket is half-open');
    }
    this.sent.push(data);
  }

  close() {
    this.closeCalls++;
    this.readyState = MockWebSocket.CLOSED;
    if (this.onclose) {
      this.onclose();
    }
  }

  simulateOpen() {
    this.readyState = MockWebSocket.OPEN;
    if (this.onopen) this.onopen();
  }

  simulateMessage(payload: unknown) {
    if (this.onmessage) {
      this.onmessage({ data: JSON.stringify(payload) });
    }
  }
}

const mockDevice: DeviceProfile = {
  id: 'dev_1',
  name: 'Phone',
  color: '#10b981',
  icon: 'smartphone',
  lastActive: Date.now(),
};

vi.mock('../src/context/DeviceContext', () => ({
  useDevice: () => mockDeviceState.current,
}));

const mockDeviceState = {
  current: {
    device: mockDevice,
    activeDevices: [mockDevice],
    updateDeviceName: vi.fn(),
    updateDeviceColor: vi.fn(),
    updateDeviceIcon: vi.fn(),
  },
};

describe('Issue #8: half-open WebSocket detection & sync listener churn', () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalVisibilityState = Object.getOwnPropertyDescriptor(document, 'visibilityState');

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    (globalThis as any).WebSocket = MockWebSocket;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    // Reset syncClient internal state cleanly for each test
    (syncClient as any).ws = null;
    (syncClient as any).status = 'disconnected';
    (syncClient as any).reconnectAttempts = 0;
    (syncClient as any).clearLivenessTimer();
    (syncClient as any).currentDevice = mockDevice;
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as any).WebSocket = originalWebSocket;
    if (originalVisibilityState) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityState);
    }
    (syncClient as any).clearLivenessTimer();
  });

  it('reconnects when an OPEN socket is unresponsive after visibilitychange', () => {
    syncClient.connect();
    const firstSocket = MockWebSocket.instances[0];
    expect(firstSocket).toBeDefined();
    firstSocket.simulateOpen();
    firstSocket.sent = [];

    (syncClient as any).handleVisibilityResume();

    expect(firstSocket.sent.length).toBe(1);
    expect(JSON.parse(firstSocket.sent[0]).type).toBe('DEVICE_PING');

    // Advance past the 4s liveness timeout with no incoming message
    vi.advanceTimersByTime(4000);

    expect(firstSocket.closeCalls).toBeGreaterThanOrEqual(1);
    expect(MockWebSocket.instances.length).toBe(2);
  });

  it('cancels the half-open timeout cleanly when any message arrives', () => {
    syncClient.connect();
    const firstSocket = MockWebSocket.instances[0];
    firstSocket.simulateOpen();
    firstSocket.sent = [];

    (syncClient as any).handleVisibilityResume();
    expect(firstSocket.sent.length).toBe(1);

    // Server responds before the 4s timeout
    vi.advanceTimersByTime(1000);
    firstSocket.simulateMessage({ type: 'DEVICE_LIST', payload: [mockDevice] });

    // Advance well past 4s; socket must remain open and not reconnect
    vi.advanceTimersByTime(5000);

    expect(firstSocket.closeCalls).toBe(0);
    expect(MockWebSocket.instances.length).toBe(1);
  });

  it('immediately closes and reconnects if ws.send throws on visibilitychange', () => {
    syncClient.connect();
    const firstSocket = MockWebSocket.instances[0];
    firstSocket.simulateOpen();
    firstSocket.shouldThrowOnSend = true;

    (syncClient as any).handleVisibilityResume();

    expect(firstSocket.closeCalls).toBeGreaterThanOrEqual(1);
    expect(MockWebSocket.instances.length).toBe(2);
  });

  it('does not re-subscribe syncClient listeners when device object reference changes', async () => {
    const onStatusSpy = vi.spyOn(syncClient, 'onStatusChange');
    const onSyncSpy = vi.spyOn(syncClient, 'onSync');
    const onReconnectSpy = vi.spyOn(syncClient, 'onReconnect');

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    mockDeviceState.current = {
      ...mockDeviceState.current,
      device: { ...mockDevice, lastActive: 1 },
    };

    await React.act(async () => {
      root.render(
        <GroceryProvider>
          <div>child</div>
        </GroceryProvider>
      );
    });

    expect(onStatusSpy).toHaveBeenCalledTimes(1);
    expect(onSyncSpy).toHaveBeenCalledTimes(1);
    expect(onReconnectSpy).toHaveBeenCalledTimes(1);

    // Update device object reference (e.g. heartbeat timestamp change)
    await React.act(async () => {
      mockDeviceState.current = {
        ...mockDeviceState.current,
        device: { ...mockDevice, lastActive: 2 },
      };
      root.render(
        <GroceryProvider>
          <div>child</div>
        </GroceryProvider>
      );
    });

    expect(onStatusSpy).toHaveBeenCalledTimes(1);
    expect(onSyncSpy).toHaveBeenCalledTimes(1);
    expect(onReconnectSpy).toHaveBeenCalledTimes(1);

    await React.act(async () => {
      root.unmount();
    });
    container.remove();

    onStatusSpy.mockRestore();
    onSyncSpy.mockRestore();
    onReconnectSpy.mockRestore();
  });
});
