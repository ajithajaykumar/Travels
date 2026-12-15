/** Turn any text into the server's slug format: lowercase a-z, 0-9 and single dashes (^[a-z0-9-]+$). */
export function toSlug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // drop accents: "Pondichéry" -> "pondichery"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/, '');
}

/**
 * Slug for a new record: what the admin typed (cleaned), else the name (cleaned).
 * Names with no Latin letters or digits (for example Tamil-only) get "<prefix>-<random>".
 */
export function slugFor(typed: string, name: string, prefix: string): string {
  const slug = toSlug(typed) || toSlug(name);
  return slug.length >= 2 ? slug : `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}
