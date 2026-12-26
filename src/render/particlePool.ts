/**
 * Zero-allocation typed-array particle & ripple pools.
 * Avoids per-frame object allocations and GC pauses during 60+ FPS gameplay.
 */
export class RipplePool {
  readonly capacity: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly radius: Float32Array;
  readonly maxRadius: Float32Array;
  readonly alpha: Float32Array;
  readonly lineWidth: Float32Array;
  readonly active: Uint8Array;
  readonly kind: Uint8Array; // 0 = water white, 1 = frog accent, 2 = miss red
  private cursor = 0;

  constructor(capacity = 64) {
    this.capacity = capacity;
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.radius = new Float32Array(capacity);
    this.maxRadius = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.lineWidth = new Float32Array(capacity);
    this.active = new Uint8Array(capacity);
    this.kind = new Uint8Array(capacity);
  }

  spawn(x: number, y: number, startR: number, maxR: number, alpha = 0.72, lineWidth = 2.6, kind = 0): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.x[i] = x;
    this.y[i] = y;
    this.radius[i] = startR;
    this.maxRadius[i] = maxR;
    this.alpha[i] = alpha;
    this.lineWidth[i] = lineWidth;
    this.kind[i] = kind;
    this.active[i] = 1;
  }

  update(dt: number): void {
    const speed = Math.min(1, dt * 4.8);
    const fade = Math.pow(0.08, dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.active[i] === 0) continue;
      this.radius[i] += (this.maxRadius[i] - this.radius[i]) * speed;
      this.alpha[i] *= fade;
      if (this.alpha[i] < 0.025) {
        this.active[i] = 0;
      }
    }
  }

  clear(): void {
    this.active.fill(0);
  }
}

export class DropletPool {
  readonly capacity: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly size: Float32Array;
  readonly life: Float32Array;
  readonly maxLife: Float32Array;
  readonly active: Uint8Array;
  readonly accented: Uint8Array;
  private cursor = 0;

  constructor(capacity = 140) {
    this.capacity = capacity;
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.active = new Uint8Array(capacity);
    this.accented = new Uint8Array(capacity);
  }

  burst(x: number, y: number, count: number, spreadSpeed: number, accented = false): void {
    for (let k = 0; k < count; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
      const angle = (Math.PI * 2 * k) / count + (Math.random() - 0.5) * 0.55;
      const spd = spreadSpeed * (0.45 + Math.random() * 0.78);
      this.x[i] = x + Math.cos(angle) * 8;
      this.y[i] = y + Math.sin(angle) * 5;
      this.vx[i] = Math.cos(angle) * spd;
      this.vy[i] = Math.sin(angle) * spd * 0.65 - 65 - Math.random() * 85;
      this.size[i] = 2.0 + Math.random() * 3.1;
      this.life[i] = 0;
      this.maxLife[i] = 0.28 + Math.random() * 0.26;
      this.active[i] = 1;
      this.accented[i] = accented ? 1 : 0;
    }
  }

  update(dt: number): void {
    const gravity = 460;
    const drag = Math.pow(0.32, dt);
    for (let i = 0; i < this.capacity; i++) {
      if (this.active[i] === 0) continue;
      this.life[i] += dt;
      if (this.life[i] >= this.maxLife[i]) {
        this.active[i] = 0;
        continue;
      }
      this.vx[i] *= drag;
      this.vy[i] = this.vy[i] * drag + gravity * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
    }
  }

  clear(): void {
    this.active.fill(0);
  }
}

export class PollenPool {
  readonly count: number;
  readonly u: Float32Array; // normalized 0..1 x
  readonly v: Float32Array; // normalized 0..1 y
  readonly r: Float32Array;
  readonly speedX: Float32Array;
  readonly speedY: Float32Array;
  readonly phase: Float32Array;

  constructor(count = 28) {
    this.count = count;
    this.u = new Float32Array(count);
    this.v = new Float32Array(count);
    this.r = new Float32Array(count);
    this.speedX = new Float32Array(count);
    this.speedY = new Float32Array(count);
    this.phase = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.u[i] = Math.random();
      this.v[i] = Math.random();
      this.r[i] = 1.4 + Math.random() * 2.4;
      this.speedX[i] = 0.008 + Math.random() * 0.015;
      this.speedY[i] = -0.006 + Math.random() * 0.014;
      this.phase[i] = Math.random() * Math.PI * 2;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.count; i++) {
      this.phase[i] += dt * 1.4;
      this.u[i] += (this.speedX[i] + Math.sin(this.phase[i]) * 0.004) * dt;
      this.v[i] += (this.speedY[i] + Math.cos(this.phase[i] * 0.8) * 0.003) * dt;
      if (this.u[i] > 1.05) this.u[i] = -0.05;
      if (this.v[i] > 1.05) this.v[i] = -0.05;
      if (this.v[i] < -0.05) this.v[i] = 1.05;
    }
  }
}
