import { describe, expect, it } from "vitest";
import {
    buildSection,
    bumpPackageVersion,
    compareVersions,
    extractSection,
    insertSection,
    parseRendered,
    releaseDate,
    renderBlocks,
    tagMessageBody,
    validateVersion,
} from "@/utils/changelog";

/** 与仓库真实文件同构的 CHANGELOG 前几段，用于插入与提取的用例。 */
const CHANGELOG = [
    "# 变更日志",
    "",
    "本文件记录 **Bangumi Open** 扩展的所有重要改动。",
    "",
    "## [3.1.4] - 2026-11-30",
    "",
    "### 新增",
    "",
    "- bgm.tv 每日放送会把最近一次成功的数据落盘。",
    "",
    "## [3.1.3] - 2026-11-2",
    "",
    "### 变更",
    "",
    "- 来源提示条标出「bgm.tv 不可用」。",
    "",
].join("\n");

describe("validateVersion", () => {
    it("接受 x.y.z 形式", () => {
        expect(() => validateVersion("3.1.5")).not.toThrow();
    });

    it("拒绝带 v 前缀、带后缀与缺段的版本", () => {
        for (const version of ["v3.1.5", "3.1.5.beta.1", "3.1", ""]) {
            expect(() => validateVersion(version)).toThrow(version);
        }
    });
});

describe("compareVersions", () => {
    it("按数值逐段比较，不做字符串比较", () => {
        expect(compareVersions("3.1.10", "3.1.9")).toBeGreaterThan(0);
        expect(compareVersions("3.0.0", "3.1.0")).toBeLessThan(0);
        expect(compareVersions("3.1.5", "3.1.5")).toBe(0);
    });
});

describe("parseRendered", () => {
    it("只认 `### ` 与 `- ` 行，忽略占位标题与空行", () => {
        const blocks = parseRendered(
            [
                "",
                "## [未发布]",
                "",
                "### 修复",
                "",
                "- 普通修复",
                "",
                "### 新增",
                "",
                "- 新功能",
            ].join("\n")
        );
        expect(blocks).toEqual([
            { heading: "修复", entries: ["普通修复"] },
            { heading: "新增", entries: ["新功能"] },
        ]);
    });
});

describe("renderBlocks", () => {
    it("丢弃空分组，按 新增→变更→修复 的公认顺序重排", () => {
        const body = renderBlocks([
            { heading: "修复", entries: ["修复一"] },
            { heading: "变更", entries: ["调整一"] },
            { heading: "新增", entries: [] },
        ]);
        expect(body).toBe("### 变更\n\n- 调整一\n\n### 修复\n\n- 修复一");
    });

    it("全是空分组时返回空串", () => {
        expect(renderBlocks([{ heading: "新增", entries: [] }])).toBe("");
    });
});

describe("buildSection", () => {
    it("渲染 `## [版本] - 日期` 标题并按公认顺序排列分组", () => {
        const raw = [
            "### 修复",
            "",
            "- 修复一",
            "",
            "### 新增",
            "",
            "- 新功能",
            "",
            "### 变更",
            "",
            "",
        ].join("\n");
        const section = buildSection(raw, "3.1.5", Date.UTC(2026, 10, 30, 8));
        expect(section).toBe(
            [
                "## [3.1.5] - 2026-11-30",
                "",
                "### 新增",
                "",
                "- 新功能",
                "",
                "### 修复",
                "",
                "- 修复一",
            ].join("\n")
        );
    });

    it("没有任何条目时抛出可读的错误", () => {
        expect(() => buildSection("### 新增\n", "3.1.5", Date.now())).toThrow(
            "3.1.5"
        );
    });
});

describe("releaseDate", () => {
    it("按 UTC+8 取日界，不补零", () => {
        // UTC 2026-11-30 20:00 是北京时间 2026-12-1 凌晨 4 点。
        expect(releaseDate(Date.UTC(2026, 10, 30, 20))).toBe("2026-12-1");
        // UTC 2026-11-30 15:30 是北京时间 23:30，仍是同一天。
        expect(releaseDate(Date.UTC(2026, 10, 30, 15, 30))).toBe("2026-11-30");
    });
});

describe("extractSection", () => {
    it("取出首个段落直到下一个标题", () => {
        const section = extractSection(CHANGELOG, "3.1.4");
        expect(section).toContain("## [3.1.4] - 2026-11-30");
        expect(section).toContain("bgm.tv 每日放送");
        expect(section).not.toContain("## [3.1.3]");
    });

    it("最后一个段落取到文件尾", () => {
        const section = extractSection(CHANGELOG, "3.1.3");
        expect(section).toContain("「bgm.tv 不可用」");
    });

    it("找不到版本时返回 undefined", () => {
        expect(extractSection(CHANGELOG, "9.9.9")).toBeUndefined();
    });
});

describe("insertSection", () => {
    it("插到前言之后、现有段落之前", () => {
        const section = "## [3.1.5] - 2026-12-1\n\n### 新增\n\n- 新功能";
        const updated = insertSection(CHANGELOG, "3.1.5", section);
        expect(updated).toContain(
            "本文件记录 **Bangumi Open** 扩展的所有重要改动。\n\n## [3.1.5]"
        );
        expect(updated.indexOf("## [3.1.5]")).toBeLessThan(
            updated.indexOf("## [3.1.4]")
        );
    });

    it("同版本旧段落被替换，不会出现两份", () => {
        const section = "## [3.1.4] - 2026-11-30\n\n### 新增\n\n- 重写后的条目";
        const updated = insertSection(CHANGELOG, "3.1.4", section);
        expect(updated.match(/## \[3\.1\.4\]/g)).toHaveLength(1);
        expect(updated).toContain("重写后的条目");
        expect(updated).not.toContain("bgm.tv 每日放送");
    });
});

describe("tagMessageBody", () => {
    it("去掉标题行，保留分组正文", () => {
        const body = tagMessageBody(
            "## [3.1.5] - 2026-12-1\n\n### 新增\n\n- 新功能"
        );
        expect(body).toBe("### 新增\n\n- 新功能");
    });

    it("只有标题的段落抛出错误", () => {
        expect(() => tagMessageBody("## [3.1.5] - 2026-12-1")).toThrow("正文");
    });
});

describe("bumpPackageVersion", () => {
    const manifest = JSON.stringify(
        { name: "bangumiopen", version: "3.1.4" },
        null,
        4
    );

    it("提升版本号并保留缩进、键顺序与末尾换行", () => {
        const updated = bumpPackageVersion(`${manifest}\n`, "3.2.0");
        expect(JSON.parse(updated)).toEqual({
            name: "bangumiopen",
            version: "3.2.0",
        });
        expect(updated).toBe(
            '{\n    "name": "bangumiopen",\n    "version": "3.2.0"\n}\n'
        );
    });

    it("文件末尾没有换行时不额外补", () => {
        expect(bumpPackageVersion(manifest, "3.2.0").endsWith("\n")).toBe(
            false
        );
    });

    it("新版本不大于当前版本时抛出错误", () => {
        expect(() => bumpPackageVersion(manifest, "3.1.4")).toThrow("3.1.4");
        expect(() => bumpPackageVersion(manifest, "3.0.0")).toThrow();
    });

    it("缺少 version 字段时抛出错误", () => {
        expect(() => bumpPackageVersion("{}", "3.2.0")).toThrow("version");
    });
});
