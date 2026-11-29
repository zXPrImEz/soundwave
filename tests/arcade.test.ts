import { afterEach, describe, expect, it } from 'vitest';
import { readArcade } from '../src/app/arcade';
import { chooseSaveTarget } from '../src/storage/share';

/** A page's storage, as localStorage has it. */
function memory(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const GAME = 'https://soundwave.example.com/';

describe('the arcade', () => {
  it('starts from the address and is remembered by the page, until ?arcade=0', () => {
    const store = memory();
    expect(readArcade(`${GAME}?arcade=1&server=https://play.example.com/&invite=abc`, store, false)).toEqual({
      server: 'https://play.example.com',
    });
    // A reload, the invite gone from the address: still the arcade, on the same server.
    expect(readArcade(GAME, store, false)).toEqual({ server: 'https://play.example.com' });
    expect(readArcade(`${GAME}?arcade=0`, store, false)).toBeNull();
    expect(readArcade(GAME, store, false)).toBeNull();
  });

  it('is never the desktop app, nor a page without a server, nor one on plain http outside a local network', () => {
    const store = memory();
    expect(readArcade(`${GAME}?arcade=1&server=https://play.example.com`, store, true)).toBeNull();
    expect(readArcade(`${GAME}?arcade=1`, store, false)).toBeNull();
    expect(readArcade(`${GAME}?arcade=1&server=http://play.example.com`, store, false)).toBeNull();
    expect(store.data.size).toBe(0);
    // A local server for trying it out is fine.
    expect(readArcade(`${GAME}?arcade=1&server=http://localhost:7420`, store, false)).toEqual({ server: 'http://localhost:7420' });
  });

  it('works without storage (a browser that keeps none for embedded pages)', () => {
    expect(readArcade(`${GAME}?arcade=1&server=https://play.example.com`, null, false)).toEqual({ server: 'https://play.example.com' });
    expect(readArcade(GAME, null, false)).toBeNull();
  });
});

describe('saving a file', () => {
  const g = globalThis as { window?: unknown };
  afterEach(() => delete g.window);

  it('downloads it when the page may not open the save dialog (embedded on another website)', async () => {
    g.window = {
      showSaveFilePicker: async () => {
        throw new DOMException("Cross origin sub frames aren't allowed to show a file picker.", 'SecurityError');
      },
    };
    const target = await chooseSaveTarget('song.soundwave', 'song');
    expect(target).not.toBeNull();
    // The download way gathers the pieces and hands them over at the end.
    await target!.write(new Blob(['x']));
    await target!.abort();
  });

  it('still stops when the player closes the dialog', async () => {
    g.window = {
      showSaveFilePicker: async () => {
        throw new DOMException('The user aborted a request.', 'AbortError');
      },
    };
    expect(await chooseSaveTarget('song.soundwave', 'song')).toBeNull();
  });
});
