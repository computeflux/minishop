import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DiscountInfo } from "@/lib/discount";
import {
  discountCountdown,
  discountOffPct,
  formatCountdownCompact,
  formatDiscountPct,
} from "@/lib/discount";
import { trackEvent } from "@/shared/lib/track";

/**
 * 折扣强化展示组件（工作项 wi-1796829002-da84：shop 折扣明显一些）。
 *
 * 组成：醒目折扣徽标（A/B 两样式）+ 划线原价 + 每 M 节省金额 + 限时倒计时。
 * 徽标文案为「优惠比例」（省百分之几）：discount.pct 是「当前价占原价的百分比」
 *（$6 vs $10 → 60），展示与埋点统一换算为 100 - pct（→ 40% OFF / offPct: 40），
 * 避免文案口径与计算口径相反导致夸大折扣。
 * - A/B：solid（实心渐变）/ outline（描边）由商品 seed 确定性分配，
 *   曝光/点击埋点携带 variant，用于上线后转化对比验证；
 * - 移动端：flex-wrap 自动换行，字号 sm: 起放大，小屏不溢出；
 * - 倒计时：仅在 meta.discountEndsAt 存在且未过期时显示，挂载后每秒刷新
 *   （SSR 首帧不渲染倒计时，避免 hydration 文本不一致）；
 * - 埋点：曝光去重（discount_impression）+ 点击（discount_click）。
 */
export function DiscountBadge({
  discount,
  modelId,
  endsAt,
}: {
  discount: DiscountInfo;
  /** 商品 ID（埋点用） */
  modelId?: number;
  /** 限时折扣截止时间（epoch ms，来自 meta.discountEndsAt） */
  endsAt?: number | null;
}) {
  const { t } = useTranslation();
  // 挂载后才计算倒计时，避免 SSR/CSR 文本不一致
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    trackEvent("discount_impression", {
      modelId: modelId ?? null,
      variant: discount.variant,
      offPct: Math.round(discountOffPct(discount.pct)),
      basis: discount.basis,
    });
    if (endsAt == null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [modelId, discount.variant, discount.pct, discount.basis, endsAt]);

  const cd =
    now != null && endsAt != null ? discountCountdown(endsAt, now) : null;
  const showCountdown = cd != null && !cd.expired;
  // 徽标展示「优惠比例」= 100 - 价格占比（pct=60 → 显示 40% OFF）
  const offPctText = formatDiscountPct(discountOffPct(discount.pct));
  const savingsText = Number(discount.savings.toFixed(2));
  const solid = discount.variant === "solid";

  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-1"
      data-discount-variant={discount.variant}
      onPointerDown={() =>
        trackEvent("discount_click", {
          modelId: modelId ?? null,
          variant: discount.variant,
          offPct: Math.round(discountOffPct(discount.pct)),
        })
      }
    >
      {/* 折扣徽标 — 主视觉，A/B 两样式 */}
      <span
        className={
          "num inline-flex shrink-0 items-center whitespace-nowrap px-2 py-0.5 text-sm font-bold leading-5 sm:px-2.5 sm:text-base " +
          (solid
            ? "bg-gradient-to-r from-rose-500 to-orange-500 text-white shadow-[0_0_14px_rgba(244,63,94,0.35)]"
            : "border border-rose-400/70 bg-rose-500/10 text-rose-300")
        }
      >
        {t("minishop.model.discount_off", "{{pct}}% OFF", { pct: offPctText })}
      </span>

      {/* 划线原价 */}
      <span className="num text-[11px] text-white/35 line-through decoration-rose-400/60 sm:text-xs">
        ${discount.listPrice}
      </span>

      {/* 节省金额 */}
      <span className="num text-[11px] font-medium text-emerald-300 sm:text-xs">
        {t("minishop.model.save_per_m", "省 ${{amt}}/M", { amt: savingsText })}
      </span>

      {/* 限时倒计时 */}
      {showCountdown ? (
        <span className="num inline-flex shrink-0 items-center whitespace-nowrap border border-amber-400/50 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 sm:text-[11px]">
          {t("minishop.model.ends_in", "{{time}}后截止", {
            time: formatCountdownCompact(cd),
          })}
        </span>
      ) : null}
    </div>
  );
}