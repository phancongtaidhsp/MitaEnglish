const AUTH_PAGES = /^\/(login|register)(?:[/?#]|$)/;

function hasControlOrBackslash(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f || c === 0x5c) return true;
  }
  return false;
}

/** Returns `next` unchanged when it is a safe same-site path, otherwise "/". */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";
  if (hasControlOrBackslash(next)) return "/";
  if (AUTH_PAGES.test(next)) return "/";
  return next;
}
