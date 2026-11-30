import { beforeEach, expect, it, vi } from 'vitest';
import type { SendRequest, SessionSpec } from '@/lib/runner/types';

const mocks = vi.hoisted(() => ({ connected: true, capable: false, queue: vi.fn(() => ({ id: 'command' })), wake: vi.fn() }));
vi.mock('@/lib/db/queries', () => ({ chatPlacement: () => ({ deviceId: 'laptop', generation: 1, executionId: 'execution' }), queueWorkerCommand: mocks.queue }));
vi.mock('@/lib/workers/hub', () => ({ isDeviceConnected: () => mocks.connected, deviceSupportsCapability: () => mocks.capable, wakeDevice: mocks.wake }));
vi.mock('./live-state', () => ({ listForSession: () => [] }));
import { remoteRunnerFor } from './remote-runner';

const request: SendRequest = { chatSessionId: 'chat', message: 'please [[skill:review]]', selectedSkillNames: ['review'], turnId: 'turn', runId: null, spec: {} as SessionSpec };
beforeEach(() => { mocks.connected = true; mocks.capable = false; vi.clearAllMocks(); });

it('refuses selected skills on a connected older worker before queuing', async () => {
  await expect(remoteRunnerFor('laptop').send(request)).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('Update Ri') });
  expect(mocks.queue).not.toHaveBeenCalled();
});

it('keeps offline skill selections queued for the reconnect check', async () => {
  mocks.connected = false;
  await expect(remoteRunnerFor('laptop').send(request)).resolves.toMatchObject({ status: 'queued' });
  expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ selectedSkillNames: ['review'] }) }));
});

it('sends selected skills to a capable worker and leaves unselected marker examples literal', async () => {
  mocks.capable = true;
  await expect(remoteRunnerFor('laptop').send(request)).resolves.toMatchObject({ status: 'queued' });
  mocks.capable = false;
  await expect(remoteRunnerFor('laptop').send({ ...request, selectedSkillNames: [] })).resolves.toMatchObject({ status: 'queued' });
});
