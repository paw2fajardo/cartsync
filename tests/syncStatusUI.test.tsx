import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DeviceProfile, SyncStatus } from '../src/types';
import * as idb from '../src/storage/idb';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockUseGrocery = vi.fn();
const mockUseDevice = vi.fn();
const mockUseAuth = vi.fn();
const mockUseTheme = vi.fn();

vi.mock('../src/context/GroceryContext', () => ({
  useGrocery: () => mockUseGrocery(),
}));

vi.mock('../src/context/DeviceContext', () => ({
  useDevice: () => mockUseDevice(),
}));

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../src/context/ThemeContext', () => ({
  useTheme: () => mockUseTheme(),
}));

import { Header } from '../src/components/Header';
import {
  SyncStatusModal,
  ACTIVE_DEVICE_THRESHOLD_MS,
  getDevicePresenceStatus,
  getNetworkStatusDisplay,
} from '../src/components/SyncStatusModal';

function makeDevice(overrides: Partial<DeviceProfile> & { lastSeenAt?: number } = {}): DeviceProfile & { lastSeenAt?: number } {
  return {
    id: 'dev_current',
    name: 'Kitchen iPad',
    color: '#10b981',
    icon: 'tablet',
    isCustomName: true,
    lastActive: Date.now(),
    ...overrides,
  };
}

describe('Issue #9: Sync Status UI accuracy (Header & SyncStatusModal)', () => {
  let container: HTMLDivElement;
  let root: Root;

  const renderComponent = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    idb.clearOutbox();

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    const currentDevice = makeDevice();
    mockUseDevice.mockReturnValue({
      device: currentDevice,
      openRenameModal: vi.fn(),
      activeHouseholdDevices: [currentDevice],
    });
    mockUseAuth.mockReturnValue({
      hasPinSet: false,
      householdName: 'Test Home',
      lock: vi.fn(),
      householdKey: '',
      setHouseholdKey: vi.fn(),
    });
    mockUseTheme.mockReturnValue({
      themeMode: 'light',
      resolvedTheme: 'light',
      toggleTheme: vi.fn(),
    });
    mockUseGrocery.mockReturnValue({
      syncStatus: 'connected' as SyncStatus,
      lastSyncedAt: Date.now(),
      isSyncModalOpen: true,
      openSyncModal: vi.fn(),
      closeSyncModal: vi.fn(),
      triggerManualSync: vi.fn().mockResolvedValue(undefined),
      pullServerDatabase: vi.fn().mockResolvedValue(undefined),
      checkDatabaseDiff: vi.fn().mockResolvedValue(null),
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    idb.clearOutbox();
  });

  describe('Header sync badge: Pending outbox vs Live', () => {
    it('shows "Live" when connected and outbox is empty', async () => {
      await renderComponent(<Header onToggleSidebar={vi.fn()} />);

      const badge = container.querySelector('button[aria-label="Sync Status"]');
      expect(badge).not.toBeNull();
      expect(badge?.textContent).toContain('Live');
      expect(badge?.textContent).not.toContain('Pending');
      expect(badge?.innerHTML).toContain('bg-emerald-500');
    });

    it('shows amber "Pending (N)" instead of "Live" when connected with pending outbox mutations', async () => {
      idb.addToOutbox({ type: 'ITEM_UPSERT', payload: { id: 'item_1' } });
      idb.addToOutbox({ type: 'ITEM_DELETE', payload: { itemId: 'item_2' } });

      await renderComponent(<Header onToggleSidebar={vi.fn()} />);

      const badge = container.querySelector('button[aria-label="Sync Status"]');
      expect(badge).not.toBeNull();
      expect(badge?.textContent).toContain('Pending (2)');
      expect(badge?.textContent).not.toContain('Live');
      expect(badge?.innerHTML).toContain('bg-amber-500');
      expect(badge?.innerHTML).toContain('text-amber-700');
    });

    it('returns to "Live" once pending outbox is cleared', async () => {
      idb.addToOutbox({ type: 'ITEM_UPSERT', payload: { id: 'item_1' } });
      await renderComponent(<Header onToggleSidebar={vi.fn()} />);
      expect(container.querySelector('button[aria-label="Sync Status"]')?.textContent).toContain('Pending (1)');

      idb.clearOutbox();
      await renderComponent(<Header onToggleSidebar={vi.fn()} />);
      const badge = container.querySelector('button[aria-label="Sync Status"]');
      expect(badge?.textContent).toContain('Live');
      expect(badge?.textContent).not.toContain('Pending');
    });

    it('guards gracefully when getOutbox throws or returns a non-array', async () => {
      vi.spyOn(idb, 'getOutbox').mockImplementationOnce(() => {
        throw new Error('storage unavailable');
      });

      await renderComponent(<Header onToggleSidebar={vi.fn()} />);
      expect(container.querySelector('button[aria-label="Sync Status"]')?.textContent).toContain('Live');

      vi.spyOn(idb, 'getOutbox').mockReturnValueOnce(undefined as any);
      await renderComponent(<Header onToggleSidebar={vi.fn()} />);
      expect(container.querySelector('button[aria-label="Sync Status"]')?.textContent).toContain('Live');
    });

    it('shows "Syncing" when connecting and "Offline" when offline/disconnected', async () => {
      mockUseGrocery.mockReturnValue({
        ...mockUseGrocery(),
        syncStatus: 'connecting',
      });
      await renderComponent(<Header onToggleSidebar={vi.fn()} />);
      expect(container.querySelector('button[aria-label="Sync Status"]')?.textContent).toContain('Syncing');

      mockUseGrocery.mockReturnValue({
        ...mockUseGrocery(),
        syncStatus: 'offline',
      });
      await renderComponent(<Header onToggleSidebar={vi.fn()} />);
      const offlineBadge = container.querySelector('button[aria-label="Sync Status"]');
      expect(offlineBadge?.textContent).toContain('Offline');
      expect(offlineBadge?.textContent).not.toContain('Live');
    });
  });

  describe('SyncStatusModal: Last Synced timestamp', () => {
    it('displays "Never" instead of "Just now" when lastSyncedAt is null', async () => {
      mockUseGrocery.mockReturnValue({
        ...mockUseGrocery(),
        lastSyncedAt: null,
      });

      await renderComponent(<SyncStatusModal />);

      expect(container.textContent).toContain('Last Synced:');
      expect(container.textContent).toContain('Never');
      expect(container.textContent).not.toContain('Just now');
    });

    it('displays the formatted time when lastSyncedAt is set', async () => {
      const ts = new Date(2026, 5, 15, 14, 30, 0).getTime();
      const expectedTime = new Date(ts).toLocaleTimeString();

      mockUseGrocery.mockReturnValue({
        ...mockUseGrocery(),
        lastSyncedAt: ts,
      });

      await renderComponent(<SyncStatusModal />);

      expect(container.textContent).toContain(expectedTime);
      expect(container.textContent).not.toContain('Never');
      expect(container.textContent).not.toContain('Just now');
    });
  });

  describe('SyncStatusModal: Device roster recency', () => {
    it('does not mark stale devices as "Active" and renders relative last-seen labels', async () => {
      const now = Date.now();
      const currentDev = makeDevice({
        id: 'dev_current',
        name: 'Current Phone',
        lastActive: now - 10_000,
      });
      const staleMinutesDev = makeDevice({
        id: 'dev_stale_m',
        name: 'Garage Tablet',
        lastActive: now - 15 * 60_000,
      });
      const staleHoursDev = makeDevice({
        id: 'dev_stale_h',
        name: 'Office Laptop',
        lastActive: now - 3 * 60 * 60_000,
      });
      const idleDev = makeDevice({
        id: 'dev_idle',
        name: 'Old Browser',
        lastActive: 0,
      });

      mockUseDevice.mockReturnValue({
        device: currentDev,
        openRenameModal: vi.fn(),
        activeHouseholdDevices: [currentDev, staleMinutesDev, staleHoursDev, idleDev],
      });

      await renderComponent(<SyncStatusModal />);

      const findDeviceRow = (name: string) => {
        const rows = Array.from(container.querySelectorAll('div')).filter(
          (el) => el.className.includes('justify-between') && el.textContent?.includes(name)
        );
        return rows[rows.length - 1];
      };

      const currentRow = findDeviceRow('Current Phone');
      const staleMinRow = findDeviceRow('Garage Tablet');
      const staleHrRow = findDeviceRow('Office Laptop');
      const idleRow = findDeviceRow('Old Browser');

      expect(currentRow?.textContent).toContain('Active');
      expect(staleMinRow?.textContent).not.toContain('Active');
      expect(staleMinRow?.textContent).toContain('Last seen 15m ago');
      expect(staleHrRow?.textContent).not.toContain('Active');
      expect(staleHrRow?.textContent).toContain('Last seen 3h ago');
      expect(idleRow?.textContent).not.toContain('Active');
      expect(idleRow?.textContent).toContain('Idle');
    });

    it('derives presence accurately across recency boundaries and sync states', () => {
      const now = 1_700_000_000_000;

      // Within 2-minute active threshold
      expect(
        getDevicePresenceStatus(
          { id: 'dev_other', lastActive: now - ACTIVE_DEVICE_THRESHOLD_MS },
          { currentDeviceId: 'dev_me', syncStatus: 'connected', now }
        )
      ).toEqual({ isActive: true, label: 'Active' });

      // Just beyond 2-minute active threshold -> stale
      expect(
        getDevicePresenceStatus(
          { id: 'dev_other', lastActive: now - ACTIVE_DEVICE_THRESHOLD_MS - 1 },
          { currentDeviceId: 'dev_me', syncStatus: 'connected', now }
        )
      ).toEqual({ isActive: false, label: 'Last seen 2m ago' });

      // Prefers lastSeenAt when provided
      expect(
        getDevicePresenceStatus(
          { id: 'dev_other', lastActive: now, lastSeenAt: now - 48 * 60 * 60_000 },
          { currentDeviceId: 'dev_me', syncStatus: 'connected', now }
        )
      ).toEqual({ isActive: false, label: 'Last seen 2d ago' });

      // Current connected device is Active even if lastActive is older
      expect(
        getDevicePresenceStatus(
          { id: 'dev_me', lastActive: now - 10 * 60_000 },
          { currentDeviceId: 'dev_me', syncStatus: 'connected', now }
        )
      ).toEqual({ isActive: true, label: 'Active' });

      // Current device when offline with stale lastActive is NOT Active
      expect(
        getDevicePresenceStatus(
          { id: 'dev_me', lastActive: now - 10 * 60_000 },
          { currentDeviceId: 'dev_me', syncStatus: 'offline', now }
        )
      ).toEqual({ isActive: false, label: 'Last seen 10m ago' });

      // Missing/zero timestamp -> Idle
      expect(
        getDevicePresenceStatus(
          { id: 'dev_unknown', lastActive: 0 },
          { currentDeviceId: 'dev_me', syncStatus: 'connected', now }
        )
      ).toEqual({ isActive: false, label: 'Idle' });
    });
  });

  describe('SyncStatusModal: Network Status indicator', () => {
    it('renders non-emerald, non-pulsing status when offline or disconnected', async () => {
      mockUseGrocery.mockReturnValue({
        ...mockUseGrocery(),
        syncStatus: 'offline',
      });

      await renderComponent(<SyncStatusModal />);

      const statusRows = Array.from(container.querySelectorAll('div')).filter(
        (el) => el.textContent?.includes('Network Status') && el.className.includes('justify-between')
      );
      const networkRow = statusRows[statusRows.length - 1];
      expect(networkRow).toBeDefined();
      expect(networkRow?.textContent).toContain('Offline');
      expect(networkRow?.innerHTML).not.toContain('bg-emerald-500');
      expect(networkRow?.innerHTML).not.toContain('text-emerald-600');
      expect(networkRow?.innerHTML).not.toContain('animate-pulse');
    });

    it('maps every SyncStatus to appropriate label, text color, and dot classes', () => {
      const connected = getNetworkStatusDisplay('connected');
      expect(connected.label).toBe('WebSocket Active');
      expect(connected.textClass).toContain('emerald');
      expect(connected.dotClass).toContain('bg-emerald-500');
      expect(connected.dotClass).toContain('animate-pulse');

      const connecting = getNetworkStatusDisplay('connecting');
      expect(connecting.label).toBe('Reconnecting...');
      expect(connecting.textClass).toContain('amber');
      expect(connecting.dotClass).toContain('bg-amber-500');

      const offline = getNetworkStatusDisplay('offline');
      expect(offline.label).toBe('Offline');
      expect(offline.textClass).not.toContain('emerald');
      expect(offline.dotClass).not.toContain('bg-emerald-500');
      expect(offline.dotClass).not.toContain('animate-pulse');

      const disconnected = getNetworkStatusDisplay('disconnected');
      expect(disconnected.label).toBe('Disconnected');
      expect(disconnected.textClass).not.toContain('emerald');
      expect(disconnected.dotClass).not.toContain('bg-emerald-500');
      expect(disconnected.dotClass).not.toContain('animate-pulse');
    });
  });
});
