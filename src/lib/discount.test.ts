import { describe, expect, test } from "bun:test";
import {
  computeDiscount,
  discountVariant,
  pickModelDiscount,
  formatDiscountPct,
  parseDiscountEndsAt,
  discountCountdown,
  formatCountdownCompact,
  parseDiscountEndsInput,
  formatDiscountEndsInput,
  discountOffPct,
} from "./discount";

describe("computeDiscount", () => {
  test("正常折扣：6 points（$6）vs 原价 $10 → 60%，省 $4", () => {
    const d = computeDiscount("6000000", 10);
    expect(d).not.toBeNull();
    expect(d!.pct).toBeCloseTo(60, 6);
    expect(d!.currentPrice).toBeCloseTo(6, 6);
    expect(d!.savings).toBeCloseTo(4, 6);
  });

  test("数字型当前价同样支持", () => {
    const d = computeDiscount(3000000, 12);
    expect(d!.pct).toBeCloseTo(25, 6);
    expect(d!.savings).toBeCloseTo(9, 6);
  });

  test("原价缺失 / ≤ 0 / 非有限 → null", () => {
    expect(computeDiscount("6000000", undefined)).toBeNull();
    expect(computeDiscount("6000000", null)).toBeNull();
    expect(computeDiscount("6000000", 0)).toBeNull();
    expect(computeDiscount("6000000", -5)).toBeNull();
    expect(computeDiscount("6000000", Number.NaN)).toBeNull();
  });

  test("当前价缺失 / 0 / 负数 / 非法 → null", () => {
    expect(computeDiscount(undefined, 10)).toBeNull();
    expect(computeDiscount(null, 10)).toBeNull();
    expect(computeDiscount("0", 10)).toBeNull();
    expect(computeDiscount("-1000000", 10)).toBeNull();
    expect(computeDiscount("abc", 10)).toBeNull();
  });

  test("当前价 ≥ 原价（无优惠）→ null，不显示折扣", () => {
    expect(computeDiscount("10000000", 10)).toBeNull(); // 相等
    expect(computeDiscount("12000000", 10)).toBeNull(); // 更贵
  });

  test("极小折扣（99.9%）仍返回，由 UI 决定展示", () => {
    const d = computeDiscount("9990000", 10);
    expect(d).not.toBeNull();
    expect(d!.pct).toBeCloseTo(99.9, 6);
  });
});

describe("discountVariant（A/B 分配）", () => {
  test("确定性：同一 seed 永远同一变体", () => {
    for (const seed of ["gpt-4o", 1, 42, "shop-x#7", ""]) {
      const v = discountVariant(seed);
      expect(v).toBe(discountVariant(seed));
    }
  });

  test("只返回 solid / outline 两种变体", () => {
    for (let i = 0; i < 200; i++) {
      const v = discountVariant(i);
      expect(["solid", "outline"]).toContain(v);
    }
  });

  test("不同 seed 大致对半分布（A/B 各占约一半）", () => {
    let solid = 0;
    for (let i = 0; i < 1000; i++) {
      if (discountVariant(i) === "solid") solid++;
    }
    expect(solid).toBeGreaterThan(350);
    expect(solid).toBeLessThan(650);
  });

  test("null / undefined seed 不抛错", () => {
    expect(["solid", "outline"]).toContain(discountVariant(null));
    expect(["solid", "outline"]).toContain(discountVariant(undefined));
  });
});

describe("pickModelDiscount", () => {
  const model = { Name: "test-model", InPrice: "6000000", OutPrice: "12000000" };

  test("优先按输入价对比原价", () => {
    const d = pickModelDiscount(model, { listInPrice: 10, listOutPrice: 20 }, 1);
    expect(d).not.toBeNull();
    expect(d!.basis).toBe("in");
    expect(d!.listPrice).toBe(10);
    expect(d!.pct).toBeCloseTo(60, 6);
  });

  test("无输入原价时退回输出价", () => {
    const d = pickModelDiscount(model, { listOutPrice: 24 }, 1);
    expect(d).not.toBeNull();
    expect(d!.basis).toBe("out");
    expect(d!.listPrice).toBe(24);
    expect(d!.pct).toBeCloseTo(50, 6);
  });

  test("输入原价存在但无折扣（当前价 ≥ 原价）时仍退回输出价", () => {
    const d = pickModelDiscount(
      { Name: "m", InPrice: "10000000", OutPrice: "6000000" },
      { listInPrice: 5, listOutPrice: 12 },
      1
    );
    expect(d).not.toBeNull();
    expect(d!.basis).toBe("out");
  });

  test("均无原价 / meta 缺失 → null", () => {
    expect(pickModelDiscount(model, {}, 1)).toBeNull();
    expect(pickModelDiscount(model, undefined, 1)).toBeNull();
    expect(pickModelDiscount(model, null, 1)).toBeNull();
  });

  test("A/B 变体由 seed 确定性分配；缺省 seed 用模型名", () => {
    const d1 = pickModelDiscount(model, { listInPrice: 10 }, 7);
    const d2 = pickModelDiscount(model, { listInPrice: 10 }, 7);
    expect(d1!.variant).toBe(d2!.variant);
    const d3 = pickModelDiscount(model, { listInPrice: 10 });
    const d4 = pickModelDiscount({ ...model }, { listInPrice: 10 });
    expect(d3!.variant).toBe(d4!.variant); // 同名模型 → 同变体
  });
});

describe("formatDiscountPct", () => {
  test("整数折扣不带小数点", () => {
    expect(formatDiscountPct(60)).toBe("60");
    expect(formatDiscountPct(100)).toBe("100");
  });

  test("非整数保留 1 位小数", () => {
    expect(formatDiscountPct(58.73)).toBe("58.7");
    expect(formatDiscountPct(42.5)).toBe("42.5");
  });

  test("非法值回退 0", () => {
    expect(formatDiscountPct(Number.NaN)).toBe("0");
    expect(formatDiscountPct(Number.POSITIVE_INFINITY)).toBe("0");
  });
});

describe("parseDiscountEndsAt", () => {
  test("合法 epoch ms 透传（数字与数字字符串）", () => {
    expect(parseDiscountEndsAt({ discountEndsAt: 1893456000000 })).toBe(1893456000000);
    expect(parseDiscountEndsAt({ discountEndsAt: "1893456000000" })).toBe(1893456000000);
  });

  test("缺省 / 空 / 非法 / ≤ 0 → null", () => {
    expect(parseDiscountEndsAt({})).toBeNull();
    expect(parseDiscountEndsAt(undefined)).toBeNull();
    expect(parseDiscountEndsAt({ discountEndsAt: "" })).toBeNull();
    expect(parseDiscountEndsAt({ discountEndsAt: "abc" })).toBeNull();
    expect(parseDiscountEndsAt({ discountEndsAt: 0 })).toBeNull();
    expect(parseDiscountEndsAt({ discountEndsAt: -1 })).toBeNull();
  });
});

describe("discountCountdown / formatCountdownCompact", () => {
  const now = 1_000_000_000_000;

  test("未来时间 → 正确分解天/时/分/秒", () => {
    // 2 天 3 小时 4 分 5 秒 = 183845000 ms
    const cd = discountCountdown(now + 183_845_000, now);
    expect(cd).not.toBeNull();
    expect(cd!.expired).toBe(false);
    expect(cd!.days).toBe(2);
    expect(cd!.hours).toBe(3);
    expect(cd!.minutes).toBe(4);
    expect(cd!.seconds).toBe(5);
    expect(formatCountdownCompact(cd!)).toBe("2d 03:04:05");
  });

  test("不足 1 天 → 不带天前缀", () => {
    const cd = discountCountdown(now + 3661000, now); // 1h 1m 1s
    expect(cd!.days).toBe(0);
    expect(formatCountdownCompact(cd!)).toBe("01:01:01");
  });

  test("已过期 → expired: true，msLeft 钳制为 0", () => {
    const cd = discountCountdown(now - 5000, now);
    expect(cd!.expired).toBe(true);
    expect(cd!.msLeft).toBe(0);
  });

  test("endsAt 缺省 / 非法 → null（不显示倒计时）", () => {
    expect(discountCountdown(null, now)).toBeNull();
    expect(discountCountdown(undefined, now)).toBeNull();
    expect(discountCountdown(0, now)).toBeNull();
    expect(discountCountdown(Number.NaN, now)).toBeNull();
  });
});
describe("parseDiscountEndsInput / formatDiscountEndsInput（卖家表单）", () => {
  test("datetime-local 值 → epoch ms（本地时区解析）", () => {
    const ms = parseDiscountEndsInput("2026-10-03T10:30");
    expect(ms).not.toBeNull();
    const d = new Date(ms!);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(9); // 10 月
    expect(d.getDate()).toBe(3);
    expect(d.getHours()).toBe(10);
    expect(d.getMinutes()).toBe(30);
  });

  test("空 / 非法输入 → null", () => {
    expect(parseDiscountEndsInput("")).toBeNull();
    expect(parseDiscountEndsInput("   ")).toBeNull();
    expect(parseDiscountEndsInput("not-a-date")).toBeNull();
  });

  test("epoch ms → datetime-local 值，可往返", () => {
    const ms = parseDiscountEndsInput("2026-12-31T23:59")!;
    expect(formatDiscountEndsInput(ms)).toBe("2026-12-31T23:59");
    expect(parseDiscountEndsInput(formatDiscountEndsInput(ms))).toBe(ms);
  });

  test("非法 ms → 空串", () => {
    expect(formatDiscountEndsInput(null)).toBe("");
    expect(formatDiscountEndsInput(0)).toBe("");
    expect(formatDiscountEndsInput(Number.NaN)).toBe("");
  });
});
describe("discountOffPct（文案口径换算：价格占比 → 优惠比例）", () => {
  test("pct=60（付 60%）→ off=40（40% OFF），不与「省 $4/M」矛盾", () => {
    const d = computeDiscount("6000000", 10)!; // $6 vs $10：pct=60，savings=4
    expect(d.pct).toBeCloseTo(60, 6);
    expect(discountOffPct(d.pct)).toBeCloseTo(40, 6);
    // 口径自洽：优惠比例 × 原价 ≈ 节省金额
    expect((discountOffPct(d.pct) / 100) * 10).toBeCloseTo(d.savings, 6);
  });

  test("边界：pct=100（无折扣）→ 0；pct=0（免费）→ 100", () => {
    expect(discountOffPct(100)).toBe(0);
    expect(discountOffPct(0)).toBe(100);
  });

  test("钳制到 [0, 100]，非法值回退 0", () => {
    expect(discountOffPct(-5)).toBe(100);
    expect(discountOffPct(120)).toBe(0);
    expect(discountOffPct(Number.NaN)).toBe(0);
  });
});