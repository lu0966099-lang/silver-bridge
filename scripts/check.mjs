#!/usr/bin/env node
/**
 * 银发互助桥静态检查（点 2：静态分析）
 * 用法：node scripts/check.mjs
 * 检查项：
 *  1. index.html 内嵌 script 语法（node --check 等价：写临时文件后真实调用 node --check）
 *  2. 关键函数存在（纯逻辑 + DOM 入口）
 *  3. 纯逻辑区标记完整，且可在 vm 中独立运行（无 DOM 依赖）
 *  4. SCORE_WEIGHTS 六维满分合计 = 100
 *  5. 无调试残留：console.error / console.log / console.debug / debugger / alert
 *     （console.warn 仅允许出现在 invariant 不变量函数内）
 *  6. 演示数据虚构标注存在；无 TODO/FIXME 残留
 * 任一失败 exit 1，供本地与 CI 门禁共用。
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");

let failures = 0;
function ok(cond, label, detail = "") {
  if (cond) {
    console.log(`  ✓ ${label}`);
  } else {
    failures += 1;
    console.error(`  ✗ ${label}${detail ? " — " + detail : ""}`);
  }
}

console.log("[1/6] 内嵌 script 语法检查（node --check）");
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
ok(!!scriptMatch, "找到内嵌 <script> 块");
const scriptSrc = scriptMatch ? scriptMatch[1] : "";
if (scriptSrc) {
  const dir = mkdtempSync(join(tmpdir(), "silver-bridge-check-"));
  const tmpFile = join(dir, "extracted.js");
  writeFileSync(tmpFile, scriptSrc, "utf8");
  try {
    execFileSync(process.execPath, ["--check", tmpFile], { stdio: "pipe" });
    ok(true, "node --check 通过");
  } catch (e) {
    ok(false, "node --check 通过", String(e.stderr || e.message).trim().split("\n")[0]);
  }
}

console.log("[2/6] 关键函数存在");
const requiredFns = [
  // 纯逻辑
  "slotCovers", "areaDistrict", "trustLevel",
  "invariant", "clampScore", "canTransitionTrial", "transitionTrial", "validRating",
  "matchScore", "parseNL",
  // DOM 入口
  "go", "scoreRing", "caregiverCard", "renderFind", "openDetail", "closeDetail",
  "renderTrials", "renderMatches", "fillAreaSelect",
];
for (const fn of requiredFns) {
  ok(new RegExp(`function\\s+${fn}\\s*\\(`).test(scriptSrc), `function ${fn} 存在`);
}

console.log("[3/6] 纯逻辑区可独立运行（vm 沙箱，无 DOM）");
const pureMatch = scriptSrc.match(/\/\* __PURE_LOGIC_START__[\s\S]*?\/\* __PURE_LOGIC_END__ \*\//);
ok(!!pureMatch, "__PURE_LOGIC_START__ / __PURE_LOGIC_END__ 标记完整");
let api = null;
if (pureMatch) {
  try {
    api = vm.runInNewContext(
      pureMatch[0] + "\n;({ matchScore, parseNL, slotCovers, SCORE_WEIGHTS });",
      { console },
      { timeout: 2000 }
    );
    ok(true, "纯逻辑区在无 DOM 沙箱中运行成功");
  } catch (e) {
    ok(false, "纯逻辑区在无 DOM 沙箱中运行成功", e.message);
  }
}

console.log("[4/6] 评分权重合计 = 100");
if (api) {
  const w = api.SCORE_WEIGHTS;
  const total = w.skills + w.slots + w.areaSame + w.budget + w.trust + w.rating;
  ok(total === 100, `六维满分合计 ${total} === 100`);
  ok(w.slotsPartial < w.slots && w.areaCross < w.areaDistrict && w.areaDistrict < w.areaSame,
     "部分分档单调递减（slotsPartial<slots，areaCross<areaDistrict<areaSame）");
  ok(w.budgetNear < w.budget && w.ratingNew < w.rating, "预算/口碑部分分档低于满分档");
}

console.log("[5/6] 无调试残留");
for (const bad of ["console.error", "console.log", "console.debug", "debugger", "alert("]) {
  ok(!scriptSrc.includes(bad), `无 ${bad} 残留`);
}
// console.warn 只允许出现在 invariant 函数体内（不变量警告是设计行为，非调试残留）
const warnLines = scriptSrc.split("\n").filter((l) => l.includes("console.warn") && !l.trim().startsWith("*"));
const warnOutsideInvariant = warnLines.filter((l) => !l.includes('console.warn("[invariant]'));
ok(warnOutsideInvariant.length === 0, "console.warn 仅出现在 invariant 内",
   warnOutsideInvariant.join(" | "));

console.log("[6/6] 演示标注与残留标记");
ok(html.includes("虚构示例") || html.includes("示例数据"), "演示数据虚构标注存在");
ok(!/\bTODO\b|\bFIXME\b/.test(scriptSrc), "无 TODO/FIXME 残留");
ok(scriptSrc.includes("[纯逻辑]") && scriptSrc.includes("[DOM]"), "代码地图区段标记存在");

if (failures > 0) {
  console.error(`\n静态检查失败：${failures} 项未通过`);
  process.exit(1);
}
console.log("\n静态检查全部通过");
