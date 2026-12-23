/**
 * Counts a screen view for the commissioner's Usage page. The server sets a long-lived first-party cookie
 * that tells one browser from another, and this keeps a copy in local storage in case the cookie is cleared.
 * What is sent: that id, the screen's address (such as bracket/playoff/16/odds), and the team this browser picked
 * or signed in as. Nothing else.
 */
const VID_KEY = 'wonk-vid';
const TOKEN_KEY = 'wonk-book-token';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function logVisit(screen: string, teamId: string | null): void {
  try {
    void fetch('/api/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'visit',
        payload: { vid: read(VID_KEY), screen: screen.slice(0, 60), teamId, token: read(TOKEN_KEY) },
      }),
      keepalive: true,
      cache: 'no-store',
    })
      .then((response) => response.json())
      .then((reply: { vid?: unknown }) => {
        if (typeof reply.vid === 'string') window.localStorage.setItem(VID_KEY, reply.vid);
      })
      .catch(() => undefined);
  } catch {
    // Counting is best effort. It never gets in the way.
  }
}
