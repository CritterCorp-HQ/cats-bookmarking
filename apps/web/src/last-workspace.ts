/** The collection last opened, remembered per browser: `/` and the bookmarklet popup start there. */
const LAST_WORKSPACE_KEY = "app.lastWorkspace";

export function readLastWorkspace(): string | null {
  try {
    return localStorage.getItem(LAST_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

export function rememberWorkspace(id: string) {
  try {
    localStorage.setItem(LAST_WORKSPACE_KEY, id);
  } catch {
    // Not essential: the workspace list is always one click away.
  }
}
