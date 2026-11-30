/**
 * 发布准备脚本：调用 git-cliff 把未发布的 conventional commits 渲染成
 * CHANGELOG.md 的新段落，并把 package.json 的版本号提升到位。
 * 段落的解析、归一化与插入等纯函数在 `src/utils/changelog.ts`。
 *
 * 常规发版跑在 GitHub Actions 上（.github/workflows/prepare.yml），本地不需要
 * 安装 git-cliff；本脚本只把 git-cliff 当子进程调用，缺席时以中文报错退出。
 *
 * 用法：
 * - `bun scripts/prepare.ts 3.1.5`             生成段落并写盘（CI 使用）
 * - `bun scripts/prepare.ts 3.1.5 --dry-run`   只把段落打到 stdout，不落盘
 * - `bun scripts/prepare.ts --tag-message 3.1.5`
 *                                              从已提交的 CHANGELOG.md 提取附注标签的正文
 */

import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
    buildSection,
    bumpPackageVersion,
    extractSection,
    insertSection,
    tagMessageBody,
    validateVersion,
    VERSION_PATTERN,
} from "@/utils/changelog";

const run = promisify(execFile);

/** 脚本操作的两个文件都在仓库根部，路径按脚本自身位置推算，不依赖调用时的 cwd。 */
const repoRoot = join(import.meta.dirname, "..");
const CLIFF_CONFIG = join(repoRoot, "cliff.toml");
const CHANGELOG_PATH = join(repoRoot, "CHANGELOG.md");
const MANIFEST_PATH = join(repoRoot, "package.json");

/** 生成模式：渲染段落并写盘；dry-run 时只打到 stdout。 */
async function generate(version: string, dryRun: boolean): Promise<void> {
    const rendered = await run(
        "git-cliff",
        ["--config", CLIFF_CONFIG, "--unreleased"],
        {
            cwd: repoRoot,
        }
    ).catch((error: unknown) => {
        const stderr = (error as { stderr?: string }).stderr;
        throw new Error(
            undefined !== stderr && "" !== stderr.trim()
                ? stderr.trim()
                : `git-cliff 执行失败：${String(error)}`
        );
    });

    const section = buildSection(rendered.stdout, version, Date.now());
    if (dryRun) {
        process.stdout.write(`${section}\n`);
        return;
    }

    // 先读并校验版本提升，再做任何写盘：重跑同版本等非法输入不留下半成品。
    const manifest = await readFile(MANIFEST_PATH, "utf8");
    const bumped = bumpPackageVersion(manifest, version);

    const changelog = await readFile(CHANGELOG_PATH, "utf8");
    await writeFile(CHANGELOG_PATH, insertSection(changelog, version, section));
    await writeFile(MANIFEST_PATH, bumped);

    process.stdout.write(`已生成 ${version} 的 changelog 段落并提升版本号。\n`);
}

/** 标签注释模式：从已提交的 CHANGELOG.md 里提取正文，打到 stdout。 */
async function tagMessage(version: string): Promise<void> {
    const changelog = await readFile(CHANGELOG_PATH, "utf8");
    const section = extractSection(changelog, version);
    if (section === undefined) {
        throw new Error(`CHANGELOG.md 里没有 ${version} 的段落`);
    }
    process.stdout.write(`${tagMessageBody(section)}\n`);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if ("--tag-message" === args[0]) {
        const version = args[1] ?? "";
        validateVersion(version);
        return tagMessage(version);
    }
    const dryRun = args.includes("--dry-run");
    // 合法版本优先；没有匹配时取第一个非旗标参数，让报错带上用户实际输入。
    const version =
        args.find(arg => VERSION_PATTERN.test(arg)) ??
        args.find(arg => !arg.startsWith("-")) ??
        "";
    validateVersion(version);
    return generate(version, dryRun);
}

// 只在直接执行时跑主流程；被其他模块 import 时保持无副作用。
const invokedDirectly =
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
    main().catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        // CI 里加注解前缀，失败会直接标在 Actions 运行页上。
        console.error(
            `${"true" === process.env.CI ? "::error::" : ""}${message}`
        );
        process.exitCode = 1;
    });
}
