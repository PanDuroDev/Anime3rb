const STEP_MS = 16;

export type Fade = {
  readonly level: number;
  set: (value: number) => void;
  to: (target: number, milliseconds: number) => Promise<boolean>;
};

/**
 * A level from 0 to 1 that moves smoothly. The clock decides where it is, so
 * a slowed-down timer ends on time instead of dragging the fade out.
 */
export function createFade(apply: (level: number) => void): Fade {
  let level = 1;
  let timer: ReturnType<typeof setInterval> | undefined;
  let interrupt: (() => void) | null = null;

  const set = (value: number) => {
    level = value;
    apply(level);
  };
  const stop = () => {
    clearInterval(timer);
    const interrupted = interrupt;
    interrupt = null;
    interrupted?.();
  };

  return {
    get level() { return level; },
    /** Jumps there, ending any fade. */
    set(value: number) {
      stop();
      set(value);
    },
    /** True when it got there, false when something else took over. */
    to(target: number, milliseconds: number): Promise<boolean> {
      stop();
      const from = level;
      const start = Date.now();
      return new Promise((resolve) => {
        interrupt = () => resolve(false);
        timer = setInterval(() => {
          const part = Math.min(1, (Date.now() - start) / milliseconds);
          // Quick at first and soft at the end, like a hand letting go.
          set(from + (target - from) * (1 - (1 - part) ** 2));
          if (part < 1) return;
          clearInterval(timer);
          interrupt = null;
          resolve(true);
        }, STEP_MS);
      });
    },
  };
}
