import { inDesktopApp } from '../game/displayMode';
import { serverAddress } from '../net/client';

/**
 * Arcade: the web game opened from a website's arcade cabinet, in an iframe or a tab, with
 * `?arcade=1&server=<address>&invite=<code>`. It plays that one server's songs and nothing else: no
 * songs of the player's own (no adding, importing, dropping or editing), no parties, no other server,
 * and the player is a guest who only picks a nickname (no identity backup asked for, no signing out
 * or forgetting the server, which would only strand them). The leaderboards are the server's.
 *
 * The page remembers it (the browser keeps an embedded page's storage apart for each website that
 * embeds it), so a reload or a later visit stays in the arcade; `?arcade=0` leaves it. The desktop app
 * is never an arcade.
 */
const KEY = 'soundwave.arcade';

export interface Arcade {
  /** The server the arcade plays on. */
  server: string;
}

/** Reads the arcade from the page's address, or what this page remembered of it. */
export function readArcade(
  href: string,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  desktop: boolean,
): Arcade | null {
  if (desktop) return null;
  const params = new URL(href).searchParams;
  const asked = params.get('arcade');
  try {
    if (asked === '0') {
      storage?.removeItem(KEY);
      return null;
    }
    if (asked === '1' && params.get('server')) {
      const server = serverAddress(params.get('server')!);
      storage?.setItem(KEY, server);
      return { server };
    }
    const kept = storage?.getItem(KEY);
    return kept ? { server: serverAddress(kept) } : null;
  } catch {
    // A server address the game refuses (plain http outside a local network), or storage that is off.
    return null;
  }
}

function storage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

/** This page's arcade, read once as the game starts (before the address loses its invite), or null. */
export const ARCADE: Arcade | null = typeof location === 'undefined' ? null : readArcade(location.href, storage(), inDesktopApp());
