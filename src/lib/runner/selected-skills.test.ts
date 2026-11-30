import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkillCommandDescriptor } from '@agentex/agent';
import type { HarnessId } from '@/lib/harness/registry';
import { resolveSelectedSkills } from './selected-skills';

const discover = vi.hoisted(() => vi.fn());
vi.mock('@agentex/agent', async (importOriginal) => ({
  ...await importOriginal<typeof import('@agentex/agent')>(),
  discoverSkillCommands: discover,
}));

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ri-selected-skills-'));
  for (const name of ['review', 'ship']) {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} the work\n---\n${name} instructions for $ARGUMENTS. Read references/check.md.`);
  }
  discover.mockReset().mockImplementation(async ({ runtime }: { runtime: string }) => ({
    commands: ['review', 'ship'].map((name): SkillCommandDescriptor => ({
      id: name, name, description: `${name} the work`, source: 'configured',
      sourcePath: path.join(root, name), userInvocable: true, available: true,
      execution: runtime === 'claude'
        ? { kind: 'provider-slash', provider: runtime, commandText: `/${name}` }
        : { kind: 'expanded-prompt', provider: runtime },
    })), diagnostics: [],
  }));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('selected skill delivery', () => {
  it('does not activate example markers introduced by attached content', async () => {
    const message = 'Attached example: [[skill:review]]';
    expect(await resolveSelectedSkills(message, { cwd: root, harness: 'claude', selectedSkillNames: [] })).toEqual({ message });
    expect(discover).not.toHaveBeenCalled();
    const prepared = await resolveSelectedSkills('[[skill:review]] Attached example: [[skill:ship]]', {
      cwd: root, harness: 'claude', selectedSkillNames: ['review'],
    });
    expect(prepared.nativeCommand).toBe('/review');
    expect(prepared.message).toContain('[[skill:ship]]');
  });

  it('leaves ordinary slash text alone without discovering skills', async () => {
    const message = 'inspect /review and /tmp/file or https://example.com/review';
    expect(await resolveSelectedSkills(message, { cwd: root, harness: 'claude' })).toEqual({ message });
    expect(discover).not.toHaveBeenCalled();
  });

  it('prepares one native command and consumes its selection in place', async () => {
    expect(await resolveSelectedSkills('[[skill:review]] inspect the diff', { cwd: root, harness: 'claude', skillDirs: [root] }))
      .toEqual({ message: 'inspect the diff', nativeCommand: '/review' });
    expect(discover).toHaveBeenCalledWith({ cwd: root, runtime: 'claude', skillDirs: [root], includeInstalled: 'all' });
  });

  it.each<HarnessId>(['codex', 'cursor', 'opencode', 'antigravity'])('loads the selected instructions for %s', async (harness) => {
    const prepared = await resolveSelectedSkills('please [[skill:review]] inspect the diff', { cwd: root, harness });
    expect(prepared.nativeCommand).toBeUndefined();
    expect(prepared.message).toContain('review instructions for please  inspect the diff.');
    expect(prepared.message).toContain(`Skill directory: ${path.join(root, 'review')}`);
    expect(prepared.message).toContain('please /review inspect the diff');
    expect(prepared.message).not.toContain('[[skill:');
  });

  it('loads every selected skill together, including multiple Claude skills', async () => {
    const prepared = await resolveSelectedSkills('[[skill:review]] then [[skill:ship]] and [[skill:Review]]', { cwd: root, harness: 'claude' });
    expect(prepared.nativeCommand).toBeUndefined();
    expect(prepared.message.match(/Skill: review/g)).toHaveLength(1);
    expect(prepared.message.match(/Skill: ship/g)).toHaveLength(1);
    expect(prepared.message).toContain('review instructions');
    expect(prepared.message).toContain('ship instructions');
  });

  it('reports a missing or unavailable selection instead of sending an inert name', async () => {
    await expect(resolveSelectedSkills('[[skill:missing]] inspect', { cwd: root, harness: 'codex' })).rejects.toMatchObject({ code: 'not_found' });
    await expect(resolveSelectedSkills('[[skill:review]] inspect', { cwd: root, harness: 'claude', inventory: {
      provider: 'claude', skills: ['ship'], slashCommands: [], source: 'provider-init',
    } })).rejects.toMatchObject({ code: 'not_found' });
  });
});
