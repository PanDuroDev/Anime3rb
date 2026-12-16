import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PULL_DISTANCE, WHEEL_DISTANCE, WHEEL_RELEASE_MS, chipOffset, startPullRefresh } from "./pull-refresh";

const chip = () => document.querySelector<HTMLElement>(".pull-refresh");
const pull = () => Number(chip()?.style.getPropertyValue("--pull"));

describe("pull to refresh", () => {
  let stop: () => void;
  let canPull: boolean;
  let finish: () => void;
  const refresh = vi.fn();

  const touch = (type: string, x: number, y: number, target: Element = document.querySelector(".card")!) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
    target.dispatchEvent(event);
    return event;
  };
  const mouse = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
    Object.assign(event, { pointerType: "mouse", pointerId: 1 });
    document.querySelector(".card")!.dispatchEvent(event);
  };
  const wheel = (deltaY: number) =>
    document.querySelector(".card")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY }));

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div class="app-main"><header class="topbar"></header>
      <main id="main-content" style="overflow-y: auto"><div class="inner"><button class="card">Card</button></div><input></main></div>`;
    canPull = true;
    refresh.mockReset().mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    stop = startPullRefresh({ canPull: () => canPull, refresh });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("draws the mark along with the finger and refreshes when let go past the end", async () => {
    touch("touchstart", 100, 100);
    expect(touch("touchmove", 100, 104).defaultPrevented).toBe(true);
    touch("touchmove", 100, 108 + PULL_DISTANCE / 2);
    expect(pull()).toBeCloseTo(0.5);
    touch("touchmove", 100, 120 + PULL_DISTANCE);
    expect(pull()).toBe(1);
    expect(chip()?.classList.contains("is-armed")).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    touch("touchend", 0, 0);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(chip()?.classList.contains("is-loading")).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(chip()).not.toBeNull();
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(chip()).toBeNull();
  });

  it("goes back without refreshing when let go too early", () => {
    touch("touchstart", 100, 100);
    touch("touchmove", 100, 150);
    touch("touchend", 0, 0);
    vi.advanceTimersByTime(1000);
    expect(refresh).not.toHaveBeenCalled();
    expect(chip()).toBeNull();
  });

  it("leaves sideways and upward swipes alone", () => {
    touch("touchstart", 100, 100);
    expect(touch("touchmove", 140, 110).defaultPrevented).toBe(false);
    touch("touchmove", 140, 400);
    expect(chip()).toBeNull();
    touch("touchstart", 100, 100);
    expect(touch("touchmove", 100, 80).defaultPrevented).toBe(false);
    expect(chip()).toBeNull();
  });

  it.each([
    ["the page is scrolled down", () => { document.getElementById("main-content")!.scrollTop = 40; }],
    ["a list inside the page is scrolled down", () => { document.querySelector(".inner")!.scrollTop = 40; }],
    ["the page has nothing to refresh", () => { canPull = false; }],
  ])("does nothing when %s", (_name, arrange) => {
    arrange();
    touch("touchstart", 100, 100);
    touch("touchmove", 100, 400);
    mouse("pointerdown", 100, 100);
    mouse("pointermove", 100, 400);
    wheel(-900);
    expect(chip()).toBeNull();
  });

  it("does not start from a text field", () => {
    const field = document.querySelector("input")!;
    touch("touchstart", 100, 100, field);
    touch("touchmove", 100, 400, field);
    expect(chip()).toBeNull();
  });

  it("works by dragging with the mouse, without opening the card under it", () => {
    const opened = vi.fn();
    document.querySelector(".card")!.addEventListener("click", opened);
    mouse("pointerdown", 100, 100);
    mouse("pointermove", 100, 120 + PULL_DISTANCE);
    mouse("pointerup", 100, 120 + PULL_DISTANCE);
    mouse("click", 100, 120 + PULL_DISTANCE);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(opened).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    mouse("click", 100, 100);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("works with a wheel, which lets go when it pauses", () => {
    for (let notch = 0; notch < 6; notch += 1) wheel(-WHEEL_DISTANCE / 6);
    expect(pull()).toBe(1);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WHEEL_RELEASE_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores a wheel movement that only arrives at the top", () => {
    const main = document.getElementById("main-content")!;
    main.scrollTop = 300;
    wheel(-100);
    main.scrollTop = 0;
    for (let i = 0; i < 12; i += 1) wheel(-100);
    vi.advanceTimersByTime(WHEEL_RELEASE_MS);
    expect(chip()).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("stretches less and less past the end", () => {
    expect(chipOffset(1.5) - chipOffset(1)).toBeGreaterThan(chipOffset(2) - chipOffset(1.5));
  });
});
