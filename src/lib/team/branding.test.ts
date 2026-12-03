import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createTeamTestHome, preloadTeamRoutes, serveTeam, teamTrpc, type TeamTestHome } from '@/test/fixtures/team-home';
import { saveAttachment } from '@/lib/attachments/save';
import * as q from '@/lib/db/queries';

let fixture: TeamTestHome;
beforeAll(preloadTeamRoutes, 120_000);
beforeEach(async () => {
  vi.stubEnv('RI_MIRROR_DISABLED', '1');
  vi.stubGlobal('fetch', serveTeam);
  fixture = await createTeamTestHome('ri-team-branding-');
});
afterEach(async () => { await fixture.cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const image = () => saveAttachment({ data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="green"/></svg>'), originalName: 'company.svg', mimeType: 'image/svg+xml' });

it('lets the owner set, replace and remove an uploaded logo while members read the same identity', async () => {
  const member = await fixture.joinAs('Luis');
  const owner = await teamTrpc(fixture.owner.token), reader = await teamTrpc(member.token);
  const first = await image();
  expect(await owner.team.setLogo.mutate({ image: first })).toEqual({ image: first });
  expect((await reader.userState.list.query({}))?.coordinatorImage).toEqual(first);
  expect((await reader.team.me.query()).team.logo).toEqual(first);
  const second = await image();
  await owner.team.setLogo.mutate({ image: second });
  expect(q.getUserState()?.coordinatorImage).toEqual(second);
  expect((await reader.team.me.query()).team.logo).toEqual(second);
  expect(q.getHome()?.name).toBe('Acme');
  await owner.team.setLogo.mutate({ image: null });
  await owner.team.setLogo.mutate({ image: null });
  expect(q.getUserState()?.coordinatorImage).toBeNull();
  expect((await reader.team.me.query()).team.logo).toBeNull();
});

it('refuses member and revoked credentials without changing the logo', async () => {
  const member = await fixture.joinAs('Luis');
  const owner = await teamTrpc(fixture.owner.token), writer = await teamTrpc(member.token);
  const logo = await image();
  await owner.team.setLogo.mutate({ image: logo });
  await expect(writer.team.setLogo.mutate({ image: null })).rejects.toMatchObject({ data: { httpStatus: 403 } });
  q.removeMember(member.id);
  await expect(writer.team.setLogo.mutate({ image: logo })).rejects.toThrow();
  expect(q.getUserState()?.coordinatorImage).toEqual(logo);
});

it('refuses non-images, unsafe paths and image metadata without an upload', async () => {
  const owner = await teamTrpc(fixture.owner.token);
  const logo = await image();
  await owner.team.setLogo.mutate({ image: logo });
  for (const invalid of [
    { ...logo, mimeType: 'text/plain' },
    { ...logo, fileName: '../data.db' },
    { ...logo, fileName: '00000000-0000-7000-8000-000000000000.svg' },
  ]) {
    await expect(owner.team.setLogo.mutate({ image: invalid })).rejects.toMatchObject({ data: { httpStatus: 400 } });
    expect(q.getUserState()?.coordinatorImage).toEqual(logo);
  }
});

it("lets the owner pick the team's color for everyone, and refuses members and colors off the palette", async () => {
  const member = await fixture.joinAs('Luis');
  const owner = await teamTrpc(fixture.owner.token), reader = await teamTrpc(member.token);
  expect((await reader.homeContext.query()).home.color).toBeNull();
  expect(await owner.setHomeColor.mutate({ color: '#4F7CF0' })).toEqual({ color: '#4f7cf0' });
  expect(q.getHome()?.color).toBe('#4f7cf0');
  expect((await reader.homeContext.query()).home.color).toBe('#4f7cf0');
  expect((await reader.team.me.query()).team.color).toBe('#4f7cf0');

  await expect(reader.setHomeColor.mutate({ color: '#e8664f' })).rejects.toMatchObject({ data: { httpStatus: 403 } });
  await expect(owner.setHomeColor.mutate({ color: '#123456' })).rejects.toMatchObject({ data: { httpStatus: 400 } });
  expect(q.getHome()?.color).toBe('#4f7cf0');

  await owner.setHomeColor.mutate({ color: null });
  expect((await reader.team.me.query()).team.color).toBeNull();
  expect(q.getHome()?.name).toBe('Acme');
});
