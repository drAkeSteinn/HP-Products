import 'server-only';
import type { ChatMessage } from '@/lib/llm-providers';

/**
 * Chat completion via the integrated Z.ai SDK (server-side only).
 * This module is isolated so the SDK never reaches client bundles.
 */
export async function chatWithZai(messages: ChatMessage[]): Promise<string> {
  const { default: ZAI } = await import('z-ai-web-dev-sdk');
  const zai = await ZAI.create();
  const completion = await zai.chat.completions.create({
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    thinking: { type: 'disabled' },
  });
  const content = completion.choices?.[0]?.message?.content;
  if (!content) throw new Error('El modelo Z.ai no devolvió contenido');
  return content;
}
