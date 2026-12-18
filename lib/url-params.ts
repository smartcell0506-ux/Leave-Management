/**
 * Safely extracts a single trimmed string query parameter from Next.js Server Component `searchParams`.
 */
export function pickSearchParam(
  value: string | string[] | undefined
): string {
  if (Array.isArray(value)) {
    return (value[0] ?? '').trim();
  }
  return typeof value === 'string' ? value.trim() : '';
}
