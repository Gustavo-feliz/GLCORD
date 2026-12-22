import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { reducesMotion } from '../lib/settings.ts';

export interface PinWallHandle {
  /** Uma batida na parede, como quem bate na mesa. */
  tap(strength?: number): void;
  /** Onda final: tudo desce e a câmera entra. */
  release(): void;
}

interface Props {
  /** O que a parede escreve. Vazio = o monograma GL/>. */
  text: string;
  mono?: boolean;
  /** Tamanho do pino em pixels de tela. */
  pin?: number;
  className?: string;
  ref?: Ref<PinWallHandle>;
}

const VERTEX = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 pin;
uniform mat4 view; uniform vec2 grid;
out vec3 world; out vec3 normal; out vec2 paint; out float top;
void main() {
  float col = float(gl_InstanceID % int(grid.x)), row = float(gl_InstanceID / int(grid.x));
  world = vec3(col - grid.x * .5 + .5 + p.x * .86, grid.y * .5 - .5 - row + p.y * .86, mix(-1.6, pin.x, p.z));
  normal = n; paint = pin.yz; top = pin.x;
  gl_Position = view * vec4(world, 1.);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 world; in vec3 normal; in vec2 paint; in float top;
uniform vec3 base, ink, accent, ground; uniform vec3 lamp; uniform float fade; uniform vec2 seen;
out vec4 color;
void main() {
  vec3 tone = mix(base, mix(ink, accent, paint.y), paint.x);
  float side = dot(normal, normalize(vec3(-.55, .75, .35)));
  float light = normal.z > .5 ? .9 : .34 + .3 * max(side, 0.);
  // Quanto mais fundo entre os pinos, mais escuro.
  light *= normal.z > .5 ? 1. : mix(.35, 1., smoothstep(-1.2, top, world.z));
  float near = exp(-dot(world.xy - lamp.xy, world.xy - lamp.xy) / 260.) * lamp.z;
  vec3 lit = tone * light + mix(base, ink, .5) * near * (normal.z > .5 ? .2 : .42);
  // As cristas da onda pegam luz.
  lit += (ink - base) * clamp(top + .1, 0., 1.6) * .16 * (1. - paint.x) * (normal.z > .5 ? 1. : .5);
  float edge = 1. - smoothstep(.55, 1.02, length(world.xy / (seen * .62)));
  color = vec4(mix(ground, lit, fade * mix(max(edge, .12), 1., paint.x)), 1.);
}`;

// Caixa sem o fundo: frente e quatro lados.
const BOX = (() => {
  const out: number[] = [];
  const face = (n: number[], quad: number[][]) => [0, 1, 2, 0, 2, 3].forEach((i) => out.push(...quad[i]!, ...n));
  const [a, b] = [-0.5, 0.5];
  face([0, 0, 1], [[a, a, 1], [b, a, 1], [b, b, 1], [a, b, 1]]);
  face([-1, 0, 0], [[a, a, 0], [a, a, 1], [a, b, 1], [a, b, 0]]);
  face([1, 0, 0], [[b, a, 1], [b, a, 0], [b, b, 0], [b, b, 1]]);
  face([0, 1, 0], [[a, b, 1], [b, b, 1], [b, b, 0], [a, b, 0]]);
  face([0, -1, 0], [[a, a, 0], [b, a, 0], [b, a, 1], [a, a, 1]]);
  return new Float32Array(out);
})();

const rgb = (name: string): [number, number, number] => {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
};

function multiply(a: number[], b: number[]) {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}

const RELIEF = 4.2;

/** Desenha a palavra na resolução da parede: cada pixel vira um pino. */
function carve(text: string, mono: boolean, cols: number, rows: number, wide: number, tall: number): { mask: Float32Array<ArrayBuffer>; accent: Float32Array<ArrayBuffer> } {
  const mask = new Float32Array(cols * rows);
  const accent = new Float32Array(cols * rows);
  const canvas = document.createElement('canvas');
  canvas.width = cols;
  canvas.height = rows;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  const stamp = (into: Float32Array[]) => {
    const { data } = c.getImageData(0, 0, cols, rows);
    for (let i = 0; i < mask.length; i++) for (const target of into) target[i] = Math.max(target[i]!, data[i * 4 + 3]! / 255);
    c.save();
    c.resetTransform();
    c.clearRect(0, 0, cols, rows);
    c.restore();
  };
  c.translate(cols / 2, rows / 2);
  if (!text) {
    const s = Math.min((wide * 0.86) / 99, (tall * 0.6) / 40);
    c.scale(s, s);
    c.translate(-49, -20);
    c.lineWidth = 6.5;
    c.strokeStyle = '#fff';
    for (const d of ['M29.5 11.5C27.2 8 23.6 6 19.4 6 11.6 6 5.8 12 5.8 20s5.8 14 13.6 14c5.4 0 9.6-2.6 11.2-7V21H19.6', 'M41 3v31h13.5']) c.stroke(new Path2D(d));
    stamp([mask]);
    for (const d of ['M74 2 62 38', 'm79 8.5 13 11.5L79 31.5']) c.stroke(new Path2D(d));
    stamp([mask, accent]);
    return { mask, accent };
  }
  const family = mono ? `700 %px "JetBrains Mono Variable"` : `800 %px "Schibsted Grotesk Variable"`;
  const measure = (lines: string[], size: number) => {
    c.font = family.replace('%', String(size));
    return Math.max(...lines.map((l) => c.measureText(l).width));
  };
  // Uma linha, ou duas quando assim as letras ficam maiores.
  const options = [[text]];
  const words = text.split(' ');
  for (let i = 1; i < words.length; i++) options.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
  if (words.length === 1 && text.length > 11) options.push([text.slice(0, Math.ceil(text.length / 2)), text.slice(Math.ceil(text.length / 2))]);
  let best = { lines: options[0]!, size: 0 };
  for (const lines of options) {
    const size = Math.min((wide * 0.76 * 20) / measure(lines, 20), (tall * 0.74) / (lines.length * 1.02));
    if (size > best.size) best = { lines, size };
  }
  c.font = family.replace('%', best.size.toFixed(1));
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const y = (i: number) => (i - (best.lines.length - 1) / 2) * best.size * 1.02 + best.size * 0.04;
  const caret = mono ? 0 : best.size * 0.2;
  best.lines.forEach((line, i) => c.fillText(line, i === best.lines.length - 1 ? -caret : 0, y(i)));
  stamp([mask]);
  if (caret) {
    // O cursor, em destaque, logo depois da última letra.
    const last = best.lines.length - 1;
    c.fillRect(c.measureText(best.lines[last]!).width / 2 - caret + best.size * 0.1, y(last) - best.size * 0.4, Math.max(2, best.size * 0.16), best.size * 0.74);
    stamp([mask, accent]);
  }
  return { mask, accent };
}

/**
 * Uma parede de pinos em 3D que respira como um medidor de voz e escreve palavras em relevo.
 * WebGL direto, uma chamada de desenho, sem biblioteca.
 */
export function PinWall({ text, mono = false, pin = 9, className = '', ref }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wall = useRef<{ write(text: string, mono: boolean): void } & PinWallHandle>(null);
  const [plain, setPlain] = useState(false);
  const word = useRef({ text, mono });
  word.current = { text, mono };

  useImperativeHandle(ref, () => ({ tap: (s) => wall.current?.tap(s), release: () => wall.current?.release() }), []);
  useEffect(() => wall.current?.write(text, mono), [text, mono]);

  useEffect(() => {
    const el = canvas.current!;
    const gl = el.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return setPlain(true);
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return setPlain(true);
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const uniforms = { view: at('view'), grid: at('grid'), base: at('base'), ink: at('ink'), accent: at('accent'), ground: at('ground'), lamp: at('lamp'), fade: at('fade'), seen: at('seen') };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, BOX, gl.STATIC_DRAW);
    for (const [slot, offset] of [[0, 0], [1, 12]] as const) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, 24, offset);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 12, 0);
    gl.vertexAttribDivisor(2, 1);

    let cols = 0, rows = 0, seenCols = 0, seenRows = 0;
    let height: Float32Array<ArrayBuffer> = new Float32Array(), speed = height, wave = height, waveSpeed = height, pins = height;
    let target = { mask: new Float32Array(), accent: new Float32Array() };
    let colors = { base: rgb('s2'), ink: rgb('papel'), accent: rgb('coral'), ground: rgb('tinta') };
    let active = performance.now();
    let releasing = 0, frame = 0, last = 0, clock = 0, visible = true, born = performance.now();
    const pointer = { x: 0, y: 0, tx: 0, ty: 0, cx: 0, cy: 0, glow: 0, inside: false };
    const still = () => reducesMotion();

    const write = (next: string, asMono: boolean) => {
      if (cols === 0) return;
      target = carve(next, asMono, cols, rows, seenCols, seenRows);
      if (still()) requestAnimationFrame(draw);
    };
    const drop = (x: number, y: number, radius: number, force: number) => {
      for (let r = Math.max(1, Math.floor(y - radius)); r < Math.min(rows - 1, y + radius); r++) {
        for (let c = Math.max(1, Math.floor(x - radius)); c < Math.min(cols - 1, x + radius); c++) {
          const d = Math.hypot(c - x, r - y) / radius;
          if (d < 1) waveSpeed[r * cols + c]! += force * (1 - d * d);
        }
      }
    };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      const ratio = Math.min(devicePixelRatio, 2);
      el.width = Math.round(w * ratio);
      el.height = Math.round(h * ratio);
      gl.viewport(0, 0, el.width, el.height);
      seenCols = w / pin;
      seenRows = h / pin;
      // Sobra para os cantos: a parede é vista de lado.
      cols = Math.ceil(seenCols * 1.5);
      rows = Math.ceil(seenRows * 1.6);
      const n = cols * rows;
      [height, speed, wave, waveSpeed] = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
      pins = new Float32Array(n * 3);
      write(word.current.text, word.current.mono);
      if (still()) requestAnimationFrame(draw);
    };

    const camera = () => {
      const zoom = 1 - releasing * 0.72;
      // Longe o bastante para a largura: em uma faixa baixa e larga a perspectiva não pode engolir as pontas.
      const reach = Math.max(seenRows, seenCols * 0.75) / 2 / Math.tan(0.31);
      const fov = 2 * Math.atan(seenRows / 2 / reach);
      const far = reach * 1.02 * zoom;
      const yaw = -0.3 + pointer.tx * 0.16, pitch = 0.2 - pointer.ty * 0.12;
      const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
      const f = 1 / Math.tan(fov / 2), aspect = el.width / el.height, near = 1, end = far * 4;
      const project = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (end + near) / (near - end), -1, 0, 0, (2 * end * near) / (near - end), 0];
      const rotate = [cy, sp * sy, -cp * sy, 0, 0, cp, sp, 0, sy, -sp * cy, cp * cy, 0, 0, 0, -far, 1];
      return { matrix: multiply(project, rotate), rotate, f, aspect, far };
    };

    /** Onde o ponteiro toca a parede (plano z = 0). */
    const locate = (nx: number, ny: number) => {
      const { rotate: r, f, aspect, far } = camera();
      const d = [(nx * aspect) / f, ny / f, -1];
      const back = (v: number[]) => [0, 1, 2].map((i) => r[i * 4]! * v[0]! + r[i * 4 + 1]! * v[1]! + r[i * 4 + 2]! * v[2]!);
      const origin = back([0, 0, far]), dir = back(d);
      const t = -origin[2]! / dir[2]!;
      return [origin[0]! + dir[0]! * t, origin[1]! + dir[1]! * t] as const;
    };

    const simulate = (dt: number) => {
      const breathe = Math.min(1, (performance.now() - born) / 1200);
      for (let r = 1; r < rows - 1; r++) {
        for (let c = 1; c < cols - 1; c++) {
          const i = r * cols + c;
          const around = wave[i - 1]! + wave[i + 1]! + wave[i - cols]! + wave[i + cols]! - 4 * wave[i]!;
          waveSpeed[i] = (waveSpeed[i]! + around * 95 * dt) * (1 - 1.5 * dt);
        }
      }
      for (let i = 0; i < wave.length; i++) {
        wave[i] = Math.max(-1.4, Math.min(4, wave[i]! + waveSpeed[i]! * dt)) * (1 - 0.5 * dt);
        const c = i % cols, r = (i / cols) | 0;
        // Duas ondas lentas e um pulso por coluna: parece voz em um medidor.
        const voice = 0.42 * Math.sin(c * 0.09 + clock * 0.9) * Math.sin(r * 0.13 - clock * 0.6) + 0.3 * Math.sin(c * 0.41 + clock * 1.7) * Math.cos(r * 0.05);
        const goal = releasing > 0 ? 0 : target.mask[i]! * RELIEF * breathe + (voice + 0.12) * (1 - target.mask[i]!);
        speed[i] = (speed[i]! + (goal - height[i]!) * 90 * dt) * Math.max(0, 1 - 11 * dt);
        height[i]! += speed[i]! * dt;
      }
    };

    function draw() {
      if (!gl || cols === 0) return;
      const rest = still();
      for (let i = 0; i < height.length; i++) {
        const lift = rest ? target.mask[i]! * RELIEF + 0.1 * Math.sin((i % cols) * 0.3) : height[i]! + wave[i]!;
        pins[i * 3] = lift;
        pins[i * 3 + 1] = rest ? target.mask[i]! : Math.max(0, Math.min(1, height[i]! / (RELIEF * 0.75))) * Math.min(1, target.mask[i]! * 1.6 + (height[i]! > 1.2 ? 0.5 : 0));
        pins[i * 3 + 2] = target.accent[i]!;
      }
      gl.bufferData(gl.ARRAY_BUFFER, pins, gl.DYNAMIC_DRAW);
      gl.uniformMatrix4fv(uniforms.view, false, camera().matrix);
      gl.uniform2f(uniforms.grid, cols, rows);
      gl.uniform2f(uniforms.seen, seenCols, seenRows);
      gl.uniform3fv(uniforms.base, colors.base);
      gl.uniform3fv(uniforms.ink, colors.ink);
      gl.uniform3fv(uniforms.accent, colors.accent);
      gl.uniform3fv(uniforms.ground, colors.ground);
      gl.uniform3f(uniforms.lamp, pointer.cx, pointer.cy, rest ? 0 : pointer.glow);
      gl.uniform1f(uniforms.fade, (rest ? 1 : Math.min(1, (performance.now() - born) / 700)) * (1 - releasing * releasing));
      gl.clearColor(...colors.ground, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, cols * rows);
    }

    const loop = (now: number) => {
      frame = 0;
      if (!visible || document.hidden || still()) return;
      // Meio minuto sem ninguém mexer: para de desenhar e poupa bateria. Acorda no próximo toque.
      if (now - active > 30_000) return;
      let dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      clock += dt;
      pointer.tx += (pointer.x - pointer.tx) * Math.min(1, dt * 4);
      pointer.ty += (pointer.y - pointer.ty) * Math.min(1, dt * 4);
      pointer.glow += ((pointer.inside ? 1 : 0) - pointer.glow) * Math.min(1, dt * 5);
      if (releasing > 0) releasing = Math.min(1, releasing + dt * 1.5);
      for (; dt > 0; dt -= 1 / 90) simulate(Math.min(dt, 1 / 90));
      draw();
      wake();
    };
    const stir = () => {
      if (!frame) last = 0;
      active = performance.now();
      wake();
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(loop);
    };

    const onMove = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      const nx = ((e.clientX - box.left) / box.width) * 2 - 1, ny = 1 - ((e.clientY - box.top) / box.height) * 2;
      pointer.x = Math.max(-1, Math.min(1, nx));
      pointer.y = Math.max(-1, Math.min(1, ny));
      pointer.inside = Math.abs(nx) < 1 && Math.abs(ny) < 1;
      if (!pointer.inside) return;
      const [x, y] = locate(nx, ny);
      const moved = Math.hypot(x - pointer.cx, y - pointer.cy);
      [pointer.cx, pointer.cy] = [x, y];
      drop(x + cols / 2, rows / 2 - y, e.type === 'pointerdown' ? 7 : 4, e.type === 'pointerdown' ? 26 : Math.min(5, moved * 1.1));
    };
    const look = () => {
      colors = { base: rgb('s2'), ink: rgb('papel'), accent: rgb('coral'), ground: rgb('tinta') };
      last = 0;
      if (still()) requestAnimationFrame(draw);
      else stir();
    };

    wall.current = {
      write,
      tap: (strength = 1) => drop(cols / 2 + (Math.random() - 0.5) * seenCols * 0.7, rows / 2 + (Math.random() - 0.5) * seenRows * 0.6, 5, 15 * strength),
      release: () => {
        releasing = 0.001;
        drop(cols / 2, rows / 2, Math.min(cols, rows) / 3, 30);
      },
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const watcher = new IntersectionObserver(([entry]) => {
      visible = entry!.isIntersecting;
      last = 0;
      if (visible) stir();
    });
    watcher.observe(el);
    // As letras precisam da fonte pronta para sair certas.
    void Promise.all([document.fonts.load('800 20px "Schibsted Grotesk Variable"'), document.fonts.load('700 20px "JetBrains Mono Variable"')]).then(() => {
      if (word.current.text) write(word.current.text, word.current.mono);
    });
    const lost = (e: Event) => (e.preventDefault(), setPlain(true));
    addEventListener('pointermove', onMove);
    for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, stir, { passive: true });
    el.addEventListener('pointerdown', onMove);
    el.addEventListener('webglcontextlost', lost);
    document.addEventListener('visibilitychange', look);
    addEventListener('glcord:look', look);
    born = performance.now();
    wake();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      watcher.disconnect();
      removeEventListener('pointermove', onMove);
      for (const type of ['pointermove', 'pointerdown', 'keydown']) removeEventListener(type, stir);
      el.removeEventListener('pointerdown', onMove);
      el.removeEventListener('webglcontextlost', lost);
      document.removeEventListener('visibilitychange', look);
      removeEventListener('glcord:look', look);
      wall.current = null;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [pin]);

  if (plain) {
    return <div className={`grid place-items-center overflow-hidden ${className}`} aria-hidden="true"><span className={`px-6 text-center text-[clamp(3rem,9vw,8rem)] leading-none font-extrabold break-words ${mono ? 'font-mono' : ''}`}>{text || <>GL<span className="text-coral">/&gt;</span></>}</span></div>;
  }
  return <canvas ref={canvas} aria-hidden="true" className={`block touch-pan-y ${className}`} />;
}
