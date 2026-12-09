/** Longest selected text the bookmarklet passes on as a note (it travels in the address). */
export const MAX_BOOKMARKLET_NOTE_LENGTH = 1000;

/** Path of the popup the bookmarklet opens; installed bookmarklets point at it, so it never changes (ADR 0109). */
export const BOOKMARKLET_SAVE_PATH = "/save";

/**
 * The bookmarklet for the instance at `origin`: opens `<origin>/save` in a small window with the
 * page's address, title and selected text in the query. The window is on the app's own origin, so
 * saving uses the normal session and CSRF rules (ADR 0026); nothing is injected into the page.
 * No `%` and no line breaks in the code, so browsers keep it unchanged as a bookmark address.
 */
export function buildBookmarklet(origin: string): string {
  const code = [
    "(function(){",
    `var s=String(getSelection()||"").trim().slice(0,${MAX_BOOKMARKLET_NOTE_LENGTH});`,
    `var q="?url="+encodeURIComponent(location.href)+"&title="+encodeURIComponent(document.title)+"&note="+encodeURIComponent(s);`,
    `window.open(${JSON.stringify(origin + BOOKMARKLET_SAVE_PATH)}+q,"cats","popup,width=520,height=700,noopener");`,
    "})()",
  ].join("");
  return `javascript:${code}`;
}
