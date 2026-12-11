/**
 * LLM provider registry.
 * All providers speak the OpenAI-compatible `/chat/completions` protocol,
 * so a single client implementation works for every one of them.
 */

export type LLMProviderId = 'zai' | 'openai' | 'grok' | 'ollama' | 'lmstudio' | 'llamacpp';

export interface LLMProviderDef {
  id: LLMProviderId;
  name: string;
  description: string;
  baseUrl: string;          // default API base URL
  needsApiKey: boolean;
  supportsModelListing: boolean;
  local: boolean;
  urlHint: string;          // explains what the API URL is used for
}

export const LLM_PROVIDERS: LLMProviderDef[] = [
  {
    id: 'zai',
    name: 'Z.ai (integrado)',
    description: 'Modelo GLM vía SDK integrado — no requiere URL, API Key ni modelo',
    baseUrl: '',
    needsApiKey: false,
    supportsModelListing: false,
    local: false,
    urlHint: 'Este proveedor usa el SDK integrado de la app: no necesita URL ni API Key.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'API oficial de OpenAI (GPT-4o, GPT-4.1, etc.)',
    baseUrl: 'https://api.openai.com/v1',
    needsApiKey: true,
    supportsModelListing: true,
    local: false,
    urlHint: 'SÍ usa URL de API: https://api.openai.com/v1 — se conecta a {URL}/chat/completions con tu API Key (sk-...).',
  },
  {
    id: 'grok',
    name: 'xAI (Grok)',
    description: 'API de Grok de xAI (compatible con OpenAI)',
    baseUrl: 'https://api.x.ai/v1',
    needsApiKey: true,
    supportsModelListing: true,
    local: false,
    urlHint: 'SÍ usa URL de API: https://api.x.ai/v1 — protocolo OpenAI-compatible con tu API Key de xAI.',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    description: 'Modelos locales con Ollama (http://localhost:11434)',
    baseUrl: 'http://localhost:11434/v1',
    needsApiKey: false,
    supportsModelListing: true,
    local: true,
    urlHint: 'Usa la URL local de tu servidor Ollama (por defecto http://localhost:11434/v1). Sin API Key.',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    description: 'Servidor local de LM Studio (http://localhost:1234)',
    baseUrl: 'http://localhost:1234/v1',
    needsApiKey: false,
    supportsModelListing: true,
    local: true,
    urlHint: 'Usa la URL local del servidor de LM Studio (por defecto http://localhost:1234/v1). Sin API Key.',
  },
  {
    id: 'llamacpp',
    name: 'llama.cpp',
    description: 'Servidor llama.cpp compatible con OpenAI (puerto personalizado)',
    baseUrl: 'http://localhost:8080/v1',
    needsApiKey: false,
    supportsModelListing: false,
    local: true,
    urlHint: 'Usa la URL del servidor llama.cpp con el puerto que hayas configurado (por defecto http://localhost:8080/v1).',
  },
];

export function getProviderDef(id: string): LLMProviderDef | undefined {
  return LLM_PROVIDERS.find((p) => p.id === id);
}

export interface LLMConfig {
  provider: LLMProviderId;
  baseUrl?: string;   // custom override (mainly for llama.cpp)
  apiKey?: string;
  model: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Send a chat completion request to the configured provider.
 * All non-Z.ai providers use the OpenAI-compatible protocol.
 * (Z.ai is handled server-side via zai-chat.ts — never imported here.)
 */
export async function chatCompletion(
  config: LLMConfig,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number; jsonMode?: boolean } = {}
): Promise<string> {
  const def = getProviderDef(config.provider);
  if (!def) throw new Error(`Proveedor LLM no válido: ${config.provider}`);

  const baseUrl = (config.baseUrl?.trim() || def.baseUrl).replace(/\/+$/, '');
  if (def.needsApiKey && !config.apiKey?.trim()) {
    throw new Error(`El proveedor ${def.name} requiere una API Key`);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey?.trim()) {
    headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
  }

  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: options.temperature ?? 0.1,
    max_tokens: options.maxTokens ?? 4096,
    stream: false,
  };
  if (options.jsonMode) {
    body['response_format'] = { type: 'json_object' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 180000); // 3 min for slow local models

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Error del proveedor ${def.name} (${res.status}): ${errText.slice(0, 300)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error('El modelo no devolvió contenido');
    return content;
  } finally {
    clearTimeout(timeout);
  }
}


/**
 * List available models from the provider.
 * Ollama uses /api/tags, the rest use /models.
 */
export async function listModels(config: Pick<LLMConfig, 'provider' | 'baseUrl' | 'apiKey'>): Promise<string[]> {
  const def = getProviderDef(config.provider);
  if (!def) throw new Error(`Proveedor LLM no válido: ${config.provider}`);

  const baseUrl = (config.baseUrl?.trim() || def.baseUrl).replace(/\/+$/, '');

  if (def.id === 'ollama') {
    // Ollama native endpoint: http://host:11434/api/tags
    const nativeBase = baseUrl.replace(/\/v1$/, '');
    const res = await fetch(`${nativeBase}/api/tags`);
    if (!res.ok) throw new Error(`No se pudo consultar Ollama (${res.status})`);
    const data = await res.json();
    return (data.models || []).map((m: { name: string }) => m.name);
  }

  const headers: Record<string, string> = {};
  if (config.apiKey?.trim()) {
    headers['Authorization'] = `Bearer ${config.apiKey.trim()}`;
  }

  const res = await fetch(`${baseUrl}/models`, { headers });
  if (!res.ok) throw new Error(`No se pudo consultar los modelos de ${def.name} (${res.status})`);
  const data = await res.json();
  const models = data?.data || data?.models || [];
  return models.map((m: { id?: string; name?: string }) => m.id || m.name).filter(Boolean);
}
