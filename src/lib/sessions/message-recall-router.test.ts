import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTeamExecutionFixture } from '@/test/fixtures/team-execution';
import * as q from '@/lib/db/queries';
import { messageRecallRouter } from './message-recall-router';

let fixture: Awaited<ReturnType<typeof createTeamExecutionFixture>>;
beforeEach(async () => { fixture = await createTeamExecutionFixture(); });
afterEach(async () => { await fixture.cleanup(); });

const caller = () => messageRecallRouter.createCaller({ request: new Request('http://localhost/api/trpc'), key: {
  apiKeyId: fixture.member.key.id, scope: 'member', memberId: fixture.member.member.id,
  memberRole: 'member', location: 'home', workerDeviceId: null, sessionChatId: null,
} });

it('recalls only this member\'s sends in a shared chat', async () => {
  const { session } = q.createExecutionWithChat({ workspaceId: fixture.workspace.id, harness: 'codex', label: 'Shared chat', surfaceKind: q.TEAM_CHAT_SURFACE });
  for (const [authorMemberId, content] of [[fixture.member.member.id, 'mine'], [fixture.owner.member.id, 'someone else'], [null, 'unknown author']]) {
    q.insertChatEvent({ sessionId: session.id, role: 'user', source: 'user', authorMemberId, content });
  }
  expect(await caller().list({ sessionId: session.id })).toMatchObject({
    authorMemberId: fixture.member.member.id, messages: [{ content: 'mine' }],
  });
});

it('refuses private chats and does not accept a different author in the request', async () => {
  const { session } = q.createExecutionWithChat({ workspaceId: fixture.workspace.id, harness: 'codex', label: 'Private chat' });
  await expect(caller().list({ sessionId: session.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(caller().list({ sessionId: session.id, authorMemberId: fixture.owner.member.id } as never)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
});
