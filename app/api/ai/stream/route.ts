import { runAIStream, type StreamEvent } from '@/lib/ai-server';
import { guardAiRequest } from '@/lib/access-control';
import { parseChatMessages, rejectsClientSystem, resolveServerSystemPrompt } from '@/lib/ai-request';

// Node runtime (the Gemini SDK needs Node APIs) and a generous duration so long
// consult briefs (HIGH thinking + Google Search grounding) can stream fully.
export const runtime = 'nodejs';
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const guard = guardAiRequest(req);
  if (!guard.ok) {
    return Response.json({ error: guard.error }, { status: guard.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  if (rejectsClientSystem(body)) {
    return Response.json({ error: 'The system prompt is set on the server.' }, { status: 400 });
  }

  const record = (body ?? {}) as {
    promptId?: unknown;
    messages?: unknown;
    webSearch?: unknown;
    thinkingLevel?: unknown;
    depth?: unknown;
    lookupContext?: unknown;
  };
  const messages = parseChatMessages(record.messages);
  if (!messages) {
    return Response.json({ error: 'Expected a prompt id and a list of user or assistant messages.' }, { status: 400 });
  }
  const resolved = resolveServerSystemPrompt(record);
  if (!resolved.ok) {
    return Response.json({ error: resolved.error }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: StreamEvent) =>
        controller.enqueue(encoder.encode(JSON.stringify(e) + '\n'));
      try {
        await runAIStream({
          system: resolved.system,
          messages,
          webSearch: !!record.webSearch,
          // Anything but 'low' / 'high' falls back to the server default (high).
          thinkingLevel: record.thinkingLevel === 'low' || record.thinkingLevel === 'high' ? record.thinkingLevel : undefined,
          onEvent: send,
        });
        send({ type: 'done' });
      } catch (err: any) {
        console.error('AI stream route error:', err);
        send({ type: 'error', message: err?.message || 'AI request failed' });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
