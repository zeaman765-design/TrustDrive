const URL_PATTERN = /(?:https?|wss?):\/\/[^\s'"`<>]+/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeRpcUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return '[invalid-rpc-url]';
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return '[invalid-rpc-url]';
  }

  if (!parsed.protocol || !parsed.host) {
    return '[invalid-rpc-url]';
  }

  const hasNonRootPath = parsed.pathname !== '/' && parsed.pathname !== '';
  const sanitizedPath = hasNonRootPath ? '/[redacted]' : '';
  const sanitizedQuery = parsed.search.length > 0 ? '?[redacted]' : '';

  return `${parsed.protocol}//${parsed.host}${sanitizedPath}${sanitizedQuery}`;
}

export function scrubSensitiveText(
  text: string,
  extraSecrets?: readonly (string | undefined)[]
): string {
  if (typeof text !== 'string' || text.length === 0) {
    return '';
  }

  let scrubbed = text.replace(URL_PATTERN, (matchedUrl) => sanitizeRpcUrl(matchedUrl));

  if (!extraSecrets || extraSecrets.length === 0) {
    return scrubbed;
  }

  const variants = new Set<string>();
  for (const secret of extraSecrets) {
    if (typeof secret !== 'string') {
      continue;
    }

    const trimmed = secret.trim();
    if (trimmed.length === 0 || /^0x$/i.test(trimmed)) {
      continue;
    }

    variants.add(trimmed);
    if (trimmed.length > 2 && /^0x/i.test(trimmed)) {
      variants.add(trimmed.slice(2));
    }
  }

  const sortedVariants = Array.from(variants).sort((a, b) => b.length - a.length);
  for (const variant of sortedVariants) {
    const pattern = new RegExp(escapeRegExp(variant), 'gi');
    scrubbed = scrubbed.replace(pattern, '[REDACTED]');
  }

  return scrubbed;
}

function extractSafeErrorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object' || !('code' in error)) {
    return undefined;
  }

  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string') {
    return undefined;
  }

  return /^[A-Za-z0-9_]+$/.test(code) ? code : undefined;
}

function extractRawErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'string') {
    return error;
  }

  if (error !== null && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    if (typeof record.message === 'string') {
      return record.message;
    }
    if (typeof record.shortMessage === 'string') {
      return record.shortMessage;
    }
    if (typeof record.reason === 'string') {
      return record.reason;
    }
  }

  return '';
}

export function sanitizeBlockchainError(
  error: unknown,
  contextMessage: string,
  extraSecrets?: readonly (string | undefined)[]
): Error {
  const safeCode = extractSafeErrorCode(error);
  const scrubbedContext = scrubSensitiveText(contextMessage, extraSecrets).trim();
  const scrubbedDetail = scrubSensitiveText(extractRawErrorMessage(error), extraSecrets).trim();

  const header = safeCode ? `${scrubbedContext} [${safeCode}]` : scrubbedContext;
  const message =
    scrubbedDetail.length > 0 && scrubbedDetail !== scrubbedContext
      ? `${header}: ${scrubbedDetail}`
      : header;

  const sanitized = new Error(message);
  if (safeCode !== undefined) {
    (sanitized as Error & { code?: string }).code = safeCode;
  }

  return sanitized;
}
