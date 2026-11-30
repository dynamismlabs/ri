import { beforeEach, expect, it, vi } from 'vitest';
import type { PendingPermission } from '@/lib/runner/pending';

const mocks = vi.hoisted(() => ({ capable: false, queue: vi.fn(() => ({ id: 'command' })), wake: vi.fn() }));
const pending: PendingPermission = { kind: 'permission', requestId: 'prompt', sessionId: 'chat', toolUseId: 'tool', toolName: 'Bash', input: { command: 'ls' }, title: null, description: null, createdAt: '' };
vi.mock('@/lib/db/queries', () => ({ chatPlacement: () => ({ deviceId: 'laptop', generation: 1, executionId: 'execution' }), queueWorkerCommand: mocks.queue }));
vi.mock('@/lib/workers/hub', () => ({ deviceSupportsCapability: () => mocks.capable, wakeDevice: mocks.wake }));
vi.mock('./live-state', () => ({ listForSession: () => [pending] }));
import { remoteRunnerFor } from './remote-runner';

beforeEach(() => { mocks.capable = false; vi.clearAllMocks(); });
it('refuses Auto on an older worker before queuing an approval that would ignore it', () => {
  const runner = remoteRunnerFor('laptop');
  expect(runner.answerPendingInput('chat', 'prompt', { allow: true }, { source: 'human' }, { enableAutoMode: true }))
    .toMatchObject({ ok: false, refused: expect.stringContaining('Update Ri') });
  expect(mocks.queue).not.toHaveBeenCalled();
  expect(runner.answerPendingInput('chat', 'prompt', { allow: true }, { source: 'human' }).ok).toBe(true);
});
it('carries the person’s Auto choice to a worker that supports it', () => {
  mocks.capable = true;
  const runner = remoteRunnerFor('laptop');
  expect(runner.answerPendingInput('chat', 'prompt', { allow: true }, { source: 'human' }, { enableAutoMode: true }).ok).toBe(true);
  expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({ actor: { source: 'human' }, payload: { requestId: 'prompt', response: { allow: true }, options: { enableAutoMode: true } } }));
});
