import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { Chart } from '../../src/chart/types';
import { GameSession } from '../../src/game/GameSession';
import { ReplayRecorder } from '../../src/game/replay';
import type { PublicBoards, ServerInfo } from '../../src/net/protocol.ts';
import { writeSoundwave } from '../../src/storage/soundwaveFile.ts';
import { startServer, type RunningServer } from '../src/app.ts';
import { DEFAULTS, type Config } from '../src/config.ts';
import { Store } from '../src/db.ts';
import { players } from './identity.ts';

/** A server run for a website's arcade: the owner's songs only, their leaderboards readable by anyone. */
let server: RunningServer;
let store: Store;
const start = async (over: Partial<Config> = {}) => {
  store = new Store(':memory:');
  server = await startServer({ ...DEFAULTS, port: 0, host: '127.0.0.1', mode: 'public', dataDir: ':memory:', ...over }, store, () => {});
};
afterEach(async () => {
  if (!store?.db.isOpen) return;
  await server.close();
  store.close();
});
const api = async <T>(method: string, path: string, body?: unknown, token?: string) => {
  const raw = body instanceof Uint8Array;
  const res = await fetch(server.url + path, {
    method,
    headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as T };
};
const signUp = (name: string, extra = {}) => players(server.url).signUp(name, extra);

async function songFile(seed: number, analyzed = true) {
  const audio = new Uint8Array(4000).map((_, i) => (i * seed) % 251);
  const file = await writeSoundwave({
    meta: { title: `Song ${seed}`, artist: 'Band', duration: 30, fileName: 'song.mp3' },
    analysis: analyzed ? { version: 1, data: { tempo: 120 } } : undefined,
    audio: new Blob([audio], { type: 'audio/mpeg' }),
  });
  return { bytes: new Uint8Array(await file.arrayBuffer()), id: createHash('sha256').update(audio).digest('hex') };
}

const chart: Chart = {
  part: 'lead',
  difficulty: 'hard',
  lanes: 4,
  notes: Array.from({ length: 40 }, (_, i) => ({ t: 1 + i * 0.4, lane: i % 4, dur: 0, phrase: -1 })),
  beats: Array.from({ length: 40 }, (_, i) => i * 0.5),
  downbeats: [0, 4, 8],
  secondsPerBeat: 0.5,
  duration: 20,
};

/** A run on `chart` hitting every `skip`-th note late, as a game would send it for `songId`. */
function run(songId: string, skip: number) {
  const rec = new ReplayRecorder(new GameSession(chart));
  chart.notes.forEach((n, i) => {
    if (i % skip === 0) return;
    rec.update(n.t - 0.01);
    rec.press(n.lane, n.t);
    rec.release(n.lane, n.t + 0.03);
  });
  rec.end();
  const { ops, times } = rec.take();
  const r = rec.session.results();
  const t = Buffer.alloc(times.length * 4);
  times.forEach((x, i) => t.writeFloatLE(x, i * 4));
  return {
    songId,
    title: 'Song',
    artist: 'Band',
    chart,
    ops: Buffer.from(ops).toString('base64'),
    times: t.toString('base64'),
    result: { score: r.score, stars: r.stars, accuracy: r.accuracy, bestStreak: r.bestStreak, fullCombo: r.fullCombo },
  };
}

describe('an arcade server', () => {
  it('takes runs on its own songs only, and shows their boards to anyone without signing in', async () => {
    await start({ boardSongsOnly: true, publicBoards: true });
    const info = await api<ServerInfo>('GET', '/info');
    expect(info.body).toMatchObject({ boardSongsOnly: true, publicBoards: true });

    const owner = await signUp('Owner', { invite: server.accounts.ownerCode });
    const song = await songFile(3);
    expect((await api('POST', '/songs', song.bytes, owner.access)).status).toBe(200);
    // A song not analyzed yet would have no notes for the guests: it is turned away.
    expect((await api('POST', '/songs', (await songFile(4, false)).bytes, owner.access)).status).toBe(422);

    const ana = await signUp('Ana');
    const ben = await signUp('Ben');
    expect((await api('POST', '/scores', run(song.id, 3), ana.access)).status).toBe(200);
    expect((await api('POST', '/scores', run(song.id, 5), ben.access)).status).toBe(200);
    // A song the server does not keep (one of the player's own) has no board here.
    const elsewhere = await api<{ error: string }>('POST', '/scores', run('e'.repeat(64), 5), ben.access);
    expect(elsewhere.status).toBe(422);
    expect(elsewhere.body.error).toMatch(/own songs/);

    const pub = await api<PublicBoards>('GET', '/public/boards');
    expect(pub.status).toBe(200);
    expect(pub.body.songs).toHaveLength(1);
    const [entry] = pub.body.songs;
    expect(entry).toMatchObject({ id: song.id, title: 'Song 3', artist: 'Band' });
    expect(entry.boards).toHaveLength(1);
    const [board] = entry.boards;
    expect(board).toMatchObject({ part: 'lead', difficulty: 'hard', players: 2 });
    // Ben missed fewer notes: first. Names and numbers only, nothing that names a player's account.
    expect(board.lines.map((l) => [l.rank, l.name])).toEqual([
      [1, 'Ben'],
      [2, 'Ana'],
    ]);
    expect(Object.keys(board.lines[0]).sort()).toEqual(['accuracy', 'fullCombo', 'name', 'rank', 'score', 'stars']);
    // One song only.
    expect((await api<PublicBoards>('GET', `/public/boards?song=${'f'.repeat(64)}`)).body.songs).toEqual([]);
  });

  it('keeps its boards to players unless the owner shows them publicly, and takes any song by default', async () => {
    await start();
    expect((await api('GET', '/public/boards')).status).toBe(404);
    const info = await api<ServerInfo>('GET', '/info');
    expect(info.body.boardSongsOnly).toBeUndefined();
    const ana = await signUp('Ana');
    expect((await api('POST', '/scores', run('e'.repeat(64), 5), ana.access)).status).toBe(200);
  });
});
