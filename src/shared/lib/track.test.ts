import { afterEach, beforeEach, describe, expect, test } from "bun:test";

/**
 * track.ts 单元测试 — 用最小 window/document 桩验证：
 * - 曝光去重 / 点击不去重；
 * - flushTrack 清空队列（未配置端点 → console.debug 留痕）；
 * - 攒批阈值（10 条）自动 flush；
 * - pagehide / beforeunload / visibilitychange(hidden) 自动 flush（修复：
 *   不足攒批阈值的事件不再随页面关闭丢失）；
 * - teardownTracking 可解绑；
 * - 无 window（SSR）时 trackEvent no-op。
 */

type Listener = (ev?: unknown) => void;

interface Stub {
  visibilityState: string;
  addEventListener(type: string, fn: Listener): void;
  removeEventListener(type: string, fn: Listener): void;
  fire(type: string): void;
  count(type: string): number;
}

function makeStub(): Stub {
  const listeners = new Map<string, Set<Listener>>();
  return {
    visibilityState: "visible",
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    fire(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    count(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

let winStub: Stub;
let docStub: Stub;
let track: typeof import("./track");
let debugCalls: unknown[][];
let originalDebug: typeof console.debug;

function spyConsole(): void {
  debugCalls = [];
  originalDebug = console.debug;
  console.debug = ((...args: unknown[]) => {
    debugCalls.push(args);
  }) as typeof console.debug;
}

function unspyConsole(): void {
  console.debug = originalDebug;
}

beforeEach(async () => {
  winStub = makeStub();
  docStub = makeStub();
  const g = globalThis as Record<string, unknown>;
  g.window = winStub;
  g.document = docStub;
  track = await import("./track"); // 首次导入时模块内 initTracking() 自动装配
  track.resetTracking();
  track.teardownTracking();
  track.initTracking(); // 每个用例重新绑定到最新桩
  spyConsole();
});

afterEach(() => {
  unspyConsole();
  track.teardownTracking();
  const g = globalThis as Record<string, unknown>;
  delete g.window;
  delete g.document;
  // 清理端点 env 与缓存，避免污染后续用例
  delete (import.meta as { env?: Record<string, string> }).env?.VITE_TRACK_ENDPOINT;
  track.resetTracking();
});

describe("trackEvent 入队与去重", () => {
  test("曝光事件按 name+modelId 去重", () => {
    track.trackEvent("discount_impression", { modelId: 1, variant: "solid" });
    track.trackEvent("discount_impression", { modelId: 1, variant: "solid" });
    expect(track.peekTrackQueue()).toHaveLength(1);
    // 不同商品不去重
    track.trackEvent("discount_impression", { modelId: 2 });
    expect(track.peekTrackQueue()).toHaveLength(2);
  });

  test("点击事件不去重", () => {
    track.trackEvent("discount_click", { modelId: 1 });
    track.trackEvent("discount_click", { modelId: 1 });
    expect(track.peekTrackQueue()).toHaveLength(2);
  });

  test("无 window（SSR）时 trackEvent no-op", () => {
    const g = globalThis as Record<string, unknown>;
    delete g.window;
    track.trackEvent("discount_click", { modelId: 9 });
    expect(track.peekTrackQueue()).toHaveLength(0);
  });
});

describe("flushTrack", () => {
  test("flush 清空队列；未配置端点时走 console.debug 留痕", () => {
    track.trackEvent("discount_click", { modelId: 1 });
    track.flushTrack();
    expect(track.peekTrackQueue()).toHaveLength(0);
    expect(debugCalls).toHaveLength(1);
    expect(debugCalls[0][0]).toBe("[track]");
  });

  test("攒够 10 条自动 flush", () => {
    for (let i = 0; i < 10; i++) {
      track.trackEvent("discount_click", { modelId: i });
    }
    expect(track.peekTrackQueue()).toHaveLength(0); // 第 10 条触发自动 flush
    expect(debugCalls).toHaveLength(1);
  });
});

describe("页面卸载/后台自动 flush（reviewer error 修复）", () => {
  test("initTracking 注册 pagehide/beforeunload/visibilitychange 监听", () => {
    expect(winStub.count("pagehide")).toBe(1);
    expect(winStub.count("beforeunload")).toBe(1);
    expect(docStub.count("visibilitychange")).toBe(1);
  });

  test("pagehide 时不足攒批阈值的事件也会 flush", () => {
    track.trackEvent("discount_impression", { modelId: 1 });
    track.trackEvent("discount_click", { modelId: 1 });
    expect(track.peekTrackQueue()).toHaveLength(2);
    winStub.fire("pagehide");
    expect(track.peekTrackQueue()).toHaveLength(0);
    expect(debugCalls).toHaveLength(1);
  });

  test("beforeunload 时同样 flush", () => {
    track.trackEvent("discount_click", { modelId: 2 });
    winStub.fire("beforeunload");
    expect(track.peekTrackQueue()).toHaveLength(0);
  });

  test("visibilitychange → hidden 时 flush；visible 时不 flush", () => {
    track.trackEvent("discount_click", { modelId: 3 });
    docStub.visibilityState = "visible";
    docStub.fire("visibilitychange");
    expect(track.peekTrackQueue()).toHaveLength(1); // visible 不 flush
    docStub.visibilityState = "hidden";
    docStub.fire("visibilitychange");
    expect(track.peekTrackQueue()).toHaveLength(0); // hidden flush
  });

  test("teardownTracking 解绑后，页面关闭事件不再触发 flush", () => {
    track.teardownTracking();
    expect(winStub.count("pagehide")).toBe(0);
    expect(docStub.count("visibilitychange")).toBe(0);
    track.trackEvent("discount_click", { modelId: 4 });
    winStub.fire("pagehide");
    expect(track.peekTrackQueue()).toHaveLength(1); // 仍留在队列（已解绑）
  });

  test("重复 initTracking 不会重复绑定", () => {
    track.initTracking();
    track.initTracking();
    expect(winStub.count("pagehide")).toBe(1);
    expect(winStub.count("beforeunload")).toBe(1);
  });
});
describe("flushTrack 上报通道：sendBeacon → fetch 回退（reviewer error 修复）", () => {
  const ENDPOINT = "https://track.test/collect";
  let origFetch: typeof fetch;
  let fetchCalls: Array<{ url: string; init?: RequestInit }>;
  let beaconCalls: Array<{ url: string; data: unknown }>;
  let beaconResult: boolean;
  let origNavDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    // 配置端点并重置缓存，使 flushTrack 走真实上报通道
    (import.meta as { env: Record<string, string> }).env.VITE_TRACK_ENDPOINT = ENDPOINT;
    track.resetTracking();
    origFetch = globalThis.fetch;
    fetchCalls = [];
    beaconCalls = [];
    beaconResult = true;
    (globalThis as { fetch?: typeof fetch }).fetch = ((
      url: string,
      init?: RequestInit
    ) => {
      fetchCalls.push({ url, init });
      return Promise.resolve(new Response(null, { status: 204 }));
    }) as typeof fetch;
    origNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: {
        sendBeacon: (url: string, data?: unknown) => {
          beaconCalls.push({ url, data });
          return beaconResult;
        },
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    (globalThis as { fetch?: typeof fetch }).fetch = origFetch;
    if (origNavDescriptor) Object.defineProperty(globalThis, "navigator", origNavDescriptor);
    else delete (globalThis as Record<string, unknown>).navigator;
  });

  test("sendBeacon 接收（返回 true）→ 不回退 fetch；Blob 声明 CORS 安全 text/plain（body 仍为 JSON）", async () => {
    track.trackEvent("discount_click", { modelId: 1 });
    track.flushTrack();
    expect(beaconCalls).toHaveLength(1);
    expect(fetchCalls).toHaveLength(0);
    const { url, data } = beaconCalls[0];
    expect(url).toBe(ENDPOINT);
    expect(data).toBeInstanceOf(Blob);
    // CORS 安全列表 MIME（text/plain）避免跨域预检；运行时可能追加 charset，用前缀断言
    expect((data as Blob).type.startsWith("text/plain")).toBe(true);
    const parsed = JSON.parse(await (data as Blob).text());
    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0].name).toBe("discount_click");
  });

  test("sendBeacon 拒收（返回 false）→ 回退 fetch，事件不丢", () => {
    beaconResult = false;
    track.trackEvent("discount_click", { modelId: 2 });
    track.flushTrack();
    expect(beaconCalls).toHaveLength(1);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(ENDPOINT);
    const body = JSON.parse(String(fetchCalls[0].init?.body));
    expect(body.events).toHaveLength(1);
    expect(body.events[0].props.modelId).toBe(2);
  });

  test("navigator.sendBeacon 不存在 → 直接走 fetch", () => {
    Object.defineProperty(globalThis, "navigator", {
      value: {},
      configurable: true,
      writable: true,
    });
    track.trackEvent("discount_impression", { modelId: 3 });
    track.flushTrack();
    expect(beaconCalls).toHaveLength(0);
    expect(fetchCalls).toHaveLength(1);
    const body = JSON.parse(String(fetchCalls[0].init?.body));
    expect(body.events[0].name).toBe("discount_impression");
  });
});