/**
 * 银发互助桥纯逻辑测试（点 3：测试）
 * 运行：node --test tests/match.test.mjs
 *
 * 测试对象不是手抄副本：本文件直接抽取 index.html 中
 * __PURE_LOGIC_START__ ~ __PURE_LOGIC_END__ 区段（数据 + 纯逻辑）在 vm 中运行，
 * 因此测的正是线上演示跑的代码，改了 index.html 纯逻辑，测试自动跟上。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const m = html.match(/\/\* __PURE_LOGIC_START__[\s\S]*?\/\* __PURE_LOGIC_END__ \*\//);
assert.ok(m, "index.html 中应存在纯逻辑区标记");

const api = vm.runInNewContext(
  m[0] +
    "\n;({ matchScore, parseNL, slotCovers, areaDistrict, trustLevel, clampScore," +
    " canTransitionTrial, transitionTrial, validRating, SCORE_WEIGHTS, SKILLS, caregivers, demands });",
  { console }
);
const { matchScore, parseNL, slotCovers, areaDistrict, trustLevel, clampScore,
        canTransitionTrial, transitionTrial, validRating, SCORE_WEIGHTS, SKILLS } = api;

/** 构造一位“满配”护工夹具，个别用例只改一处，隔离验证单维扣分 */
function perfectCg(overrides = {}) {
  return {
    id: 999, name: "测试护工", age: 62, job: "测试职业", area: "幸福里社区",
    skills: ["做饭", "提醒服药", "散步陪伴"], slots: ["上午", "下午"],
    rate: 28, trust: { id: true, health: true, community: true },
    rating: 5.0, ratingCount: 10, services: 20, intro: "测试",
    ...overrides,
  };
}
const baseDemand = {
  skills: ["做饭", "提醒服药"], slots: ["上午"], area: "幸福里社区", budget: 30,
};

/* ---------- 匹配打分 ---------- */

test("正常匹配：全维度命中得 100 分", () => {
  const r = matchScore(perfectCg(), baseDemand);
  assert.equal(r.score, 100);
  assert.equal(r.warnings.length, 0);
  assert.ok(r.reasons.some((x) => x.includes("同社区")));
  assert.ok(r.reasons.some((x) => x.includes("技能命中 2/2")));
});

test("真实演示数据：孙美华对小陈家需求得 100 分", () => {
  const sun = api.caregivers.find((c) => c.name === "孙美华");
  const demand = api.demands.find((d) => d.id === 101);
  assert.ok(sun && demand, "演示数据应含孙美华与需求 101");
  assert.equal(matchScore(sun, demand).score, 100);
});

test("时段完全冲突：时段分归零并显式警告", () => {
  const r = matchScore(perfectCg({ slots: ["上午", "下午"] }),
                       { ...baseDemand, slots: ["夜间"] });
  assert.equal(r.score, 80); // 100 - 20（时段）
  assert.ok(r.warnings.some((x) => x.includes("时段不合")));
});

test("时段部分契合：按命中比例计分，理由只列命中时段，缺失时段显式警告", () => {
  const r = matchScore(perfectCg({ slots: ["上午"] }),
                       { ...baseDemand, slots: ["上午", "夜间"] });
  assert.equal(r.score, 100 - SCORE_WEIGHTS.slots + 10); // 命中 1/2 → +10
  assert.ok(r.reasons.some((x) => x.includes("时段契合：上午有空（+10 分）")));
  assert.ok(r.warnings.some((x) => x.includes("时段部分不合") && x.includes("夜间")));
});

test("时段精确覆盖：中午不由上午/下午推定命中（2026-12-08 截图矛盾回归）", () => {
  const r = matchScore(perfectCg({ slots: ["上午", "下午"] }),
                       { ...baseDemand, slots: ["中午", "下午"] });
  assert.equal(r.score, 100 - SCORE_WEIGHTS.slots + 10); // 只精确命中下午
  assert.ok(!r.reasons.some((x) => x.includes("中午、下午有空")));
  assert.ok(r.warnings.some((x) => x.includes("时段部分不合") && x.includes("中午")));
});

test("时段全天护工：覆盖全部需求时段得满分", () => {
  const r = matchScore(perfectCg({ slots: ["全天"] }),
                       { ...baseDemand, slots: ["中午", "下午"] });
  assert.equal(r.score, 100);
  assert.ok(!r.warnings.some((x) => x.includes("时段")));
});

test("时段单需求命中：得满分", () => {
  const r = matchScore(perfectCg({ slots: ["上午", "下午"] }),
                       { ...baseDemand, slots: ["下午"] });
  assert.equal(r.score, 100);
});

test("未指定时段：按未指定计分且无时段警告", () => {
  const r = matchScore(perfectCg(), { ...baseDemand, slots: [] });
  assert.ok(r.reasons.some((x) => x.includes("未指定时段")));
  assert.ok(!r.warnings.some((x) => x.includes("时段")));
});

test("预算低于时薪：预算分归零并标超预算", () => {
  const r = matchScore(perfectCg({ rate: 38 }), baseDemand); // 预算 30，38 > 33（110%）
  assert.equal(r.score, 85); // 100 - 15（预算）
  assert.ok(r.warnings.some((x) => x.includes("超出预算")));
});

test("时薪略超预算（≤110%）：给部分分并提示可协商", () => {
  const r = matchScore(perfectCg({ rate: 32 }), baseDemand); // 32 ≤ 33
  assert.equal(r.score, 100 - SCORE_WEIGHTS.budget + SCORE_WEIGHTS.budgetNear); // 93
  assert.ok(r.warnings.some((x) => x.includes("略超预算")));
});

test("社区不匹配：跨片区只给保底分并警告距离", () => {
  const r = matchScore(perfectCg({ area: "翠湖社区" }), baseDemand); // 北区 vs 中心区
  assert.equal(r.score, 100 - SCORE_WEIGHTS.areaSame + SCORE_WEIGHTS.areaCross); // 89
  assert.ok(r.warnings.some((x) => x.includes("距离较远")));
});

test("同片区不同社区：给片区分", () => {
  const r = matchScore(perfectCg({ area: "和平里社区" }), baseDemand); // 同属中心区
  assert.equal(r.score, 100 - SCORE_WEIGHTS.areaSame + SCORE_WEIGHTS.areaDistrict); // 95
  assert.ok(r.reasons.some((x) => x.includes("同片区")));
});

test("技能缺失：按命中比例计分并列出缺失技能", () => {
  const r = matchScore(perfectCg({ skills: ["陪诊"] }),
                       { ...baseDemand, skills: ["陪诊", "推轮椅"] });
  assert.equal(r.score, 100 - SCORE_WEIGHTS.skills + 15); // 命中 1/2 → 15 分
  assert.ok(r.warnings.some((x) => x.includes("缺少技能：推轮椅")));
});

test("信任未满级与新入驻口碑：部分分 + 提示", () => {
  const r = matchScore(
    perfectCg({ trust: { id: true, health: false, community: false }, rating: 0, ratingCount: 0, services: 0 }),
    baseDemand
  );
  // 信任 1/3 → round(1/3*10)=3；新入驻口碑 5
  assert.equal(r.score, 100 - SCORE_WEIGHTS.trust + 3 - SCORE_WEIGHTS.rating + SCORE_WEIGHTS.ratingNew);
  assert.ok(r.warnings.some((x) => x.includes("认证未满级")));
  assert.ok(r.reasons.some((x) => x.includes("新入驻")));
});

test("权重六维满分合计为 100", () => {
  const w = SCORE_WEIGHTS;
  assert.equal(w.skills + w.slots + w.areaSame + w.budget + w.trust + w.rating, 100);
});

test("时段覆盖规则：中午可由上午/下午覆盖，晚上不可", () => {
  assert.equal(slotCovers(["上午"], "中午"), true);
  assert.equal(slotCovers(["下午"], "中午"), true);
  assert.equal(slotCovers(["晚上"], "中午"), false);
  assert.equal(slotCovers(["全天"], "夜间"), true);
  assert.equal(slotCovers(["上午", "下午", "晚上"], "全天"), true); // ≥3 个时段视为可全天
  assert.equal(slotCovers(["上午"], "全天"), false);
});

test("区域与信任基础函数", () => {
  assert.equal(areaDistrict("幸福里社区"), "中心区");
  assert.equal(areaDistrict("不存在的社区"), "");
  assert.equal(trustLevel(perfectCg()), 3);
  assert.equal(trustLevel(perfectCg({ trust: { id: true, health: false, community: false } })), 1);
});

/* ---------- 大白话解析 ---------- */

test("需求解析六项提取：年龄/社区/自理/时段/预算/服务", () => {
  const f = parseNL("我妈82岁，住幸福里，一个人住，腿脚不太利索，上午需要人做饭和提醒吃药，预算30元");
  assert.equal(f.age, 82);
  assert.equal(f.area, "幸福里社区");
  assert.equal(f.care, "半自理");
  assert.deepEqual([...f.slots], ["上午"]);
  assert.equal(f.budget, 30);
  assert.ok(f.skills.includes("做饭"));
  assert.ok(f.skills.includes("提醒服药"));
});

test("解析漏词回归：「做一顿饭」必须识别为做饭", () => {
  const f = parseNL("中午帮老人做一顿饭就行");
  assert.ok(f.skills.includes("做饭"), `应识别做饭，实际: ${f.skills}`);
  assert.deepEqual([...f.slots], ["中午"]);
});

test("解析：全天收敛、多时段按出现顺序、独居推测标记", () => {
  assert.deepEqual([...parseNL("需要全天陪护，夜里也要有人").slots], ["全天"]);
  assert.deepEqual([...parseNL("下午陪散步，晚上陪聊天").slots], ["下午", "晚上"]);
  const guess = parseNL("老人一个人住，想找人陪聊天");
  assert.equal(guess.care, "半自理");
  assert.equal(guess.careGuess, true); // 推测必须打标，界面会提示核对
  assert.ok(guess.skills.includes("聊天陪伴"));
});

test("解析：识别不到的字段保持空，不编造", () => {
  const f = parseNL("想找个靠谱的人");
  assert.equal(f.age, null);
  assert.equal(f.budget, null);
  assert.equal(f.area, "");
  assert.equal(f.care, "");
  assert.equal(f.skills.length, 0);
});

test("解析出的技能必在技能表内", () => {
  const f = parseNL("陪诊、推轮椅、陪夜、散步、聊天、做饭、提醒服药都要");
  for (const s of f.skills) assert.ok(SKILLS.includes(s), `${s} 应在技能表内`);
  assert.equal(f.skills.length, 7);
});

/* ---------- 运行时不变量 ---------- */

test("不变量：匹配分钳制到 0-100", () => {
  assert.equal(clampScore(100), 100);
  assert.equal(clampScore(150), 100);
  assert.equal(clampScore(-5), 0);
  assert.equal(clampScore(87.6), 88);
  assert.equal(clampScore(NaN), 0); // 非法值兜底，不崩溃
});

test("不变量：试工状态机只允许 待确认→已确认→已完成", () => {
  assert.equal(canTransitionTrial("待确认", "已确认"), true);
  assert.equal(canTransitionTrial("已确认", "已完成"), true);
  assert.equal(canTransitionTrial("待确认", "已完成"), false); // 不许跳步
  assert.equal(canTransitionTrial("已完成", "已确认"), false); // 不许回退
  const tr = { status: "待确认" };
  assert.equal(transitionTrial(tr, "已完成"), false);
  assert.equal(tr.status, "待确认"); // 非法流转不改状态
  assert.equal(transitionTrial(tr, "已确认"), true);
  assert.equal(transitionTrial(tr, "已完成"), true);
  assert.equal(tr.status, "已完成");
});

test("不变量：评价分必须是 1-5 整数", () => {
  assert.equal(validRating(1), true);
  assert.equal(validRating(5), true);
  assert.equal(validRating(0), false);
  assert.equal(validRating(6), false);
  assert.equal(validRating(2.5), false);
  assert.equal(validRating("5"), false);
});
