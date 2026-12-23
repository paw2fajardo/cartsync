import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { GroceryItem, GroceryList } from '../src/types';

const mockConnect = vi.fn();
const mockHttpSync = vi.fn();
const mockFetchServerState = vi.fn();
const mockFlushOutbox = vi.fn();
const mockSend = vi.fn();
const mockOnStatusChange = vi.fn(() => () => {});
const mockOnSync = vi.fn(() => () => {});
const mockOnReconnect = vi.fn(() => () => {});

vi.mock('../src/sync/syncClient', () => ({
  syncClient: {
    connect: (...args: unknown[]) => mockConnect(...args),
    httpSync: (...args: unknown[]) => mockHttpSync(...args),
    fetchServerState: (...args: unknown[]) => mockFetchServerState(...args),
    flushOutbox: (...args: unknown[]) => mockFlushOutbox(...args),
    send: (...args: unknown[]) => mockSend(...args),
    onStatusChange: (...args: unknown[]) => mockOnStatusChange(...args),
    onSync: (...args: unknown[]) => mockOnSync(...args),
    onReconnect: (...args: unknown[]) => mockOnReconnect(...args),
  },
}));

const mockGetOutbox = vi.fn(() => []);
const mockBulkSaveData = vi.fn(async () => {});
const mockPurgeAndReplaceLocalData = vi.fn(async () => {});
const mockCachedItems = vi.fn<() => GroceryItem[]>(() => []);
const mockCachedLists = vi.fn<() => GroceryList[]>(() => []);

vi.mock('../src/storage/idb', () => ({
  getAllLists: vi.fn(async () => mockCachedLists()),
  getAllItems: vi.fn(async () => mockCachedItems()),
  getAllAutoListRules: vi.fn(async () => []),
  getCachedLists: () => mockCachedLists(),
  getCachedItems: () => mockCachedItems(),
  getCachedRules: () => [],
  getCachedHistory: () => [],
  getDeviceHistoryFromStorage: vi.fn(async () => []),
  saveItem: vi.fn(async () => {}),
  saveList: vi.fn(async () => {}),
  saveAutoListRule: vi.fn(async () => {}),
  saveDeviceHistoryItem: vi.fn(async () => {}),
  saveDeviceHistoryBatch: vi.fn(async () => {}),
  deleteDeviceHistoryItem: vi.fn(async () => {}),
  deleteAutoListRuleFromStorage: vi.fn(async () => {}),
  deleteItemFromStorage: vi.fn(async () => {}),
  deleteListFromStorage: vi.fn(async () => {}),
  bulkSaveData: (...args: unknown[]) => mockBulkSaveData(...args),
  purgeAndReplaceLocalData: (...args: unknown[]) => mockPurgeAndReplaceLocalData(...args),
  getOutbox: () => mockGetOutbox(),
  getDeletedTombstones: () => [],
  addDeletedTombstone: vi.fn(),
  removeDeletedTombstone: vi.fn(),
  pruneDeletedTombstones: vi.fn(),
  LS_INITIALIZED_KEY: 'cartsync_initialized_v1',
}));

vi.mock('../src/context/DeviceContext', () => ({
  useDevice: () => ({
    device: { id: 'dev_test', name: 'Test Phone', type: 'mobile' },
  }),
}));

import { GroceryProvider, useGrocery } from '../src/context/GroceryContext';

function makeItem(id: string, name: string, listId = 'list_supermarket'): GroceryItem {
  return {
    id,
    listId,
    name,
    quantity: 1,
    unit: 'pcs',
    category: 'Pantry',
    status: 'active',
    isCompleted: false,
    addedBy: { deviceId: 'dev_test', deviceName: 'Test Phone' },
    createdAt: 1000,
    updatedAt: 1000,
  };
}

const sampleList: GroceryList = {
  id: 'list_supermarket',
  name: 'Supermarket',
  icon: '🛒',
  color: '#10b981',
  createdAt: 1000,
};

describe('triggerManualSync() — Issue #6 no stale item resurrection', () => {
  let container: HTMLDivElement;
  let root: Root;
  let ctx: ReturnType<typeof useGrocery>;

  const Harness: React.FC = () => {
    ctx = useGrocery();
    return null;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('cartsync_initialized_v1', 'true');
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('does NOT call httpSync and drops stale local items missing from server state when outbox is empty', async () => {
    const staleItem = makeItem('item_stale', 'Stale Deleted Milk');
    const serverItem = makeItem('item_server', 'Fresh Bread');

    mockCachedLists.mockReturnValue([sampleList]);
    mockCachedItems.mockReturnValue([staleItem, serverItem]);
    mockGetOutbox.mockReturnValue([]);
    mockFetchServerState.mockResolvedValue({
      lists: [sampleList],
      items: [serverItem],
      autoListRules: [],
      deviceItemHistory: [],
      lastSyncedAt: 2000,
    });

    await act(async () => {
      root.render(
        React.createElement(GroceryProvider, null, React.createElement(Harness))
      );
    });

    expect(ctx.items.map((i) => i.id)).toContain('item_stale');

    await act(async () => {
      await ctx.triggerManualSync();
    });

    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockFetchServerState).toHaveBeenCalledTimes(1);
    expect(mockHttpSync).not.toHaveBeenCalled();
    expect(mockPurgeAndReplaceLocalData).toHaveBeenCalledWith(
      [sampleList],
      [serverItem],
      [],
      []
    );
    expect(ctx.items.map((i) => i.id)).toEqual(['item_server']);
    expect(ctx.syncStatus).toBe('connected');
    expect(ctx.lastSyncedAt).toBe(2000);
  });

  it('preserves pending offline outbox items while still excluding stale local items', async () => {
    const staleItem = makeItem('item_stale', 'Stale Deleted Milk');
    const pendingItem = makeItem('item_pending', 'Offline Added Eggs');
    const serverItem = makeItem('item_server', 'Fresh Bread');

    mockCachedLists.mockReturnValue([sampleList]);
    mockCachedItems.mockReturnValue([staleItem, pendingItem]);
    mockGetOutbox.mockReturnValue([
      { id: 'out_1', type: 'ITEM_UPSERT', payload: pendingItem, timestamp: 1500 },
    ]);
    mockFetchServerState.mockResolvedValue({
      lists: [sampleList],
      items: [serverItem],
      autoListRules: [],
      deviceItemHistory: [],
      lastSyncedAt: 3000,
    });

    await act(async () => {
      root.render(
        React.createElement(GroceryProvider, null, React.createElement(Harness))
      );
    });

    await act(async () => {
      await ctx.triggerManualSync();
    });

    expect(mockHttpSync).not.toHaveBeenCalled();
    expect(mockBulkSaveData).toHaveBeenCalled();
    expect(mockFlushOutbox).toHaveBeenCalledTimes(1);
    expect(ctx.items.map((i) => i.id)).toContain('item_server');
    expect(ctx.items.map((i) => i.id)).toContain('item_pending');
    expect(ctx.items.map((i) => i.id)).not.toContain('item_stale');
    expect(ctx.syncStatus).toBe('connected');
  });

  it('sets syncStatus to disconnected when fetchServerState fails while online', async () => {
    mockCachedLists.mockReturnValue([sampleList]);
    mockCachedItems.mockReturnValue([]);
    mockFetchServerState.mockRejectedValue(new Error('Network error'));

    await act(async () => {
      root.render(
        React.createElement(GroceryProvider, null, React.createElement(Harness))
      );
    });

    await act(async () => {
      await ctx.triggerManualSync();
    });

    expect(mockHttpSync).not.toHaveBeenCalled();
    expect(ctx.syncStatus).toBe('disconnected');
  });

  it('sets syncStatus to offline and does not fetch when navigator.onLine is false', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    mockCachedLists.mockReturnValue([sampleList]);
    mockCachedItems.mockReturnValue([]);

    await act(async () => {
      root.render(
        React.createElement(GroceryProvider, null, React.createElement(Harness))
      );
    });

    await act(async () => {
      await ctx.triggerManualSync();
    });

    expect(mockFetchServerState).not.toHaveBeenCalled();
    expect(mockHttpSync).not.toHaveBeenCalled();
    expect(ctx.syncStatus).toBe('offline');
  });
});
