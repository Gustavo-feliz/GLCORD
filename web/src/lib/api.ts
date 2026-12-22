export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let onSignedOut = () => {};
export const whenSignedOut = (fn: () => void) => void (onSignedOut = fn);

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isBlob = body instanceof Blob;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: body === undefined || isBlob ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : isBlob ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor.');
  }
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (response.ok) return data as T;
  if (response.status === 401 && !url.startsWith('/api/auth/')) onSignedOut();
  throw new ApiError(response.status, data.error ?? 'O servidor não respondeu direito. Tente de novo.');
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Algo deu errado.');
