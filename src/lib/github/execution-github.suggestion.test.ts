import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = vi.hoisted(() => ({ getPR: vi.fn(), listPRs: vi.fn() }));
vi.mock('@agentex/github', async importOriginal => ({
  ...await importOriginal<typeof import('@agentex/github')>(),
  github: { repo: () => repo },
}));
import { runGithub } from './execution-github';

beforeEach(() => {
  vi.clearAllMocks();
  repo.getPR.mockResolvedValue({ number: 123, title: 'Fix sync', url: 'https://github.com/Owner/Repo/pull/123', state: 'OPEN' });
});
const lookup = (repository: string | null = null) => runGithub('/clone', { op: 'pr_suggestion', number: 123, repo: repository });

describe('GitHub PR suggestions', () => {
  it('validates one exact PR in the clone and returns only confirmation details', async () => {
    expect(await lookup('owner/repo')).toEqual({ status: 200, body: { pr: { number: 123, title: 'Fix sync', url: 'https://github.com/Owner/Repo/pull/123' } } });
    expect(repo.getPR).toHaveBeenCalledExactlyOnceWith(123);
    expect(repo.listPRs).not.toHaveBeenCalled();
  });
  it('never maps a URL in another repository onto the same number here', async () => {
    expect(await lookup('foreign/repo')).toEqual({ status: 200, body: { pr: null } });
  });
  it.each(['issue instead of PR', 'GitHub offline', 'gh not authenticated'])('stays silent for %s, without falling back to branch matches', async message => {
    repo.getPR.mockRejectedValue(new Error(message));
    expect(await lookup()).toEqual({ status: 200, body: { pr: null } });
    expect(repo.listPRs).not.toHaveBeenCalled();
  });
  it('rejects an answer naming a different PR', async () => {
    repo.getPR.mockResolvedValue({ number: 456, title: 'Wrong one', url: 'https://github.com/Owner/Repo/pull/456' });
    expect(await lookup()).toEqual({ status: 200, body: { pr: null } });
  });
});
