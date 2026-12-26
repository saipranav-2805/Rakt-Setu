export function newIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Returns the same key while the content is unchanged, so a double tap or a retry after a timeout
 * is recognised as the same request. Changed content gets a new key.
 */
export function createIdempotencyKeeper(): (content: unknown) => string {
  let current: { content: string; key: string } | null = null;
  return (content) => {
    const serialized = JSON.stringify(content);
    if (current?.content !== serialized) current = { content: serialized, key: newIdempotencyKey() };
    return current.key;
  };
}
