import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDrop } from '../dropEngine';

/** Stands in for WebGL: accepts every call and keeps what the engine asked to have drawn. */
function fakeCanvas() {
  const drawn = { dots: [] as number[], motes: [] as number[], uniforms: new Map<string, number[]>() };
  const real: Record<string, unknown> = {
    getShaderParameter: () => true,
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform1f: (name: string, a: number) => drawn.uniforms.set(name, [a]),
    uniform2f: (name: string, a: number, b: number) => drawn.uniforms.set(name, [a, b]),
    // The 90 loose particles, four numbers each.
    bufferData: (_target: unknown, data: Float32Array) => {
      if (data.length === 360) drawn.motes = Array.from(data);
    },
    // How far every dot of the drop is from home.
    bufferSubData: (_target: unknown, _offset: number, data: Float32Array) => {
      drawn.dots = Array.from(data);
    }
  };
  const gl = new Proxy(real, { get: (target, key: string) => target[key] ?? (() => ({})) });
  const canvas = { width: 0, height: 0, getContext: () => gl } as unknown as HTMLCanvasElement;
  return { canvas, drawn };
}

const SIZE = 440, CX = 250, CY = 280;

/** Lets the drop fall and settle, then runs on with the cursor over the given spots, if any. */
function play(cursor?: (frame: number) => [number, number], frames = 60) {
  let seed = 7;
  vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
  const { canvas, drawn } = fakeCanvas();
  const drop = createDrop(canvas)!;
  drop.size(500, 560);
  drop.place(CX, CY, SIZE);
  drop.enter();
  for (let i = 0; i < 300; i++) drop.step(1 / 60);
  for (let i = 0; i < frames; i++) {
    if (cursor) drop.point(...cursor(i));
    drop.step(1 / 60);
  }
  drop.render();
  vi.restoreAllMocks();
  return drawn;
}

describe('the home page blood drop and the cursor', () => {
  afterEach(() => vi.restoreAllMocks());

  const sweep = (i: number): [number, number] => [CX - 150 + i * 5, CY + 20 * Math.sin(i / 4)];

  it('parts the dots of the drop as the cursor slides across it', () => {
    const alone = play().dots;
    const swept = play(sweep).dots;
    expect(swept.length).toBeGreaterThan(1000);
    let pushed = 0;
    for (let i = 0; i < swept.length; i += 3) if (Math.hypot(swept[i] - alone[i], swept[i + 1] - alone[i + 1]) > 0.02) pushed++;
    expect(pushed).toBeGreaterThan(100);
  });

  it('never moves the drop as a whole towards the cursor', () => {
    const alone = play();
    const swept = play(sweep);
    expect(swept.uniforms).toEqual(alone.uniforms);
  });

  it('draws the loose particles towards a nearby cursor without circling it', () => {
    const spot: [number, number] = [CX + 0.4 * SIZE, CY];
    const alone = play(undefined, 40).motes;
    const near = play(() => spot, 40).motes;
    // The same spot in the engine's own units: from the drop's centre, y upwards.
    const target = [(spot[0] - CX) / SIZE, -(spot[1] - CY) / SIZE];
    const leaning: number[] = [];
    for (let i = 0; i < 360; i += 4) {
      const movedX = near[i] - alone[i], movedY = near[i + 1] - alone[i + 1];
      const wayX = target[0] - alone[i], wayY = target[1] - alone[i + 1];
      const moved = Math.hypot(movedX, movedY), way = Math.hypot(wayX, wayY);
      if (moved > 0.01 && way > 0.08) leaning.push((movedX * wayX + movedY * wayY) / (moved * way));
    }
    expect(leaning.length).toBeGreaterThan(5);
    // 1 means straight at the cursor. A sideways, circling pull would bring this well below.
    expect(Math.min(...leaning)).toBeGreaterThan(0.97);
  });

  it('aims them at the cursor even if it came to rest while the drop was still falling', () => {
    const spot: [number, number] = [CX + 0.4 * SIZE, CY];
    const run = (during: 'falling' | 'landed') => {
      let seed = 7;
      vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
      const { canvas, drawn } = fakeCanvas();
      const drop = createDrop(canvas)!;
      drop.size(500, 560);
      drop.place(CX, CY, SIZE);
      drop.enter();
      if (during === 'falling') drop.point(...spot);
      for (let i = 0; i < 300; i++) drop.step(1 / 60);
      if (during === 'landed') drop.point(...spot);
      for (let i = 0; i < 300; i++) drop.step(1 / 60);
      drop.render();
      vi.restoreAllMocks();
      return drawn.motes;
    };
    const early = run('falling'), late = run('landed');
    for (let i = 0; i < 360; i += 4) {
      expect(early[i]).toBeCloseTo(late[i], 2);
      expect(early[i + 1]).toBeCloseTo(late[i + 1], 2);
    }
  });
});
