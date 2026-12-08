import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTestHome, type TestHome } from '@/test/fixtures/home';
import * as q from '@/lib/db/queries';
import { backfillNewEvents, disableRemovedDeviceChannels } from './backfill';
import { defaultChannelEvents } from './events';
import { deviceDesktopNotificationChannelId } from './desktop-contract';

let home: TestHome;
beforeEach(async () => { home = await createTestHome(); });
afterEach(async () => { vi.restoreAllMocks(); await home.cleanup(); });

const OLD_EVENTS = ['execution.needs_input', 'execution.finished'] as const;
const OLD = '2026-07-09T17:09:29.006Z';
const channel = (events: string[], updatedAt = OLD) => q.createNotificationChannel({ kind: 'web_push', events: events as never, config: {}, enabled: true, createdAt: OLD, updatedAt });

it('gives channels made before the events existed the new events, keeping what they had', () => {
  const a = channel([...OLD_EVENTS]);
  const b = channel([]);
  backfillNewEvents();
  expect(q.getNotificationChannel(a.id)?.events).toEqual([...OLD_EVENTS, 'agent.message', 'system.disk_low', 'system.backup_failed']);
  expect(q.getNotificationChannel(b.id)?.events).toEqual(['agent.message', 'system.disk_low', 'system.backup_failed']);
});

it('runs once: a channel turned off afterwards stays off, even the only one', () => {
  const a = channel([...OLD_EVENTS]);
  backfillNewEvents();
  q.updateNotificationChannel(a.id, { events: [...OLD_EVENTS] });
  backfillNewEvents();
  expect(q.getNotificationChannel(a.id)?.events).toEqual([...OLD_EVENTS]);
});

it('adds only the event added since a channel last changed', () => {
  const between = channel([...OLD_EVENTS, 'agent.message'], '2026-11-04T01:50:00.000Z');
  backfillNewEvents();
  expect(q.getNotificationChannel(between.id)?.events).toEqual([...OLD_EVENTS, 'agent.message', 'system.disk_low', 'system.backup_failed']);
  const sinceDiskLow = channel([...OLD_EVENTS], '2026-12-01T00:00:00.000Z');
  backfillNewEvents();
  expect(q.getNotificationChannel(sinceDiskLow.id)?.events).toEqual([...OLD_EVENTS, 'system.backup_failed']);
});

it('leaves a channel changed since the event was added', () => {
  const recent = channel([...OLD_EVENTS], '2026-12-09T00:00:00.000Z');
  backfillNewEvents();
  expect(q.getNotificationChannel(recent.id)?.events).toEqual([...OLD_EVENTS]);
});

it('new channels get the events by default', () => {
  expect(defaultChannelEvents()).toEqual(expect.arrayContaining(['agent.message', 'system.disk_low', 'system.backup_failed']));
});

it('does nothing with no channels', () => {
  expect(() => backfillNewEvents()).not.toThrow();
  expect(q.listNotificationChannels()).toEqual([]);
});

it('repairs removed and missing device destinations once, keeping active, local and non-desktop channels', () => {
  const active = q.pairDevice({ name: 'Active computer', kind: 'computer' });
  const removed = q.pairDevice({ name: 'Removed computer', kind: 'computer' });
  q.removeDevice(removed.device.id, 'Removed before the repair existed');
  const desktop = (id: string) => q.enableDesktopNotificationChannel(id, 'local', ['execution.finished']);
  const activeChannel = desktop(deviceDesktopNotificationChannelId(active.device.id));
  const removedChannel = desktop(deviceDesktopNotificationChannelId(removed.device.id));
  const missingChannel = desktop(deviceDesktopNotificationChannelId('missing-device'));
  const localChannel = desktop('desktop:local-installation');
  const otherKind = q.createNotificationChannel({ id: deviceDesktopNotificationChannelId('other-kind'), kind: 'web_push', enabled: true });
  const alreadyOff = desktop(deviceDesktopNotificationChannelId('already-off'));
  q.updateNotificationChannel(alreadyOff.id, { enabled: false });
  const update = vi.spyOn(q, 'updateNotificationChannel');

  disableRemovedDeviceChannels();
  expect(q.getNotificationChannel(removedChannel.id)?.enabled).toBe(false);
  expect(q.getNotificationChannel(missingChannel.id)?.enabled).toBe(false);
  for (const ch of [activeChannel, localChannel, otherKind]) expect(q.getNotificationChannel(ch.id)?.enabled).toBe(true);
  expect(q.getNotificationChannel(alreadyOff.id)?.enabled).toBe(false);
  expect(update).toHaveBeenCalledTimes(2);
  update.mockClear();
  disableRemovedDeviceChannels();
  expect(update).not.toHaveBeenCalled();
});
