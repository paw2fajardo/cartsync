import React, { useState } from 'react';
import { X, Wifi, WifiOff, RefreshCw, Smartphone, Tablet, Laptop, Monitor, Home, ShieldCheck, CheckCircle2, CloudDownload, AlertCircle, GitCompare, ChevronDown, ChevronUp, Layers, Clock } from 'lucide-react';
import { useGrocery } from '../context/GroceryContext';
import { useDevice } from '../context/DeviceContext';
import { useAuth } from '../context/AuthContext';
import { DeviceIcon, DeviceProfile, SyncStatus } from '../types';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useModalBackNavigation } from '../hooks/useModalBackNavigation';
import { usePullDownDismiss } from '../hooks/usePullDownDismiss';
import { PullDownHandle } from './PullDownHandle';

export const ACTIVE_DEVICE_THRESHOLD_MS = 2 * 60 * 1000;

export interface DevicePresenceStatus {
  isActive: boolean;
  label: string;
}

export function getDevicePresenceStatus(
  dev: Pick<DeviceProfile, 'id' | 'lastActive'> & { lastSeenAt?: number },
  options: { currentDeviceId?: string; syncStatus: SyncStatus; now?: number }
): DevicePresenceStatus {
  const { currentDeviceId, syncStatus, now = Date.now() } = options;

  if (currentDeviceId && dev.id === currentDeviceId && syncStatus === 'connected') {
    return { isActive: true, label: 'Active' };
  }

  const rawLastSeen =
    typeof dev.lastSeenAt === 'number' && Number.isFinite(dev.lastSeenAt) && dev.lastSeenAt > 0
      ? dev.lastSeenAt
      : typeof dev.lastActive === 'number' && Number.isFinite(dev.lastActive) && dev.lastActive > 0
      ? dev.lastActive
      : null;

  if (rawLastSeen === null) {
    return { isActive: false, label: 'Idle' };
  }

  const elapsedMs = now - rawLastSeen;
  if (elapsedMs <= ACTIVE_DEVICE_THRESHOLD_MS) {
    return { isActive: true, label: 'Active' };
  }

  const elapsedMinutes = Math.floor(elapsedMs / 60_000);
  if (elapsedMinutes < 60) {
    return { isActive: false, label: `Last seen ${elapsedMinutes}m ago` };
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return { isActive: false, label: `Last seen ${elapsedHours}h ago` };
  }

  const elapsedDays = Math.floor(elapsedHours / 24);
  return { isActive: false, label: `Last seen ${elapsedDays}d ago` };
}

export function getNetworkStatusDisplay(syncStatus: SyncStatus): {
  label: string;
  textClass: string;
  dotClass: string;
} {
  switch (syncStatus) {
    case 'connected':
      return {
        label: 'WebSocket Active',
        textClass: 'text-emerald-600 dark:text-emerald-400',
        dotClass: 'bg-emerald-500 animate-pulse motion-reduce:animate-none',
      };
    case 'connecting':
      return {
        label: 'Reconnecting...',
        textClass: 'text-amber-600 dark:text-amber-400',
        dotClass: 'bg-amber-500 animate-pulse motion-reduce:animate-none',
      };
    case 'offline':
      return {
        label: 'Offline',
        textClass: 'text-slate-500 dark:text-slate-400',
        dotClass: 'bg-slate-400 dark:bg-slate-500',
      };
    case 'disconnected':
    default:
      return {
        label: 'Disconnected',
        textClass: 'text-slate-500 dark:text-slate-400',
        dotClass: 'bg-slate-400 dark:bg-slate-500',
      };
  }
}

const DEVICE_ICONS: Record<DeviceIcon, React.FC<{ className?: string }>> = {
  smartphone: Smartphone,
  tablet: Tablet,
  laptop: Laptop,
  monitor: Monitor,
  home: Home,
};

export const SyncStatusModal: React.FC = () => {
  const { isSyncModalOpen, closeSyncModal, syncStatus, lastSyncedAt, triggerManualSync, pullServerDatabase, checkDatabaseDiff } = useGrocery();
  const { device: currentDevice, activeHouseholdDevices } = useDevice();
  const { householdKey, setHouseholdKey } = useAuth();
  const networkStatus = getNetworkStatusDisplay(syncStatus);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [isCheckingDiff, setIsCheckingDiff] = useState(false);
  const [diffResult, setDiffResult] = useState<import('../utils/databaseDiff').DatabaseDiffResult | null>(null);
  const [showDiffDetails, setShowDiffDetails] = useState(false);
  const [pullMessage, setPullMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isEditingKey, setIsEditingKey] = useState(false);
  const [keyVal, setKeyVal] = useState(householdKey);

  React.useEffect(() => {
    setKeyVal(householdKey);
  }, [householdKey, isSyncModalOpen]);

  // Intercept back button to close sync status modal
  useModalBackNavigation(isSyncModalOpen, closeSyncModal, 'sync-modal');

  // Prevent background scrolling while modal is open
  useBodyScrollLock(isSyncModalOpen);

  // Pull-down-to-dismiss for mobile bottom sheet
  const pullDown = usePullDownDismiss({
    onDismiss: closeSyncModal,
    enabled: isSyncModalOpen,
  });

  if (!isSyncModalOpen) return null;

  const handleManualSync = async () => {
    setIsSyncing(true);
    setPullMessage(null);
    try {
      await triggerManualSync();
    } finally {
      setTimeout(() => setIsSyncing(false), 500);
    }
  };

  const handleCheckDiff = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setPullMessage({
        type: 'error',
        text: 'Device is offline. An active connection is required to compare against server database.',
      });
      return;
    }

    setIsCheckingDiff(true);
    setPullMessage(null);
    try {
      const result = await checkDatabaseDiff();
      setDiffResult(result);
      setShowDiffDetails(true);
    } catch (err: any) {
      setPullMessage({
        type: 'error',
        text: err?.message || 'Failed to compare database with server.',
      });
    } finally {
      setIsCheckingDiff(false);
    }
  };

  const handlePullDatabase = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setPullMessage({
        type: 'error',
        text: 'Device is offline. An active internet connection is required to pull from the server database.',
      });
      return;
    }

    setIsPulling(true);
    setPullMessage(null);
    try {
      await pullServerDatabase();
      setPullMessage({
        type: 'success',
        text: 'Local storage purged and freshly synchronized with server database!',
      });
      // Clear out previous diff comparison on successful pull
      setDiffResult(null);
      setShowDiffDetails(false);
    } catch (err: any) {
      setPullMessage({
        type: 'error',
        text: err?.message || 'Failed to pull server database. Check network connection.',
      });
    } finally {
      setIsPulling(false);
    }
  };

  const handleSaveKey = (e: React.FormEvent) => {
    e.preventDefault();
    setHouseholdKey(keyVal.trim());
    setIsEditingKey(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 dark:bg-black/80 backdrop-blur-md animate-in fade-in duration-150"
      style={pullDown.backdropStyle}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSyncModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Household Sync Status"
        {...pullDown.containerProps}
        className="bg-white dark:bg-slate-850 border-t sm:border border-slate-200/80 dark:border-slate-700/90 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-6 pt-2 sm:pt-6 shadow-2xl dark:shadow-[0_25px_60px_-15px_rgba(0,0,0,0.95)] ring-1 ring-black/5 dark:ring-white/10 space-y-5 max-h-[90vh] overflow-y-auto pb-safe animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200"
      >
        <PullDownHandle
          onPointerDown={pullDown.handlePointerDown}
          isDragging={pullDown.isDragging}
        />
        {/* Header */}
        <div
          {...pullDown.headerProps}
          className="flex items-center justify-between cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center text-white shadow-sm ${
                syncStatus === 'connected'
                  ? 'bg-emerald-500'
                  : syncStatus === 'connecting'
                  ? 'bg-amber-500'
                  : 'bg-slate-600'
              }`}
            >
              {syncStatus === 'connected' ? (
                <Wifi className="w-5 h-5" />
              ) : (
                <WifiOff className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Household Real-Time Sync
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {syncStatus === 'connected'
                  ? 'Connected to local sync broker'
                  : syncStatus === 'connecting'
                  ? 'Reconnecting to household server...'
                  : 'Offline mode (Local-first)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeSyncModal}
            className="w-11 h-11 min-w-[44px] min-h-[44px] p-2.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all cursor-pointer flex items-center justify-center touch-manipulation"
            aria-label="Close sync modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sync Server Status Card */}
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-850 border border-slate-200/80 dark:border-slate-700/70 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Network Status
            </span>
            <span className={`flex items-center gap-1.5 text-xs font-semibold ${networkStatus.textClass}`}>
              <span className={`w-2 h-2 rounded-full ${networkStatus.dotClass}`}></span>
              {networkStatus.label}
            </span>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-700/60">
            <span>Household Key:</span>
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${householdKey ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'}`}>
                {householdKey ? 'Configured (PSK)' : 'Open Mode'}
              </span>
              <button
                type="button"
                onClick={() => setIsEditingKey(!isEditingKey)}
                className="min-h-[44px] px-2 py-2 inline-flex items-center text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer touch-manipulation"
              >
                {isEditingKey ? 'Cancel' : 'Edit'}
              </button>
            </div>
          </div>

          {isEditingKey && (
            <form onSubmit={handleSaveKey} className="pt-2 pb-1 space-y-2 border-t border-slate-200 dark:border-slate-700/60 animate-in fade-in">
              <div className="flex gap-2">
                <input
                  type="password"
                  value={keyVal}
                  onChange={(e) => setKeyVal(e.target.value)}
                  placeholder="Enter household secret"
                  className="flex-1 px-3 py-1.5 text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:font-sans"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer touch-manipulation flex items-center justify-center"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-200 dark:border-slate-700/60">
            <span>Last Synced:</span>
            <span className="font-mono">
              {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : 'Never'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={handleCheckDiff}
              disabled={isSyncing || isPulling || isCheckingDiff}
              className="min-h-[44px] flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200/80 dark:border-violet-800/80 hover:bg-violet-100 dark:hover:bg-violet-900/50 active:scale-95 text-xs font-semibold text-violet-700 dark:text-violet-300 transition-all shadow-xs cursor-pointer disabled:opacity-50 touch-manipulation"
            >
              <GitCompare className={`w-3.5 h-3.5 ${isCheckingDiff ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              <span>{isCheckingDiff ? 'Comparing...' : 'Compare DBs'}</span>
            </button>

            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing || isPulling || isCheckingDiff}
              className="min-h-[44px] flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700/70 active:scale-95 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-all shadow-xs cursor-pointer disabled:opacity-50 touch-manipulation"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin motion-reduce:animate-none' : ''}`} />
              <span>{isSyncing ? 'Syncing...' : 'Sync Now'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handlePullDatabase}
            disabled={isSyncing || isPulling || isCheckingDiff}
            className="min-h-[44px] w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/80 hover:bg-sky-100 dark:hover:bg-sky-900/50 active:scale-95 text-xs font-semibold text-sky-700 dark:text-sky-300 transition-all shadow-xs cursor-pointer disabled:opacity-50 touch-manipulation"
          >
            <CloudDownload className={`w-3.5 h-3.5 ${isPulling ? 'animate-pulse motion-reduce:animate-none' : ''}`} />
            <span>{isPulling ? 'Purging local DB & Pulling...' : 'Purge Local Cache & Pull Server DB'}</span>
          </button>

          {/* Database Diff Inspection View */}
          {diffResult && (
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs animate-in fade-in">
              <div className="flex items-center justify-between font-semibold">
                <span className="flex items-center gap-1.5 text-slate-900 dark:text-white">
                  <Layers className="w-3.5 h-3.5 text-violet-500" />
                  Local vs Server Diff
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  diffResult.isIdentical
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                }`}>
                  {diffResult.isIdentical ? '100% In Sync' : 'Differences Detected'}
                </span>
              </div>

              {/* Status metrics grid */}
              <div className="grid grid-cols-3 gap-1.5 text-center font-medium">
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60">
                  <div className="text-[10px] text-slate-500">Identical</div>
                  <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    {diffResult.summary.identicalItemsCount}
                  </div>
                </div>

                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60">
                  <div className="text-[10px] text-slate-500">Server Only</div>
                  <div className="text-sm font-bold text-sky-600 dark:text-sky-400">
                    {diffResult.summary.serverOnlyItemsCount}
                  </div>
                </div>

                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60">
                  <div className="text-[10px] text-slate-500">Stale/Local</div>
                  <div className={`text-sm font-bold ${diffResult.summary.staleLocalCount > 0 ? 'text-rose-500' : 'text-slate-600 dark:text-slate-400'}`}>
                    {diffResult.summary.localOnlyItemsCount}
                  </div>
                </div>
              </div>

              {diffResult.summary.pendingOutboxCount > 0 && (
                <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 flex items-center justify-between">
                  <span>Pending Outbox (offline mutations):</span>
                  <span className="font-bold">{diffResult.summary.pendingOutboxCount}</span>
                </div>
              )}

              {/* Toggle to see granular differences */}
              {!diffResult.isIdentical && (
                <button
                  type="button"
                  onClick={() => setShowDiffDetails(!showDiffDetails)}
                  className="min-h-[44px] w-full flex items-center justify-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer pt-1 touch-manipulation"
                >
                  <span>{showDiffDetails ? 'Hide details' : 'Show detailed breakdown'}</span>
                  {showDiffDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              )}

              {showDiffDetails && !diffResult.isIdentical && (
                <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-700/60 max-h-48 overflow-y-auto pr-1">
                  {/* Local only items */}
                  {diffResult.items.localOnly.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] uppercase font-bold text-rose-500 tracking-wider">
                        Local Only ({diffResult.items.localOnly.length})
                      </div>
                      {diffResult.items.localOnly.map((item) => (
                        <div key={item.id} className="p-1.5 rounded-lg bg-rose-50/60 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-900/60 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-800 dark:text-slate-200">{item.name}</span>
                          <span className="text-[10px] text-rose-700/80 dark:text-rose-300/80 font-medium">
                            {item.isInOutbox ? 'In Outbox' : 'Stale / Missing on server'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Server only items */}
                  {diffResult.items.serverOnly.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] uppercase font-bold text-sky-500 tracking-wider">
                        Server Only ({diffResult.items.serverOnly.length})
                      </div>
                      {diffResult.items.serverOnly.map((item) => (
                        <div key={item.id} className="p-1.5 rounded-lg bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200/60 dark:border-sky-900/60 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-800 dark:text-slate-200">{item.name}</span>
                          <span className="text-[10px] text-sky-700 dark:text-sky-300 font-medium">Added on server</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Modified items */}
                  {diffResult.items.modified.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] uppercase font-bold text-amber-500 tracking-wider">
                        Field Discrepancies ({diffResult.items.modified.length})
                      </div>
                      {diffResult.items.modified.map((item) => (
                        <div key={item.id} className="p-1.5 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/60 text-[11px] space-y-0.5">
                          <div className="font-medium text-slate-800 dark:text-slate-200">{item.name}</div>
                          <div className="text-[10px] text-amber-800/80 dark:text-amber-300/80 font-medium">
                            {item.differences?.map((d) => `${d.field}: local (${String(d.localValue)}) vs server (${String(d.serverValue)})`).join(', ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {pullMessage && (
            <div
              className={`p-2.5 rounded-xl text-xs flex items-start gap-2 border animate-in fade-in duration-150 ${
                pullMessage.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-300'
              }`}
            >
              {pullMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              )}
              <span className="leading-tight">{pullMessage.text}</span>
            </div>
          )}
        </div>

        {/* Household Device Roster */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 px-1">
            <span>Household Devices</span>
            <span className="text-slate-500 dark:text-slate-400 font-normal">{activeHouseholdDevices.length} registered</span>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
            {activeHouseholdDevices.map((dev) => {
              const DevIcon = DEVICE_ICONS[dev.icon] || Smartphone;
              const presence = getDevicePresenceStatus(dev, {
                currentDeviceId: currentDevice?.id,
                syncStatus,
              });
              return (
                <div
                  key={dev.id}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-850/80 border border-slate-200/60 dark:border-slate-700/60"
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs"
                      style={{ backgroundColor: dev.color }}
                    >
                      <DevIcon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {dev.name}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                        {dev.id}
                      </div>
                    </div>
                  </div>
                  {presence.isActive ? (
                    <div className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{presence.label}</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      <span>{presence.label}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Offline local-first badge */}
        <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-300">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Local-First Offline Storage:</strong> All changes are instantly written to your device's IndexedDB. You can create lists and check off items in grocery stores without any internet. Everything syncs automatically when you reconnect.
          </p>
        </div>

        {/* Release Version & Commit Footer */}
        <div className="flex items-center justify-between px-1 text-[11px] text-slate-400 dark:text-slate-500 font-mono select-none">
          <span>CartSync v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0'}</span>
          <span>commit: {typeof __GIT_COMMIT__ !== 'undefined' ? __GIT_COMMIT__ : 'dev'}</span>
        </div>

        <div className="pt-1">
          <button
            type="button"
            onClick={closeSyncModal}
            className="min-h-[44px] w-full py-3 text-sm font-semibold rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white active:scale-95 transition-all cursor-pointer flex items-center justify-center touch-manipulation"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
