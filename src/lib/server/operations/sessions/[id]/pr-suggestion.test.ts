import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), workspace: vi.fn(), owner: vi.fn(), authority: vi.fn() }));
vi.mock('@/lib/db/queries', () => ({ getHome: () => null, getChatSessionWithExecution: mocks.session, getWorkspace: mocks.workspace }));
vi.mock('@/lib/workspaces/access', () => ({ sessionAuthority: mocks.authority, executionOperationFailure: () => null }));
vi.mock('@/lib/executor/owner-git', () => ({ githubAnswerOnOwner: mocks.owner }));
import { GET, GETInput } from './pr-suggestion';
import { operationContext } from '@/lib/server/operation';
const call = () => GET({ params: { id: 'chat' }, number: 123, repo: 'owner/repo' }, operationContext(new Request('http://local'), {}, '/sessions/[id]/pr-suggestion'));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockReturnValue({ id: 'chat', executionId: 'execution', workspaceId: 'agent', prNumber: null });
  mocks.workspace.mockReturnValue({ id: 'agent', isGit: true });
  mocks.owner.mockResolvedValue({ status: 200, body: { pr: { number: 123, title: 'Fix sync', url: 'https://github.com/owner/repo/pull/123' } } });
});
it('authorizes the chat and validates on the owning device', async () => {
  expect((await call()).ok).toBe(true);
  expect(mocks.authority).toHaveBeenCalled();
  expect(mocks.owner).toHaveBeenCalledWith('chat', { op: 'pr_suggestion', number: 123, repo: 'owner/repo' });
});
it.each([{ prNumber: 77, executionId: 'execution' }, { prNumber: null, executionId: null }])('does not look up suggestions when the chat cannot link one', async session => {
  mocks.session.mockReturnValue({ ...session, workspaceId: 'agent' });
  expect(await call()).toMatchObject({ data: { pr: null } });
  expect(mocks.owner).not.toHaveBeenCalled();
});
it('leaves a non-git folder alone', async () => {
  mocks.workspace.mockReturnValue({ isGit: false });
  expect(await call()).toMatchObject({ data: { pr: null } });
  expect(mocks.owner).not.toHaveBeenCalled();
});
it('does not contact GitHub without authorization', async () => {
  mocks.authority.mockImplementationOnce(() => { throw new Error('denied'); });
  await expect(call()).rejects.toThrow('denied');
  expect(mocks.owner).not.toHaveBeenCalled();
});
it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid candidate number %s', number => {
  expect(GETInput.safeParse({ params: { id: 'chat' }, number }).success).toBe(false);
});
