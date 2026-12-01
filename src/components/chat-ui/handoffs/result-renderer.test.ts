import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkResultDetail } from '@/db/types';
import type { HandoffPlacement } from '@/components/chat-ui/activity/transcript-grouping';

const state = vi.hoisted(() => ({ enabled: true, aiEnabled: false, detail: null as WorkResultDetail | null }));
const mutation = { isPending: false, error: null, data: undefined, mutate: vi.fn(), mutateAsync: vi.fn() };

vi.mock('@/components/team/use-team', () => ({ useTeamMembers: () => ({ byId: new Map() }) }));
vi.mock('@/hooks/use-results', () => ({
  useResult: () => ({ data: state.detail, isLoading: false, error: null }),
  useResultCapabilities: () => ({ data: { handoffsEnabled: state.enabled, aiReviewEnabled: state.aiEnabled } }),
  useRequestResultReview: () => mutation,
  useRetryResultFeedback: () => mutation,
  useCancelResultReview: () => mutation,
}));
vi.mock('@/hooks/use-execution', () => ({ useSendMessage: () => mutation }));
vi.mock('@/hooks/use-execution-actions', () => ({ useSessionPr: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-session-stream', () => ({ useSessionStream: () => undefined }));
vi.mock('@/components/chat-ui/artifacts/message-file-chip', () => ({ MessageFileChip: ({ attachment }: { attachment: { originalName: string } }) => createElement('span', null, attachment.originalName) }));
vi.mock('@/components/chat-ui/artifacts/message-file-strip', () => ({ MessageFileStrip: ({ files }: { files: { originalName: string }[] }) => createElement('div', null, files.map((file) => `Thumbnail ${file.originalName}`).join(' ')) }));
vi.mock('./result-body', () => ({ ResultBody: ({ result }: { result: { body: string } }) => createElement('p', null, result.body) }));
vi.mock('./result-artifacts', () => ({ ResultPreview: ({ label }: { label: string }) => createElement('span', null, `Preview ${label}`) }));
vi.mock('./result-github-checks', () => ({ ResultGithubChecks: () => createElement('p', null, 'Commit-bound live GitHub checks') }));
vi.mock('./result-ai-review', () => ({ ResultAiReview: () => createElement('p', null, 'Recorded AI review'), ReviewerAttention: () => null }));

import { ResultRenderer } from './result-renderer';

const IN_CHAT: HandoffPlacement = { replaced: false, actionable: true, summarized: true };

function render(props: { exact?: boolean; placement?: HandoffPlacement } = {}) {
  return renderToStaticMarkup(createElement(ResultRenderer, { resultId: 'saved', sessionId: 'chat', ...props }));
}

beforeEach(() => {
  vi.clearAllMocks();
  state.enabled = true;
  state.aiEnabled = false;
  state.detail = {
    result: {
      id: 'saved', title: 'Tasks repeat weekly', body: 'Set Repeat to Weekly and the next date shows.', createdAt: '2026-11-30T12:00:00.000Z', actorSource: 'ai', actorUserId: 'local', sourceChatSessionId: 'chat', supersedesId: null, codeRevision: null,
      attention: null, attachments: [{ fileName: 'shot.png', originalName: 'Repeat menu.png', mimeType: 'image/png', size: 42, uploadedAt: 'today' }, { fileName: 'log.txt', originalName: 'Test log.txt', mimeType: 'text/plain', size: 42, uploadedAt: 'today' }],
      links: [{ kind: 'url', label: 'PR #81', url: 'https://github.com/example/ri/pull/81' }],
      walkthrough: {
        tryIt: [{ kind: 'url', label: 'Open locally', url: 'http://localhost:3000/tasks' }, { kind: 'url', label: 'Open on any device', url: 'https://repeat.beamd.run' }],
        steps: [{ step: 'Set Repeat to Weekly', expect: 'Next: Mon Dec 7 appears' }],
        checked: ['Clicked through at phone width'], notChecked: ['The Windows app'],
        nextStep: { label: 'Merge PR #81', message: 'Looks good. Merge PR #81.' },
        details: 'Branch repeat-weekly at 9ee2b3e',
      },
    },
    taskIds: [], reviews: [], aiReviews: [], supersedes: null, successor: null, successorId: null, reviewTargetId: null,
  } as unknown as WorkResultDetail;
});

describe('a handoff in the chat', () => {
  it('shows where to try it, the pictures, the steps, what was checked and the next step, with the summary left to the final message', () => {
    const html = render({ placement: IN_CHAT });
    expect(html).toContain('Tasks repeat weekly');
    expect(html).toContain('href="http://localhost:3000/tasks"');
    expect(html).toContain('Open on any device');
    expect(html).toContain('PR #81');
    expect(html).toContain('Thumbnail Repeat menu.png');
    expect(html).not.toContain('Thumbnail Test log.txt');
    expect(html).toContain('Test log.txt');
    expect(html).toContain('How to check');
    expect(html).toContain('You should see: Next: Mon Dec 7 appears');
    expect(html).toContain('Didn&#x27;t work');
    expect(html).toContain('Clicked through at phone width');
    expect(html).toContain('Not checked: The Windows app');
    expect(html).toContain('Merge PR #81');
    // The final message above says the summary, so it waits in Details with the technical record.
    expect(html.indexOf('Set Repeat to Weekly and the next date shows.')).toBeGreaterThan(html.indexOf('Details'));
    expect(html.indexOf('Branch repeat-weekly at 9ee2b3e')).toBeGreaterThan(html.indexOf('Details'));
    for (const gone of ['>Accept<', 'Request changes', 'Dismiss', 'Update handoff', 'Handoff provenance', 'No AI review recorded', 'Saved by']) expect(html).not.toContain(gone);
    expect(mutation.mutate).not.toHaveBeenCalled();
  });

  it('shows the body when no final message says it', () => {
    const html = render({ placement: { ...IN_CHAT, summarized: false } });
    expect(html.indexOf('Set Repeat to Weekly and the next date shows.')).toBeLessThan(html.indexOf('How to check'));
  });

  it('drops the next step and step replies once the person has moved on', () => {
    const html = render({ placement: { ...IN_CHAT, actionable: false } });
    expect(html).toContain('How to check');
    expect(html).not.toContain('Merge PR #81');
    expect(html).not.toContain('Didn&#x27;t work');
  });

  it('folds to one line when a newer handoff replaces it, by the event or by the saved successor', () => {
    for (const html of [render({ placement: { ...IN_CHAT, replaced: true } }), (state.detail!.successorId = 'newer', render({ placement: IN_CHAT }))]) {
      expect(html).toContain('Earlier handoff');
      expect(html).toContain('/results/saved');
      expect(html).not.toContain('How to check');
      expect(html).not.toContain('Merge PR #81');
    }
  });

  it('renders an older handoff without the new parts as its title, files and folded body', () => {
    Object.assign(state.detail!.result, { walkthrough: null });
    const html = render({ placement: IN_CHAT });
    expect(html).toContain('Tasks repeat weekly');
    expect(html).toContain('PR #81');
    expect(html).not.toContain('How to check');
    expect(html).toContain('Details');
  });
});

describe('a handoff on its own page', () => {
  it('shows the body, the full record and the newer handoff, with no chat-only actions', () => {
    state.detail!.successorId = 'successor';
    const html = render({ exact: true });
    expect(html.indexOf('Set Repeat to Weekly and the next date shows.')).toBeLessThan(html.indexOf('How to check'));
    expect(html).toContain('Newer result available');
    expect(html).toContain('/results/successor');
    expect(html).toContain('Commit-bound live GitHub checks');
    expect(html).not.toContain('Earlier handoff');
    expect(html).not.toContain('Merge PR #81');
    expect(html).not.toContain('Didn&#x27;t work');
  });

  it('keeps decisions saved before handoffs moved into the chat readable, with feedback delivery retry', () => {
    state.detail!.reviews = [{ id: 'feedback', disposition: 'changes_requested', actorSource: 'human', actorUserId: 'local', note: 'Saved request', attachments: [{ fileName: 'f.png', originalName: 'Feedback screenshot', mimeType: 'image/png', size: 1, uploadedAt: 'today' }] }] as unknown as WorkResultDetail['reviews'];
    Object.assign(state.detail!, { feedbackDelivery: { feedback: { status: 'failed', statusReason: 'delivery_failed', canRetry: true } } });
    const html = render({ exact: true });
    expect(html).toContain('Changes requested by you');
    expect(html).toContain('Feedback screenshot');
    expect(html).toContain('Retry delivery');
  });

  it('nests an AI review report under its target', () => {
    state.aiEnabled = true;
    state.detail!.reviewTargetId = 'target';
    const html = render({ exact: true });
    expect(html).toContain('View the reviewed handoff');
    expect(html).toContain('/results/target');
    expect(html).not.toContain('Recorded AI review');
  });
});
