/** Explicit skill selections survive drafts, queues and delivery as markers. */
export interface SkillReference {
  from: number;
  to: number;
  name: string;
}

export function skillMarker(name: string): string {
  return `[[skill:${name}]]`;
}

export function parseSkillReferences(text: string): SkillReference[] {
  return Array.from(text.matchAll(/\[\[skill:([a-z0-9][a-z0-9._:-]*)\]\]/gi), (match) => ({
    from: match.index,
    to: match.index + match[0].length,
    name: match[1]!,
  }));
}

/** Display and copy a selection as its familiar slash name. */
export function displaySkillReferences(text: string): string {
  return text.replace(/\[\[skill:([a-z0-9][a-z0-9._:-]*)\]\]/gi, '/$1');
}

/** Legacy typed native commands still count at the start of a message. */
export function parseSlashInvocation(text: string): string | null {
  return /^\s*\/([a-z0-9][a-z0-9._:-]*)(?=\s|$)/i.exec(text)?.[1]?.toLowerCase() ?? null;
}

/** One usage per chosen skill, including an existing leading native command. */
export function invokedSkillNames(text: string): string[] {
  const leading = parseSlashInvocation(text);
  return [...new Set([
    ...parseSkillReferences(text).map(({ name }) => name.toLowerCase()),
    ...(leading ? [leading] : []),
  ])];
}
