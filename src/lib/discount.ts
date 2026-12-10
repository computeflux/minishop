/**
 * 折扣纯逻辑 — 零依赖，可用 `bun test` 直接单测。
 *
 * 背景（工作项 wi-1796829002-da84：shop 折扣明显一些）：
 * 店铺商品的原价（listInPrice / listOutPrice，$/M）存于链上模型 meta，
 * 当前价为链上 points（1e6 points = $1）。折扣 = 当前价 / 原价。
 *
 * 本模块聚合：折扣计算、A/B 变体分配、限时倒计时解析与格式化。
 * UI 组件（DiscountBadge 等）只负责渲染，不在组件里写计算逻辑。
 */

/** A/B 变体：solid = 实心渐变徽标，outline = 描边徽标（用于转化数据对比）。 */
export type DiscountVariant = "solid" | "outline";

/** 一次折扣计算的中间结果（不含 A/B 变体）。 */
export interface DiscountCalc {
  /** 折扣率（0, 100），如 60 表示当前价为原价的 60% */
  pct: number;
  /** 当前价 $/M（points / 1e6） */
  currentPrice: number;
  /** 每 1M tokens 节省（$） */
  savings: number;
}

/** 商品卡片/详情页使用的完整折扣信息。 */
export interface DiscountInfo extends DiscountCalc {
  /** 原价 $/M */
  listPrice: number;
  /** 折扣依据：in = 按输入价对比，out = 按输出价对比 */
  basis: "in" | "out";
  /** A/B 变体（按种子哈希确定性分配，同一商品恒定） */
  variant: DiscountVariant;
}

/** 参与折扣计算的模型字段（结构兼容 ModelInfoV2）。 */
export interface DiscountModelLike {
  Name?: string;
  InPrice?: string | number | null;
  OutPrice?: string | number | null;
}

/** 参与折扣计算的 meta 字段（结构兼容 ModelMeta）。 */
export interface DiscountMetaLike {
  listInPrice?: number;
  listOutPrice?: number;
  /** 限时折扣截止时间（epoch ms；兼容数字字符串）。缺省 = 不限时。 */
  discountEndsAt?: number | string;
}

/**
 * 折扣计算 — 当前价（链上 points，1e6 = $1）对比原价（$/M）。
 *
 * 返回 null（不显示折扣）的情形：
 * - 原价缺失 / 非有限数 / ≤ 0；
 * - 当前价缺失 / 非有限数 / ≤ 0；
 * - 当前价 ≥ 原价（没有优惠，避免噪音）。
 */
export function computeDiscount(
  current: string | number | undefined | null,
  list: number | undefined | null
): DiscountCalc | null {
  if (list == null || !Number.isFinite(list) || list <= 0) return null;
  const c = Number(current) / 1e6;
  if (!Number.isFinite(c) || c <= 0) return null;
  if (c >= list) return null;
  return { pct: (c / list) * 100, currentPrice: c, savings: list - c };
}

/**
 * A/B 变体分配 — FNV-1a 32 位哈希，确定性：同一 seed 永远同一变体，
 * 不同商品约各占一半。用于「折扣标签样式 A/B 验证」。
 */
export function discountVariant(seed: string | number | null | undefined): DiscountVariant {
  const s = seed == null ? "" : String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 2 === 0 ? "solid" : "outline";
}

/**
 * 从模型 + meta 中挑选要展示的折扣：优先按输入价对比原价，
 * 无输入原价（或无折扣）则退回输出价；均无则返回 null。
 *
 * @param seed A/B 变体种子（一般传商品 ID 或名称），缺省用模型名。
 */
export function pickModelDiscount(
  model: DiscountModelLike,
  meta: DiscountMetaLike | undefined | null,
  seed?: string | number | null
): DiscountInfo | null {
  const m = meta ?? {};
  const inCalc = computeDiscount(model.InPrice, m.listInPrice);
  const outCalc = inCalc ? null : computeDiscount(model.OutPrice, m.listOutPrice);
  const calc = inCalc ?? outCalc;
  if (!calc) return null;
  const listPrice = inCalc ? Number(m.listInPrice) : Number(m.listOutPrice);
  return {
    pct: calc.pct,
    currentPrice: calc.currentPrice,
    savings: calc.savings,
    listPrice,
    basis: inCalc ? "in" : "out",
    variant: discountVariant(seed ?? model.Name ?? ""),
  };
}

/** 折扣率展示格式：整数不带小数点，非整数保留 1 位（58.73 → "58.7"）。 */
export function formatDiscountPct(pct: number): string {
  if (!Number.isFinite(pct)) return "0";
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * 优惠比例（省百分之几）= 100 - 价格占比 pct。
 * pct=60（当前价为原价 60%）→ off=40（省 40%），用于 "% OFF" 文案与埋点，
 * 避免文案口径（省 X%）与计算口径（付 X%）相反导致夸大折扣。
 */
export function discountOffPct(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, 100 - pct));
}

/** 解析 meta 中的限时折扣截止时间（epoch ms）；非法/缺省返回 null。 */
export function parseDiscountEndsAt(
  meta: DiscountMetaLike | undefined | null
): number | null {
  const raw = meta?.discountEndsAt;
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

/** 倒计时分解结果。 */
export interface DiscountCountdown {
  expired: boolean;
  /** 剩余毫秒（≥ 0） */
  msLeft: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * 倒计时分解 — endsAt 缺省/非法返回 null（不显示倒计时）；
 * 已过期返回 expired: true（调用方应隐藏倒计时）。
 */
export function discountCountdown(
  endsAtMs: number | null | undefined,
  nowMs: number
): DiscountCountdown | null {
  if (endsAtMs == null || !Number.isFinite(endsAtMs) || endsAtMs <= 0) return null;
  const msLeft = Math.max(0, endsAtMs - nowMs);
  const totalSec = Math.floor(msLeft / 1000);
  return {
    expired: msLeft <= 0,
    msLeft,
    days: Math.floor(totalSec / 86400),
    hours: Math.floor((totalSec % 86400) / 3600),
    minutes: Math.floor((totalSec % 3600) / 60),
    seconds: totalSec % 60,
  };
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * 倒计时紧凑文本（locale 中立）：
 * 超过 1 天 → "2d 03:04:05"；否则 → "03:04:05"。
 */
export function formatCountdownCompact(cd: DiscountCountdown): string {
  const hms = `${pad2(cd.hours)}:${pad2(cd.minutes)}:${pad2(cd.seconds)}`;
  return cd.days > 0 ? `${cd.days}d ${hms}` : hms;
}
/** datetime-local 输入值（"YYYY-MM-DDTHH:mm"，本地时区）→ epoch ms；空/非法返回 null。 */
export function parseDiscountEndsInput(value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** epoch ms → datetime-local 输入值（"YYYY-MM-DDTHH:mm"，本地时区）；非法返回空串。 */
export function formatDiscountEndsInput(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}