import { describe, it, expect, beforeEach, vi } from 'vitest';
import { syncClient } from '../src/sync/syncClient';
import { getOutbox, clearOutbox } from '../src/storage/idb';

describe('Offline outbox ACK and mutation queueing (Issue #7)', () => {
  beforeEach(() => {
    clearOutbox();
    (syncClient as any).ws = null;
    (syncClient as any).pendingQueue = [];
    (syncClient as any).inFlightOutboxIds = new Set();
  });

  it('queues all mutable message types in the offline outbox when disconnected', () => {
    syncClient.broadcastAutoListRuleUpsert({
      id: 'rule_1',
      keyword: 'milk',
      targetListId: 'list_1',
      createdAt: Date.now(),
    });
    syncClient.broadcastAutoListRuleDelete('rule_1');
    syncClient.broadcastHouseholdName('Test Home');
    syncClient.broadcastAdminPin('hash_123');
    syncClient.broadcastDeviceDelete('dev_1');

    const outbox = getOutbox();
    const types = outbox.map((item) => item.type);
    expect(types).toContain('AUTO_LIST_RULE_UPSERT');
    expect(types).toContain('AUTO_LIST_RULE_DELETE');
    expect(types).toContain('HOUSEHOLD_NAME_UPDATE');
    expect(types).toContain('ADMIN_PIN_UPDATE');
    expect(types).toContain('DEVICE_DELETE');
  });

  it('keeps outbox entries until matching server ACK arrives and avoids duplicate sends', () => {
    syncClient.broadcastHouseholdName('Pending Home');
    const outboxBefore = getOutbox();
    expect(outboxBefore.length).toBe(1);
    const entry = outboxBefore[0];

    const sent: any[] = [];
    (syncClient as any).ws = {
      readyState: WebSocket.OPEN,
      send: (raw: string) => sent.push(JSON.parse(raw)),
    };

    syncClient.flushOutbox();
    expect(sent.length).toBe(1);
    expect(sent[0].messageId).toBe(entry.id);
    // Entry must still be in outbox before ACK
    expect(getOutbox().length).toBe(1);

    // Calling flushOutbox again while in-flight must not duplicate send
    syncClient.flushOutbox();
    expect(sent.length).toBe(1);

    // Non-matching ACK must not remove the entry
    (syncClient as any).handleServerMessage({
      type: 'ACK',
      deviceId: 'server',
      timestamp: Date.now(),
      messageId: 'other_id',
      ok: true,
    });
    expect(getOutbox().length).toBe(1);

    // Matching ACK removes the entry
    (syncClient as any).handleServerMessage({
      type: 'ACK',
      deviceId: 'server',
      timestamp: Date.now(),
      messageId: entry.id,
      ok: true,
    });
    expect(getOutbox().length).toBe(0);
  });
});
