import { NextRequest, NextResponse } from 'next/server';
import { listModels } from '@/lib/llm-providers';
import { loadConfig } from '@/lib/app-config';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const config = await loadConfig();

    const provider = body.provider || config.llmProvider;
    const baseUrl = body.baseUrl || config.llmBaseUrl || undefined;
    const apiKey = body.apiKey || config.llmApiKey || undefined;

    const models = await listModels({ provider, baseUrl, apiKey });

    return NextResponse.json({ success: true, models });
  } catch (error) {
    console.error('Error listing LLM models:', error);
    const message = error instanceof Error ? error.message : 'Error al consultar los modelos';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
