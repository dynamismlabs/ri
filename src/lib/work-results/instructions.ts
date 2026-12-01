import { signedCliCommand } from '@/lib/utils/signed-cli-command';
import { getWorkResultCapabilities } from './capabilities';
import { resolveServerPort } from '@/lib/coordinator/harness-surface';
import { readAuthConfig } from '@/lib/auth/config-file';
import { SESSION_CREDENTIAL_HEADER, sessionCredential } from '@/lib/actions/session-credential';
import type { McpServerConfig } from '@agentex/agent';
import { APP_GUIDANCE_OPEN, USER_MESSAGE_FOLLOWS } from './guidance-markers';

/** A login shell keeps the server's pinned launcher, connected devices use their own CLI. */
export function handoffCliCommand(): string { return signedCliCommand(); }

/** Deliberate reporting, never automatic turn classification. Rides every producing turn. */
export function workResultSessionInstructions(cliCommand = handoffCliCommand()): string {
  if (!getWorkResultCapabilities().handoffsEnabled) return '';
  return [
    '# Handing off finished work',
    'When you finish work the person will check, use or decide on (a change, something you built, findings they asked for), hand it off before you end the turn: call get_handoff_context, then report_result, then end with a short plain-English final message. The handoff shows under that message, so don\'t repeat it there. Progress, questions, discussion and small confirmations stay ordinary chat. A handoff doesn\'t merge, ship or complete anything.',
    `Use the get_handoff_context MCP tool when attached, or run ${cliCommand} agent get_handoff_context.`,
  ].join('\n\n');
}

/** The method, loaded only at the handoff boundary. */
export function builtInHandoffInstructions(cliCommand = handoffCliCommand()): string {
  const capabilities = getWorkResultCapabilities();
  if (!capabilities.handoffsEnabled) return '';
  return [
    '# Handing off finished work',
    'The person reviews many chats. Your handoff is how they check this one quickly, so spend your effort making their check cheap: their time is scarce, yours is not. It appears under your final message. Your final message is the plain-English summary, and the handoff carries the rest, so keep the message short and don\'t repeat the handoff in it.',
    [
      'Call report_result with:',
      '- title: one plain line saying what changed or what you found, in the person\'s terms. No IDs, branch names or file names.',
      '- body: two to five plain sentences: what changed for them, what it means, and anything they must decide. Write for someone who hasn\'t followed the work. Technical detail goes in details.',
      `- try_it: where they can use it now, best first. If it runs, run it. Start the app and give its local address (http://localhost:<port>/<page>, the exact page to look at). When the \`beamd\` command is installed, also share the port with \`beamd open <port> --as <short-name> -d --json\` and add the https link it returns, which opens on any device. Add the staging or live link when the work is deployed. Check that each link loads before you hand off.`,
      `- attachments: screenshots of anything visual, the way the person will see it (desktop, and phone width when it matters). Capture them yourself. browser_read with mode screenshot returns an uploaded record, but the agent browser can't open local addresses, so screenshot a local app through its beamd link or your own browser tooling, then upload the file with ${cliCommand} attachment upload <path>. Include returned records unchanged. Never put a local file path in attachments or links.`,
      '- steps: two to four checks only the person can make, each with what they should see: {"step":"Open a task and set Repeat to Weekly","expect":"Next: Mon Dec 1 appears under the date"}. Leave out what you already verified.',
      '- checked: what you verified yourself, concretely: "Ran it and clicked through at desktop and phone width", "All 214 tests pass".',
      '- not_checked: what you couldn\'t verify. Be honest. It tells them where to look.',
      '- next_step: the one thing you\'ll do when they say go, as {"label":"Merge PR #80","message":"Looks good. Merge PR #80."}. The label is the button and the message is sent to this chat as their reply. Leave it out when nothing comes next.',
      '- details: Markdown for the technical record: branch, commits, files, test counts, IDs.',
      '- links: other references such as the PR, a document or a dashboard, as {"kind":"url","label":"PR #80","url":"https://..."}. A preview link {"kind":"preview","label":"Preview","preview_target_id":"..."} references an existing Ri preview. Never invent one.',
      '- request_id: a stable retry key. Retry unchanged intent with the same request_id.',
    ].join('\n'),
    'Findings, an audit or research take the same shape. The title and body give the verdict, steps say how to confirm the claims that matter, and details hold the evidence. Attach a long report as a file rather than pasting it into details.',
    'When the work changes after a handoff, hand off again with supersedes_id set to the earlier handoff. The earlier one folds to a line in the chat. Don\'t hand off progress, questions or small confirmations.',
    `Invoke ${cliCommand} agent report_result --input '<JSON object>', or --input @<json-file>, or use the results MCP when attached, with the same action names. get_result and list_results read saved handoffs. Saving a handoff doesn\'t accept, merge, ship or complete anything. When another agent already reviewed the work, record that review in independent_review with honest provenance.`,
    capabilities.aiReviewEnabled
      ? `Only when the person asks for an independent review, use request_result_review (request_id, result_id, optional focus/harness/model/variant/effort). report_result_review records assigned or already completed review evidence. The CLI invocation is ${cliCommand} agent <action> --input '<JSON object>' or --input @<json-file>. Reviewers inspect the original request and the actual work, report concrete findings and limits, and may find no actionable issues. AI review never accepts, completes, merges, publishes or repairs work.`
      : '',
  ].filter(Boolean).join('\n\n');
}

/**
 * Current guidance rides the harness message too, including cached/resumed
 * sessions. `extra` adds other current rules to the same block, such as the
 * status line rule (src/lib/sessions/turn-status-instructions.ts).
 */
export function withWorkResultSessionInstructions(message: string, surfaceKind: string | null, extra: readonly string[] = []): string {
  if (surfaceKind === 'result_review') return message;
  const guidance = [workResultSessionInstructions(), ...extra].filter(Boolean).join('\n\n');
  return guidance ? `${APP_GUIDANCE_OPEN}\n${guidance}\n${USER_MESSAGE_FOLLOWS}\n${message}` : message;
}

export function workResultsMcpServer(sessionId: string, port = resolveServerPort()): McpServerConfig | null {
  const token = readAuthConfig()?.localToken;
  if (!token) return null;
  const credential = sessionCredential(sessionId, token);
  return {
    name: 'results',
    type: 'http',
    url: `http://localhost:${port}/api/home/results/mcp`,
    headers: { Authorization: `Bearer ${token}`, ...(credential ? { [SESSION_CREDENTIAL_HEADER]: credential } : {}) },
  };
}
