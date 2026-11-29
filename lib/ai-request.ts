import type { ChatMessage, ContentBlock } from './ai';
import {
  composeInfusionSystem,
  IDSA_FOLLOWUP_ADDENDUM,
  IDSA_SYSTEM_PROMPT,
  SUMMARIZATION_PROMPT,
} from './ai-prompts';
import type { Depth } from './copilot/types';

export const PROMPT_IDS = ['infusion-qa', 'guideline-summary', 'idsa', 'idsa-followup'] as const;
export type PromptId = (typeof PROMPT_IDS)[number];

const MAX_LOOKUP_CHARS = 50_000;
const MAX_MESSAGES = 32;
const MAX_TEXT_CHARS = 100_000;
const MAX_BLOCKS = 12;
const MAX_INLINE_CHARS = 8_000_000;

export function rejectsClientSystem(body: unknown): boolean {
  return !!body && typeof body === 'object' && Object.hasOwn(body, 'system');
}

function isDepth(value: unknown): value is Depth {
  return value === 'quick' || value === 'thorough';
}

/**
 * The model instruction is chosen here. Callers send a prompt id, never the instruction text.
 * Infusion lookup text is appended after the fixed prompt and is length-limited.
 */
export function resolveServerSystemPrompt(input: {
  promptId?: unknown;
  depth?: unknown;
  lookupContext?: unknown;
}): { ok: true; system: string } | { ok: false; error: string } {
  const { promptId } = input;
  if (promptId === 'guideline-summary') return { ok: true, system: SUMMARIZATION_PROMPT };
  if (promptId === 'idsa') return { ok: true, system: IDSA_SYSTEM_PROMPT };
  if (promptId === 'idsa-followup') {
    return { ok: true, system: `${IDSA_SYSTEM_PROMPT}\n\n${IDSA_FOLLOWUP_ADDENDUM}` };
  }
  if (promptId === 'infusion-qa') {
    const depth: Depth = isDepth(input.depth) ? input.depth : 'thorough';
    const lookup = typeof input.lookupContext === 'string' ? input.lookupContext : '';
    if (lookup.length > MAX_LOOKUP_CHARS) {
      return { ok: false, error: 'Lookup context is too long.' };
    }
    return { ok: true, system: composeInfusionSystem(depth, lookup) };
  }
  return { ok: false, error: 'Unknown prompt.' };
}

function isBlock(value: unknown): value is ContentBlock {
  if (!value || typeof value !== 'object') return false;
  const block = value as ContentBlock;
  if (block.type === 'text') return typeof block.text === 'string' && block.text.length <= MAX_TEXT_CHARS;
  if (block.type === 'image' || block.type === 'document') {
    const source = block.source;
    return (
      !!source &&
      source.type === 'base64' &&
      typeof source.media_type === 'string' &&
      source.media_type.length <= 200 &&
      typeof source.data === 'string' &&
      source.data.length <= MAX_INLINE_CHARS
    );
  }
  return false;
}

/** Accept only user and assistant turns. A client cannot smuggle a system role. */
export function parseChatMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) return null;
  const messages: ChatMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (role !== 'user' && role !== 'assistant') return null;
    if (typeof content === 'string') {
      if (content.length > MAX_TEXT_CHARS) return null;
      messages.push({ role, content });
      continue;
    }
    if (!Array.isArray(content) || content.length === 0 || content.length > MAX_BLOCKS) return null;
    if (!content.every(isBlock)) return null;
    messages.push({ role, content });
  }
  return messages;
}
