import React, { act, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DeviceProvider } from '../src/context/DeviceContext';
import { GroceryProvider, useGrocery } from '../src/context/GroceryContext';
import {
  getAllItems,
  getCachedItems,
  purgeAndReplaceLocalData,
  LS_INITIALIZED_KEY,
} from '../src/storage/idb';
import { syncClient } from '../src/sync/syncClient';
import { GroceryItem, GroceryList } from '../src/types';

// Enable React 18 act environment for happy-dom tests
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('finishShoppingTrip local storage persistence regression (Issue #4)', () => {
  let container: HTMLDivElement;
  let root: Root;

  const testLists: GroceryList[] = [
    {
      id: 'list_supermarket',
      name: 'Supermarket',
      icon: 'shopping-cart',
      color: 'emerald',
      isDefault: true,
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: 'list_costco',
      name: 'Costco',
      icon: 'package',
      color: 'blue',
      createdAt: 1000,
      updatedAt: 1000,
    },
  ];

  const makeItem = (overrides: Partial<GroceryItem> & { id: string; name: string }): GroceryItem => ({
    listId: 'list_supermarket',
    quantity: 1,
    category: 'Produce',
    completed: false,
    completedAt: null,
    completedBy: null,
    addedBy: {
      deviceId: 'dev_test',
      deviceName: 'Test Phone',
      color: '#10b981',
    },
    createdAt: 1000,
    updatedAt: 1000,
    status: 'active',
    isUnavailableRevert: false,
    unavailableBy: null,
    unavailableAt: null,
    ...overrides,
  });

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem(LS_INITIALIZED_KEY, 'true');
    await purgeAndReplaceLocalData([], [], [], []);

    vi.spyOn(syncClient, 'init').mockImplementation(() => {});
    vi.spyOn(syncClient, 'connect').mockImplementation(() => {});
    vi.spyOn(syncClient, 'broadcastFinishShoppingBatch').mockImplementation(() => {});

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('persists completed item deletions, newly unavailable items, and reverted unavailable items to IndexedDB and localStorage', async () => {
    const completedItem = makeItem({
      id: 'item_completed_1',
      name: 'Honeycrisp Apples',
      completed: true,
      completedAt: 2000,
      status: 'active',
    });
    const uncheckedItem = makeItem({
      id: 'item_unchecked_1',
      name: 'Fresh Basil',
      completed: false,
      status: 'active',
    });
    const previouslyUnavailableItem = makeItem({
      id: 'item_prev_unavail_1',
      name: 'Almond Milk',
      completed: false,
      status: 'unavailable',
      unavailableBy: 'Earlier Shopper',
      unavailableAt: 1500,
    });
    const otherListItem = makeItem({
      id: 'item_other_list_1',
      listId: 'list_costco',
      name: 'Paper Towels',
      completed: true,
      completedAt: 2000,
      status: 'active',
    });

    await purgeAndReplaceLocalData(
      testLists,
      [completedItem, uncheckedItem, previouslyUnavailableItem, otherListItem],
      [],
      []
    );

    let ctxRef: ReturnType<typeof useGrocery> | null = null;
    const Harness: React.FC = () => {
      const ctx = useGrocery();
      useEffect(() => {
        ctxRef = ctx;
      }, [ctx]);
      return null;
    };

    await act(async () => {
      root.render(
        <DeviceProvider>
          <GroceryProvider>
            <Harness />
          </GroceryProvider>
        </DeviceProvider>
      );
    });

    // Wait for initial async storage hydration effect
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(ctxRef).not.toBeNull();
    expect(ctxRef!.items.length).toBe(4);

    // Finish trip moving remaining unchecked items to unavailable
    await act(async () => {
      await ctxRef!.finishShoppingTrip(true, 'list_supermarket');
    });

    // Verify React state updated
    expect(ctxRef!.items.some((i) => i.id === 'item_completed_1')).toBe(false);
    expect(ctxRef!.items.find((i) => i.id === 'item_unchecked_1')?.status).toBe('unavailable');
    expect(ctxRef!.items.find((i) => i.id === 'item_prev_unavail_1')?.status).toBe('active');
    expect(ctxRef!.items.find((i) => i.id === 'item_prev_unavail_1')?.isUnavailableRevert).toBe(true);
    expect(ctxRef!.items.some((i) => i.id === 'item_other_list_1')).toBe(true);

    // Verify IndexedDB reflects all deletions & updates (simulating reload)
    const idbItems = await getAllItems();
    expect(idbItems.some((i) => i.id === 'item_completed_1')).toBe(false);

    const idbUnchecked = idbItems.find((i) => i.id === 'item_unchecked_1');
    expect(idbUnchecked).toBeDefined();
    expect(idbUnchecked?.status).toBe('unavailable');
    expect(idbUnchecked?.unavailableBy).toBeTruthy();
    expect(idbUnchecked?.unavailableAt).toBeGreaterThan(0);

    const idbReverted = idbItems.find((i) => i.id === 'item_prev_unavail_1');
    expect(idbReverted).toBeDefined();
    expect(idbReverted?.status).toBe('active');
    expect(idbReverted?.isUnavailableRevert).toBe(true);
    expect(idbReverted?.unavailableBy).toBeNull();
    expect(idbReverted?.unavailableAt).toBeNull();

    expect(idbItems.some((i) => i.id === 'item_other_list_1')).toBe(true);

    // Verify localStorage cache also reflects all deletions & updates
    const lsItems = getCachedItems();
    expect(lsItems.some((i) => i.id === 'item_completed_1')).toBe(false);
    expect(lsItems.find((i) => i.id === 'item_unchecked_1')?.status).toBe('unavailable');
    expect(lsItems.find((i) => i.id === 'item_prev_unavail_1')?.status).toBe('active');
    expect(lsItems.find((i) => i.id === 'item_prev_unavail_1')?.isUnavailableRevert).toBe(true);
    expect(lsItems.some((i) => i.id === 'item_other_list_1')).toBe(true);
  });

  it('persists completed item deletions and unavailable reverts while keeping unchecked items active when moveRemainingToUnavailable is false', async () => {
    const completedItem = makeItem({
      id: 'item_completed_2',
      name: 'Greek Yogurt',
      completed: true,
      completedAt: 2500,
      status: 'active',
    });
    const uncheckedItem = makeItem({
      id: 'item_unchecked_2',
      name: 'Cilantro',
      completed: false,
      status: 'active',
    });
    const previouslyUnavailableItem = makeItem({
      id: 'item_prev_unavail_2',
      name: 'Sparkling Water',
      completed: false,
      status: 'unavailable',
      unavailableBy: 'Earlier Shopper',
      unavailableAt: 1200,
    });

    await purgeAndReplaceLocalData(
      testLists,
      [completedItem, uncheckedItem, previouslyUnavailableItem],
      [],
      []
    );

    let ctxRef: ReturnType<typeof useGrocery> | null = null;
    const Harness: React.FC = () => {
      const ctx = useGrocery();
      useEffect(() => {
        ctxRef = ctx;
      }, [ctx]);
      return null;
    };

    await act(async () => {
      root.render(
        <DeviceProvider>
          <GroceryProvider>
            <Harness />
          </GroceryProvider>
        </DeviceProvider>
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    await act(async () => {
      await ctxRef!.finishShoppingTrip(false, 'list_supermarket');
    });

    const idbItems = await getAllItems();
    expect(idbItems.some((i) => i.id === 'item_completed_2')).toBe(false);

    const idbUnchecked = idbItems.find((i) => i.id === 'item_unchecked_2');
    expect(idbUnchecked?.status).toBe('active');
    expect(idbUnchecked?.isUnavailableRevert).toBe(false);

    const idbReverted = idbItems.find((i) => i.id === 'item_prev_unavail_2');
    expect(idbReverted?.status).toBe('active');
    expect(idbReverted?.isUnavailableRevert).toBe(true);

    const lsItems = getCachedItems();
    expect(lsItems.some((i) => i.id === 'item_completed_2')).toBe(false);
    expect(lsItems.find((i) => i.id === 'item_unchecked_2')?.status).toBe('active');
    expect(lsItems.find((i) => i.id === 'item_prev_unavail_2')?.isUnavailableRevert).toBe(true);
  });
});
