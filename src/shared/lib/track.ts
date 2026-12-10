/**
 * 轻量前端埋点 — 折扣点击/转化数据追踪（工作项 wi-1796829002-da84）。
 *
 * 设计约束：
 * - 零依赖：navigator.sendBeacon 优先（Blob 声明 CORS 安全的 text/plain、
 *   body 为 JSON，避免跨域预检静默失败），被拒收（返回 false）或不可用时
 *   回退 fetch(keepalive)，最终失败静默；
 * - 端点走构建期环境变量 `VITE_TRACK_ENDPOINT`；未配置时只入队 + console.debug，
 *   不向任何第三方发数据（验收：上线后折扣点击/转化数据可追踪）；
 * - SSR 安全：`typeof window === "undefined"` 时直接 no-op；
 * - 曝光去重：`*_impression` 事件按 name + modelId 每会话只记一次；
 * - 埋点永不影响主流程：所有外部调用包 try/catch；
 * - 页面卸载/后台自动 flush：模块加载即注册 pagehide / beforeunload /
 *   visibilitychange(hidden)，不足攒批阈值（10 条）的事件也不会丢失
 *  （显式 initTracking() 装配，teardownTracking() 可解绑，便于测试）。
 *
 * 事件约定：
 * - `discount_impression`：折扣曝光（props: modelId, variant, offPct, basis）
 * - `discount_click`：折扣区域点击（props: modelId, variant, offPct）
 * 后续转化事件（如 `model_chat_open`）可复用同一通道。
 */

export type TrackValue = string | number | boolean | null | undefined;

export interface TrackEvent {
  name: string;
  props: Record<string, TrackValue>;
  ts: number;
}

/** 批量上报阈值（攒够即发，减少请求数）。 */
const FLUSH_BATCH_SIZE = 10;

const queue: TrackEvent[] = [];
const seenImpressions = new Set<string>();
let endpointCache: string | undefined;
let endpointResolved = false;

function getEndpoint(): string | undefined {
  if (endpointResolved) return endpointCache;
  endpointResolved = true;
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    endpointCache = env?.VITE_TRACK_ENDPOINT || undefined;
  } catch {
    endpointCache = undefined;
  }
  return endpointCache;
}

/** 记录一个事件；曝光类事件自动去重。 */
export function trackEvent(
  name: string,
  props: Record<string, TrackValue> = {}
): void {
  if (typeof window === "undefined") return; // SSR no-op
  if (name.endsWith("_impression")) {
    const key = `${name}:${String(props.modelId ?? "")}`;
    if (seenImpressions.has(key)) return;
    seenImpressions.add(key);
  }
  queue.push({ name, props, ts: Date.now() });
  if (queue.length >= FLUSH_BATCH_SIZE) flushTrack();
}

/** 立即上报队列（页面卸载/攒批时调用）。 */
export function flushTrack(): void {
  if (queue.length === 0) return;
  const batch = queue.splice(0, queue.length);
  const url = getEndpoint();
  const body = JSON.stringify({ events: batch });
  if (!url) {
    // 未配置端点：本地留痕，便于开发调试与后续接入
    if (typeof console !== "undefined") {
      console.debug("[track]", batch.map((e) => e.name).join(", "));
    }
    return;
  }
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      // sendBeacon 返回 false 表示浏览器拒收（payload 超限/队列已满等），
      // 而本批事件已出队，必须回退 fetch，避免静默丢失。
      // 用 CORS 安全列表内的 text/plain 避免跨域预检：sendBeacon 无法完成
      // 预检，若用 application/json 跨域时会静默失败却仍返回 true（整批丢）；
      // body 仍是 JSON 字符串，服务端按内容直接解析即可。
      if (
        navigator.sendBeacon(
          url,
          new Blob([body], { type: "text/plain;charset=UTF-8" })
        )
      )
        return;
    }
    if (typeof fetch === "function") {
      void fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {
        /* 埋点失败静默 */
      });
    }
  } catch {
    /* 埋点失败静默 */
  }
}

/** 测试/开发用：清空队列与去重集合。 */
export function resetTracking(): void {
  queue.length = 0;
  seenImpressions.clear();
  endpointCache = undefined;
  endpointResolved = false;
}

/** 读取当前队列副本（测试/调试用，不消费队列）。 */
export function peekTrackQueue(): TrackEvent[] {
  return [...queue];
}

const visibilityHandler = (): void => {
  if (
    typeof document !== "undefined" &&
    document.visibilityState === "hidden"
  )
    flushTrack();
};

let listenersBound = false;

/**
 * 装配页面卸载/后台 flush 监听 — 保证单次会话事件不足攒批阈值时，
 * 页面关闭/切后台也能上报，不丢「折扣点击/转化」数据。
 * 模块加载时浏览器端自动调用一次；重复调用无副作用。
 */
export function initTracking(): void {
  if (listenersBound) return;
  if (
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  )
    return; // SSR / 无 DOM 环境 no-op
  listenersBound = true;
  window.addEventListener("pagehide", flushTrack);
  window.addEventListener("beforeunload", flushTrack);
  if (
    typeof document !== "undefined" &&
    typeof document.addEventListener === "function"
  )
    document.addEventListener("visibilitychange", visibilityHandler);
}

/** 解绑 flush 监听（测试/开发用；解绑后事件仅攒批，不再随页面卸载上报）。 */
export function teardownTracking(): void {
  if (!listenersBound) return;
  listenersBound = false;
  if (
    typeof window !== "undefined" &&
    typeof window.removeEventListener === "function"
  ) {
    window.removeEventListener("pagehide", flushTrack);
    window.removeEventListener("beforeunload", flushTrack);
  }
  if (
    typeof document !== "undefined" &&
    typeof document.removeEventListener === "function"
  )
    document.removeEventListener("visibilitychange", visibilityHandler);
}

// 浏览器端导入即自动装配（SSR 期 window 未定义，initTracking 内部 no-op）
initTracking();