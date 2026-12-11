/**
 * Robust fetch helper for API calls.
 * - Detects network failures and returns a clear, user-friendly message.
 * - Detects non-JSON responses (e.g. HTML error pages from the gateway when
 *   the server is down) instead of crashing with
 *   "Unexpected token '<' / DocumentType ... is not valid JSON".
 * - Surfaces server-provided error messages when present.
 */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function cleanHtmlSnippet(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

export async function apiFetch<T = any>(
  url: string,
  init?: RequestInit
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(
      'No se pudo conectar con el servidor. Recarga la página e inténtalo de nuevo.'
    );
  }

  const contentType = res.headers.get('content-type') || '';

  if (!contentType.includes('application/json')) {
    const text = await res.text().catch(() => '');
    const snippet = cleanHtmlSnippet(text);
    throw new ApiError(
      snippet
        ? `El servidor no respondió con datos válidos (${res.status}). ${snippet}`
        : `El servidor no está disponible (${res.status}).`,
      res.status
    );
  }

  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (data === null) {
    throw new ApiError('El servidor devolvió una respuesta inválida.', res.status);
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `Error del servidor (${res.status}).`, res.status);
  }
  return data;
}
