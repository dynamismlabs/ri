import { buildExpandedSkillPrompt, discoverSkillCommands, reconcileSkillCommands, type RuntimeCommandInventory } from '@agentex/agent';
import { displaySkillReferences, parseSkillReferences } from '@/lib/agent-skills/parse-invocation';
import type { HarnessId } from '@/lib/harness/registry';
import { ExecutorError } from './errors';

/** Resolve selections on the runner's device, where the skill files live. */
export async function resolveSelectedSkills(message: string, options: {
  cwd: string;
  harness: HarnessId;
  skillDirs?: string[];
  inventory?: RuntimeCommandInventory | null;
  selectedSkillNames?: string[];
}): Promise<{ message: string; nativeCommand?: string }> {
  const chosen = options.selectedSkillNames && new Set(options.selectedSkillNames.map((name) => name.toLowerCase()));
  const references = parseSkillReferences(message).filter(({ name }) => !chosen || chosen.has(name.toLowerCase()));
  if (!references.length) return { message };

  const { commands } = await discoverSkillCommands({
    cwd: options.cwd,
    runtime: options.harness,
    skillDirs: options.skillDirs,
    includeInstalled: 'all',
  });
  const available = reconcileSkillCommands({ discovered: commands, inventory: options.inventory, provider: options.harness });
  const names = [...new Set(references.map(({ name }) => name.toLowerCase()))];
  const selected = names.map((name) => {
    const command = available.find((c) => c.name.toLowerCase() === name && c.userInvocable && c.available);
    if (!command) throw new ExecutorError('not_found', `The selected skill "${name}" is not available on the device running this chat. Choose an available skill and send again.`);
    return command;
  });

  // The selection is consumed here, keeping the rest of the request as input.
  let request = '';
  let cursor = 0;
  for (const reference of references) {
    request += message.slice(cursor, reference.from);
    cursor = reference.to;
  }
  request = (request + message.slice(cursor)).trim();

  // Agent SDK sessions load one native slash command per message. Multiple
  // selections use expanded instructions together, on every harness.
  if (selected.length === 1 && selected[0].execution.kind === 'provider-slash') {
    return { message: request, nativeCommand: selected[0].execution.commandText };
  }

  const prompts: string[] = [];
  for (const command of selected) {
    if (!command.sourcePath) throw new ExecutorError('unsupported', `The selected skill "${command.name}" has no readable instructions on this device.`);
    prompts.push(`Skill directory: ${command.sourcePath}\n${await buildExpandedSkillPrompt(command, { args: request })}`);
  }
  return { message: [
    'The user explicitly selected the following skills. Follow their instructions for this request. Resolve each skill\'s relative file paths from its skill directory.',
    ...prompts,
    'The original request follows:',
    displaySkillReferences(message),
  ].join('\n\n') };
}
