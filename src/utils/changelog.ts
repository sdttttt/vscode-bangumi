/**
 * 发版 changelog 的纯函数层：解析 git-cliff 的原始渲染、归一化成与手写
 * 段落同构的文本，以及 CHANGELOG.md / package.json 的文本变换。
 *
 * 供 `scripts/prepare.ts`（CLI 壳）与 `src/test/unit/utils/` 使用，
 * 不依赖 Node.js 与 `vscode`，不执行任何 IO。
 */

import { toBilibiliTime } from "@/utils/clock";

/** 正式版本必须是 `x.y.z`；补丁与预发布标签（`v2.2.8.patch7` 之类）不走本流程。 */
export const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

/** 分组的固定顺序：重大变更置顶，其余按 Keep a Changelog 的公认顺序。 */
const SECTION_ORDER = ["重大变更", "新增", "变更", "修复"];

/**
 * 校验版本号形式；不合法时抛出带原值的中文错误。
 *
 * @param version 待校验的版本号。
 */
export function validateVersion(version: string): void {
    if (!VERSION_PATTERN.test(version)) {
        throw new Error(
            `版本号必须是 x.y.z 形式，收到：${version || "（空）"}`
        );
    }
}

/**
 * 按数值逐段比较两个 `x.y.z` 版本号。
 *
 * @param a 左侧版本号。
 * @param b 右侧版本号。
 * @returns `a - b` 的符号：正数、零或负数。
 */
export function compareVersions(a: string, b: string): number {
    const left = a.split(".").map(Number);
    const right = b.split(".").map(Number);
    for (let i = 0; 3 > i; i++) {
        if (left[i] !== right[i]) {
            return left[i] - right[i];
        }
    }
    return 0;
}

/** 渲染出来的一个 `### 分组` 及其条目。 */
export interface SectionBlock {
    readonly heading: string;
    readonly entries: string[];
}

/**
 * 把 git-cliff 的原始输出解析成结构化分组。
 *
 * 模板的空行形状不可控，这里只认行首标记：`### ` 开组、`- ` 收条目，
 * 其余行（含占位标题与空行）一律忽略。
 *
 * @param raw git-cliff 的 stdout。
 * @returns 按模板出现顺序排列的分组。
 */
export function parseRendered(raw: string): SectionBlock[] {
    const blocks: SectionBlock[] = [];
    for (const line of raw.split("\n")) {
        if (line.startsWith("### ")) {
            blocks.push({ heading: line.slice(4).trim(), entries: [] });
            continue;
        }
        if (line.startsWith("- ") && 0 < blocks.length) {
            blocks[blocks.length - 1].entries.push(line.slice(2).trim());
        }
    }
    return blocks;
}

/**
 * 把分组渲染成与手写段落同构的正文：空分组丢弃、按公认顺序重排。
 *
 * @param blocks 解析出的分组。
 * @returns 正文文本；没有任何条目时为空串。
 */
export function renderBlocks(blocks: readonly SectionBlock[]): string {
    const ordered = blocks
        .map((block, index) => ({ block, index }))
        .filter(({ block }) => 0 < block.entries.length)
        .sort((left, right) => {
            const rank = (heading: string): number => {
                const at = SECTION_ORDER.indexOf(heading);
                return 0 > at ? SECTION_ORDER.length : at;
            };
            return (
                rank(left.block.heading) - rank(right.block.heading) ||
                left.index - right.index
            );
        })
        .map(({ block }) => block);
    return ordered
        .map(
            block =>
                `### ${block.heading}\n\n${block.entries.map(entry => `- ${entry}`).join("\n")}`
        )
        .join("\n\n");
}

/**
 * 时刻所在的 UTC+8 日期的 `年-月-日` 文案。
 *
 * CHANGELOG 里的日期按发布当天算，CI 跑在 UTC 上，必须用固定偏移取日界，
 * 与 `src/utils/clock.ts` 的周番数据保持同一套时钟。不补零，与手写历史一致。
 *
 * @param now 毫秒时间戳。
 * @returns 形如 `2026-11-30` 的日期。
 */
export function releaseDate(now: number): string {
    const day = new Date(toBilibiliTime(now));
    return `${day.getUTCFullYear()}-${day.getUTCMonth() + 1}-${day.getUTCDate()}`;
}

/**
 * 由 git-cliff 的原始输出构造最终段落。
 *
 * @param raw git-cliff 的 stdout。
 * @param version 正在发布的版本号。
 * @param now 当前毫秒时间戳。
 * @returns 以 `## [版本] - 日期` 开头的完整段落。
 */
export function buildSection(
    raw: string,
    version: string,
    now: number
): string {
    const body = renderBlocks(parseRendered(raw));
    if ("" === body) {
        throw new Error(
            `没有用户可见的改动（feat/fix/perf/refactor），无法生成 ${version} 的段落`
        );
    }
    return `## [${version}] - ${releaseDate(now)}\n\n${body}`;
}

/**
 * 从 CHANGELOG.md 全文中取出指定版本的段落（含标题行）。
 *
 * @param changelog CHANGELOG.md 全文。
 * @param version 版本号。
 * @returns 段落文本（尾部空白已剪）；找不到时返回 undefined。
 */
export function extractSection(
    changelog: string,
    version: string
): string | undefined {
    const escaped = version.replace(/\./g, "\\.");
    const heading = new RegExp(`^## \\[${escaped}\\]\\s`, "m");
    const start = changelog.search(heading);
    if (0 > start) {
        return undefined;
    }
    const next = changelog.slice(start + 1).search(/^## \[/m);
    const end = 0 > next ? changelog.length : start + 1 + next;
    return changelog.slice(start, end).trimEnd();
}

/**
 * 把新段落插入 CHANGELOG.md：前言之后、第一个版本段落之前。
 *
 * 同版本的旧段落先移除再插入，重复执行结果不变（幂等）。
 *
 * @param changelog CHANGELOG.md 全文。
 * @param version 版本号。
 * @param section 待插入的完整段落。
 * @returns 插入后的全文。
 */
export function insertSection(
    changelog: string,
    version: string,
    section: string
): string {
    const old = extractSection(changelog, version);
    const stripped = old === undefined ? changelog : changelog.replace(old, "");
    const first = stripped.search(/^## \[/m);
    if (0 > first) {
        throw new Error("CHANGELOG.md 里找不到任何 `## [` 开头的版本段落");
    }
    const before = stripped.slice(0, first).replace(/\n+$/, "\n\n");
    return `${before}${section.trimEnd()}\n\n${stripped.slice(first)}`;
}

/**
 * 段落 → 附注标签的 message：去掉标题行，正文原样。
 *
 * @param section 完整段落。
 * @returns 标签注释正文。
 */
export function tagMessageBody(section: string): string {
    const body = section
        .split("\n")
        .slice(1)
        .join("\n")
        .replace(/^\n+/, "")
        .trimEnd();
    if ("" === body) {
        throw new Error("CHANGELOG 段落没有正文，无法生成标签注释");
    }
    return body;
}

/**
 * 把 package.json 文本的 version 提升为新版本。
 *
 * 保留原有的键顺序、4 空格缩进与末尾换行。
 *
 * @param text package.json 文本。
 * @param version 新版本号。
 * @returns 提升后的文本。
 */
export function bumpPackageVersion(text: string, version: string): string {
    const manifest = JSON.parse(text) as { version?: string };
    if ("string" !== typeof manifest.version) {
        throw new Error("package.json 里没有 version 字段");
    }
    if (0 >= compareVersions(version, manifest.version)) {
        throw new Error(
            `新版本 ${version} 必须大于当前版本 ${manifest.version}`
        );
    }
    manifest.version = version;
    return `${JSON.stringify(manifest, null, 4)}${text.endsWith("\n") ? "\n" : ""}`;
}
