import { describe, expect, it } from 'vitest';
import { displaySkillReferences, invokedSkillNames, parseSkillReferences, parseSlashInvocation, skillMarker } from './parse-invocation';

describe('explicit skill selections', () => {
  it('preserves selection names and offsets independently of slash text', () => {
    const text = `Use ${skillMarker('review')} then\n${skillMarker('plugin:ship')} on /review`;
    const refs = parseSkillReferences(text);
    expect(refs.map(({ name }) => name)).toEqual(['review', 'plugin:ship']);
    expect(refs.map(({ from, to }) => text.slice(from, to))).toEqual(refs.map(({ name }) => skillMarker(name)));
    expect(displaySkillReferences(text)).toBe('Use /review then\n/plugin:ship on /review');
  });

  it('counts each selected skill once, ignoring ordinary inline paths and names', () => {
    expect(invokedSkillNames('use [[skill:review]] [[skill:Review]] [[skill:ship]] on /review /tmp/file')).toEqual(['review', 'ship']);
    expect(invokedSkillNames('use /review or /tmp/file')).toEqual([]);
  });

  it('preserves malformed references and ordinary slash text', () => {
    const text = '[[skill:]] [[skill:/tmp/file]] https://example.com/review src/review /review';
    expect(parseSkillReferences(text)).toEqual([]);
    expect(displaySkillReferences(text)).toBe(text);
  });
});

describe('legacy leading native commands', () => {
  it.each(['ship', 'geo-audit', 'plugin:skill', 'apps.web', 'spec_workflow'])('recognizes /%s', (name) => {
    expect(parseSlashInvocation(`  /${name} arguments\n`)).toBe(name);
  });

  it('lowercases and counts a leading native command with explicit selections', () => {
    expect(invokedSkillNames('/Ship with [[skill:review]]')).toEqual(['review', 'ship']);
  });

  it.each(['/Users/me/notes.md', '/tmp/x', 'please run /ship', '/', '/ ship', '/-ship', 'ordinary text'])('does not parse %s as a native command', (text) => {
    expect(parseSlashInvocation(text)).toBeNull();
  });
});
