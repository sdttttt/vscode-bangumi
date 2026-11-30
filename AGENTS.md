# 项目开发指引

这是一个 VS Code 扩展（`bangumiopen`），在 Webview 面板中展示 B 站番剧信息。

## 构建与测试

包管理器固定为 Bun（版本见 `package.json` 的 `packageManager` 字段），**不要**使用 npm、yarn 或 pnpm。vite、vitest、tsc 与 vsce 全部经 `bun run --bun` 跑在 Bun 运行时上，工具链不依赖 Node.js。

| 用途      | 命令                                                                        |
| --------- | --------------------------------------------------------------------------- |
| 构建      | `bun run build`（先扩展、后 Webview，两条独立流水线）                       |
| 监听构建  | `bun run watch`（concurrently 并行跑 `watch:extension` 与 `watch:webview`） |
| 类型检查  | `bun run typecheck`（`tsc -p ./` + `tsc -p webview`，strict，TS 7）         |
| 单元测试  | `bun run test`（Vitest 双 project，监听模式用 `bun run test:watch`）        |
| 覆盖率    | `bun run test:coverage`（istanbul，阈值 90% 行/函数、85% 分支）             |
| 代码检查  | `bun run lint`（oxlint），自动修复用 `bun run lint:fix`                     |
| 格式化    | `bun run format`（oxfmt 原地写入），只检查用 `bun run format:check`         |
| 生成 VSIX | `bun run package`（本地 `vsce`，附加参数写在 `--` 之后）                    |

提交改动前至少跑通 `bun run typecheck`、`bun run lint`、`bun run format:check`、`bun run test`。

## GitHub Actions

`.github/workflows/build.yml` 是唯一的校验入口，`push`、`pull_request` 与 `workflow_call` 三种触发方式共用同一份定义：

- `quality` —— `format:check`、`lint`、`typecheck` 三个独立步骤，失败时能一眼看出问题类别。
- `test` —— 只跑 `bun run test:coverage`。覆盖率命令本身就会执行全部用例，再跑一次 `bun run test` 纯属浪费。
- `package` —— 依赖前两个 job，构建并上传 `bangumiopen.vsix`。

发布由 `.github/workflows/release.yml` 在推送 `v*` 标签时触发：先以 `workflow_call` 复用 `build.yml`（完整校验 + 产出 VSIX），再下载**同一份**产物推送到 VS Code Marketplace、Open VSX 与 GitHub Release。三处发布共用一份 VSIX，产物不会互相漂移。

常规发版不手动改任何文件：触发 `.github/workflows/prepare.yml`（`gh workflow run prepare.yml -f version=x.y.z` 或在 Actions 页面点 Run workflow）。它调用 `scripts/prepare.ts`，用 git-cliff（配置在 [cliff.toml](cliff.toml)）从未发布的提交渲染 `CHANGELOG.md` 的新段落、提升 `package.json` 版本，再以 `github-actions[bot]` 提交 `chore(release): x.y.z`、打上正文为段落正文的附注标签，最后以 `workflow_call` 调用 `release.yml`。git-cliff 只装在 CI（`taiki-e/install-action`，版本写死），本地不依赖。几个要点：

- `GITHUB_TOKEN` 推送的提交与标签不会触发其他 workflow，所以发布必须显式 `workflow_call` 链式调用；被调用方只能收窄权限、不能越过调用方，因此 `prepare.yml` 也要持有 `actions: read` 与 `id-token: write`。
- `-f dry_run=true` 只把生成的段落写进 run summary，不改动仓库；git-cliff 升级或调整 `cliff.toml` 模板时先跑一次它对比。
- 脚本对远端已有同名标签会直接失败（不自动移动标签）；要重发先删远端标签再重新触发。
- 提交类型即 changelog 分组：`feat` → 新增、`fix` → 修复、`perf` / `refactor` → 变更，带 `!` 或 `BREAKING CHANGE:` 页脚的进「重大变更」并置顶；`chore` / `docs` / `test` / `ci` / `build` 等基建提交不进 changelog。用户可见的改动必须用前三类提交，changelog 的质量取决于此。
- 手动推送 `v*` 标签的发布路径保留，供补丁（`v2.2.8.patch7`）与预发布（`v2.3.0.beta.1`）标签使用——这两类标签不动 `package.json`、复用基础版本的 changelog 段落。

- 依赖安装统一走 `.github/actions/setup` 复合 action：Bun 版本取自 `package.json#packageManager`（`oven-sh/setup-bun` 默认就读这个字段），依赖下载缓存走 `actions/cache`（键在 `bun.lock` 上）。CI 不安装 Node.js。
- 依赖的每周升级由 `.github/dependabot.yml` 提 PR，`package-ecosystem` 必须是 `bun`（对应文本格式的 `bun.lock`）：写成 `npm` 时 npm 更新器改不了 `bun.lock`，每周的运行会整体失败。依赖与 `github-actions` 各合成一个 PR（`groups`）。忽略列表里有两个：`@types/vscode` 随 `engines.vscode` 手动升；`@types/node` 停在 `^22`，对齐扩展宿主的 Node 运行时，26 的类型里有宿主没有的 API，类型检查查不出来。另外，Dependabot 自带的 Bun 写出的 `bun.lock` 会丢掉平台包的 `libc` 条件：合并它的 PR 之后要在本地用仓库固定的 Bun 跑一次 `bun install`，把锁文件格式还原。
- 版本以 `package.json` 为准：标签去掉 `v` 后必须等于版本号、或以其为前缀（`v2.2.8` 与 `v2.2.8.patch3` 都算 `2.2.8`），否则发布 job 直接失败。
- 只有 `x.y.z` 形式的版本视为正式版，`v2.3.0.beta.1` 这类会带上 `--pre-release`。
- 发布不需要任何 PAT secret：`vsce` / `ovsx` 均以 `--oidc` 走 OpenID Connect 可信发布（工作流持有 `id-token: write`），全程没有令牌，也不要按旧文档往仓库里补 `VSCE_PAT` / `OVSX_PAT`。
- `vsce` / `ovsx` 已装为 devDependency（`bun run package` / `bun run publish:vsce` / `bun run publish:ovsx`），不要再在 CI 里 `dlx`，这样可以锁版本。

## 目录结构与职责

- `src/extension.ts` —— 激活入口，注册 `package.json` 中声明的所有命令。
- `src/state/` —— 会话状态的唯一归宿：`store.ts`（`createStore`）、`app.ts`（`AppState`、纯变换、`useAppState`）。
- `src/configuration.ts` —— `ConfigKey` 与 `createSettings()`：设置以 `Settings` 接口（端口）对外暴露，消费者接收注入而不是自己读 workspace。读与写都在这个接口里 —— 两者是同一个聚合的两面，拆成两个端口只会让消费者多背一个依赖。
- `src/notifier.ts` —— `Notifier` 端口（`info` / `error` / `ask` / `pick` / `actions`）与 `createNotifier()`，所有面向用户的消息与选择框都经由它。`actions` 接受一组按钮文案并回传用户选中的那个，多按钮场景用它，不要再为第二个按钮另开端口。
- `src/commands.ts` —— `COMMAND_IDS`、`Commands` 端口与 `createCommands()`，跨视图跳转通过它而不是直接调 `vscode.commands`。
- `src/views/` —— `panel.ts` 的 `usePanel` 用闭包承载 Webview 面板生命周期与消息通道；`bangumi.ts` / `weekBangumi.ts` 导出 `createBangumiView` / `useWeekBangumiView`。周番视图按 `Settings.weekSource()` 选择统一模型的来源（默认 `bangumi`）；索引视图与提醒只消费 Bilibili 实现。
- `src/extension.ts` —— 组合根：`activate()` 里用 `use*` 建好一个会话的 state、host、视图与提醒，再把它们拼成命令表。
- `src/webview/` —— 宿主侧 Webview 基础设施：`protocol.ts`（双向消息类型，两段共享）、`host.ts`（`createWebviewHost`：CSP、nonce、`localResourceRoots`、资源 URI）、`viewModel.ts`（API 原始数据 → 渲染载荷）。
- `webview/` —— 独立的前端工程（Preact + TypeScript + UnoCSS），源码在 `webview/src/`，样式配置在 `webview/uno.config.ts`，产物由 `vite.webview.mts` 输出到 `webview-dist/`。
- `src/request/` —— 请求层按来源分组，再统一成一份周番模型：`http.ts`（`fetch` 封装与超时）、`cache.ts`（会话缓存与 `RequestCaches`）、`bilibili/`（`query.ts` 的 `BangumiQuery`/`DEFAULT_QUERY`/`buildBangumiUrl`、`schema.ts` 的响应类型与纯谓词、`api.ts` 的 `createBilibiliApi`：索引 + 周番原始数据）、`bgmtv/`（`query.ts` 的 `BANGUMI_CALENDAR`、`schema.ts` 的每日放送类型、`isValidCalendar` 与落盘副本 `StoredCalendar`/`isStoredCalendar`、`api.ts` 的 `createBgmTvApi`：每日放送原始数据，请求失败时退回落盘副本）、`schedule.ts`（统一模型 `WeeklySchedule`/`ScheduleDay`/`ScheduleItem` 与两个纯适配器）、`index.ts`（`Sources` 端口与 `createBangumiApi`，暴露 `getIndexPage`/`getBilibiliSchedule`/`getBgmTvSchedule`）。
- `src/match/` —— 索引菜单：`filterSpec.ts`（`FilterSpec` 类型与 `valueFilter` 工厂）、`indexList.ts`（`createFilterMenu`，负责 quick pick、标签与提示）、`index.ts`（`FILTERS` 表与 `createIndexCommand`）、其余模块是纯数据描述对象。
- `src/reminder/` —— 更新提醒：`schedule.ts`（周番数据 → 触发事件，纯函数）、`notice.ts`（事件 → 通知形态，纯函数）、`summary.ts`（当日概览的文案，纯函数）、`ignored.ts`（忽略列表的归一化、去重与按 180 天剪枝，纯函数）、`mute.ts`（「不再提醒」二级菜单的构造与匹配，纯函数）、`scheduler.ts`（`useScheduler`，单定时器，可注入时钟）、`statusBar.ts`（`useStatusBar`，两种形态共用同一个条目）、`index.ts`（`useReminder`，按数据来源在「事件提醒」与「今日概览」之间切换）。
- `src/availability.ts` —— 两个数据来源的健康状态与恢复探测：`RETRY_DELAYS_MS`（30s → 2min → 10min，之后恒定）、`Availability` 端口（`isDown`/`report`/`onDidChange`）、`useAvailability`（两个来源都被明确上报为失败才停摆，未知不算失败）、`probeOf`（把两个「取数据」函数组合成一次探测）。判定只在内存里，从不写回设置项。
- `src/utils/` —— 纯函数工具（`strings`、`type`、`file`、`display`、`clock`（UTC+8 日界）、`titles`（通知文案）、`changelog`（发版 changelog 的解析、归一化与插入）。
- `src/test/` —— 单元测试目录，布局见下方「测试约定」。
- `resources/` —— 内置插图（`miyagi.jpg`），由宿主通过 `asWebviewUri` 注入给 Webview。加载中、没有数据与「今天」徽标共用这一张图，文件名收在 `src/constants.ts` 的 `MIYAGI` 里；`resources/b2.png` 只给 README 用，已在 `.vscodeignore` 中排除，不随扩展分发。
- `scripts/` —— 仓库维护脚本（不进扩展包）：`prepare.ts` 在发版时调用 git-cliff 生成 CHANGELOG 段落并提升版本号，跑在 `prepare.yml` 里，只有 CLI 壳（子进程调用、文件 IO、参数解析）；解析与文本变换的纯函数在 `src/utils/changelog.ts`，测试在 `src/test/unit/utils/changelog.test.ts`。CLI 入口被 import 时必须无副作用。
- `cliff.toml` —— git-cliff 配置（只装在 CI，本地不依赖）：提交类型 → changelog 分组的映射、前缀剥离与段落模板都在这里；`## [版本]` 标题形状被 release.yml 依赖，不能改。

## 打包约束

扩展与 Webview 各有一个 Vite 配置，**依次**执行（`bun run build` 已封装）：

- [vite.config.mts](vite.config.mts) → `dist/extension.js`（ES module，Node.js 20）
- [vite.webview.mts](vite.webview.mts) → `webview-dist/main.js` + `webview-dist/main.css`（ES module，Chromium 132）

两者不能合并成一个数组配置：Vite 8 的 `defineConfig` 只接受单个对象（传数组会报 `config must export or return an object`）。也不能让 Webview 产物落在 `dist/` 下：`emptyOutDir` 会清空整个 `outDir`，扩展的监听构建每次重编都会把 `dist/webview` 一并删掉，所以 Webview 产物固定在仓库根部的 `webview-dist/`。

[vite.config.mts](vite.config.mts) 中有几处配置不能随意改动：

- 产物必须是 ES module 且位于 `dist/extension.js`（`build.lib` + `formats: ["es"]`），因为 `package.json#main` 指向该文件。`package.json` 的 `"type": "module"` 让扩展宿主按 ESM 加载它；Node.js 扩展宿主自 VS Code 1.100 起支持 ESM，正好等于 `engines.vscode` 的下限，Web 扩展宿主（vscode.dev）至今仍不支持，将来若要上 Web 端需要另出一份 CJS 产物。`.vscodeignore` 与 `dist/` 之外不要出现会被误当 ESM 加载的 `.js`（配置文件均为 `.mts`，Webview 产物只由浏览器加载）。
- `vscode` 与全部 Node 内置模块保持 external（`build.rolldownOptions.external`）。绝不要把 `vscode` 打进产物，也不要引入扩展宿主环境中不存在的运行时依赖。
- `resolve.mainFields: ["module", "main"]` 与 `resolve.conditions: ["node"]` 是必需的：缺少它们时 Vite 会解析到依赖的浏览器版本，把只在 Node.js 下可用的实现替换成空桩。验证方法是产物中不含 `browser-external` 桩。
- `build.target` 为 `node20`，对应 VS Code 1.100 自带的 Electron 34（内含 Node.js 20）。升级 `engines.vscode` 时记得同步调整这里的 target；`vite.webview.mts` 的 `chrome132` 同理（Electron 34 = Chromium 132）。
- Webview 配置里 `base: "./"` 与 `build.lib` + `formats: ["es"]` 是必需的。`base` 绝对路径会在 `vscode-webview://` 源下解析失败；lib 模式保证产物文件名固定为 `main.js`，宿主无需读取 manifest。CSS 通过 `rolldownOptions.output.assetFileNames` 固定为 `main.css`，因为 ES 格式的 lib 产物不会 import 自己的样式表。
- UnoCSS 插件必须传入配置文件路径（`UnoCSS(path.resolve(import.meta.dirname, "webview/uno.config.ts"))`），不能依赖默认的文件查找：Vite 的 root 是 `webview/`，但插件按 `process.cwd()`（仓库根）查找，会报 `Config file not found` 并退回默认配置，产物里所有自定义颜色与 shortcut 都会消失。
- Webview 侧不允许 `import "vscode"`，也不允许 Node.js 内置模块；`webview/tsconfig.json` 已把 `types` 限定为 `vscode-webview`，越界会直接编译失败。
- `@types/vscode` 的 major.minor **不能高于** `engines.vscode`，这是 `vsce package` 的强制校验（`validateVSCodeTypesCompatibility`），不满足会直接打包失败。两者必须同步升级。
- `@types/vscode` 只用于类型检查，扩展运行时不受它影响；但不要依赖比 `engines.vscode` 更新的 API，否则老版本 VS Code 上会调用不存在的接口。
- `engines.vscode` 取 **最低可用版本**而非最新版，这是市场惯例（cpptools `^1.77`、python `^1.95`、eslint `^1.90`、gitlens `^1.101`）。VS Code 约每两周一版，锁死最新版会让老用户直接装不上。
- manifest **不声明 `vscode:prepublish`**：vsce 会用硬编码的 `npm run` 启动这个生命周期脚本，bun-only 工具链不依赖它。两个构建因此显式写在 `package` 与 `publish:vsce` 脚本的开头，不要把 `vscode:prepublish` 加回 manifest。

## Webview 架构

Webview 不再是字符串拼接出来的静态 HTML，而是一个独立构建的前端应用。两段之间的契约是 `src/webview/protocol.ts`。

- 宿主只负责取数、生命周期与消息转发：`usePanel(...)` 返回的 `show(state)` 把 `ViewState` 通过 `postMessage` 推给 Webview，视图模块不拼 HTML。
- Webview 启动后先 `postMessage({ type: "ready" })`，宿主收到后重放最后一份 state。因为 `retainContextWhenHidden: false`，面板每次显示都会重建文档，重放是让内容不丢的唯一手段。
- Webview 侧的交互（翻页、跳页、刷新）通过 `WebviewCommand` 回传给宿主，宿主把页码等业务状态放在 `src/state/app.ts` 的会话实例里，Webview 保持无状态。
- 不要再往 Webview 里加直连 HTTP 的代码：Webview 没有 Node.js、受 CORS 限制，请求、缓存、错误提示都留在宿主侧的 `src/request/`。
- 文档由 `createWebviewHtml()` 生成，必须是完整 HTML（`<!DOCTYPE html>` + `charset` + `viewport`），并带 CSP 与 nonce。禁止引入 inline `<script>`。
- 需要新增本地图片时，走 `AssetUris` 放进 `ViewState.assets`，由 Webview 从 props 取用；不要硬编码 `vscode-resource` 或绝对路径。目前只暴露一个 `image` 字段，因为三个界面共用同一张插图；将来若各自需要不同的图，再按用途拆字段，不要为一个文件开三个键。
- 两个视图的 `viewType` 必须唯一（现为 `bangumiOpen.list` 与 `bangumiOpen.week`），重复会让 `registerWebviewPanelSerializer` 之类的 API 冲突。

## 代码检查与格式化

代码检查用 [oxlint](https://oxc.rs/docs/guide/usage/linter)，配置在 [.oxlintrc.json](.oxlintrc.json)；格式化用 [oxfmt](https://oxc.rs/docs/guide/usage/formatter)，配置在 [.oxfmtrc.json](.oxfmtrc.json)。两者都是 Rust 原生实现，速度远快于 ESLint + Prettier。

- oxlint **不实现**格式化类规则（`indent`、`quotes`、`semi`、`brace-style`、`key-spacing` 等），这些全部由 oxfmt 负责，不要在 oxlint 配置里写。
- oxfmt **只支持 K&R 花括号风格**，没有 `braceStyle` 选项。因此本项目统一使用 `if (cond) {` 同行写法，不要手动改成左花括号独占一行。
- oxfmt 会重排 import（`import { A, B } from "x";` 合并为一行）并把对象属性的对齐冒号还原成单个空格，这是预期行为。
- `bun run format` 会原地改写文件；提交前用 `bun run format:check` 确认无差异。

## TypeScript 版本约定

项目直接使用 TypeScript 7（`typescript@^7.0.2`）。它是 Go 原生实现，**不提供 JS 编译器 API**：

- `bun run typecheck` 正常工作（脚本里的 `--bun` 让 tsc 跑在 Bun 运行时上）
- 任何依赖 TypeScript 旧版 API 的工具（如 typescript-eslint）都无法使用，因此本项目不再引入这类工具

如果将来需要 oxlint 的类型感知规则（`--type-aware`），要额外安装 `oxlint-tsgolint` 包。

## 测试约定

全部用例都是纯单元测试，跑在 Bun 运行时上（`bun run --bun vitest`），不启动 VS Code，也不打真实网络。

Vitest 配置了两个 project，互不干扰：

- `extension`（`node` 环境）—— `src/test/unit/**/*.test.ts`
- `webview`（`happy-dom` 环境）—— `webview/src/**/*.test.tsx`

`bun run test` 会跑两者；只跑一侧用 `bun run --bun vitest run --project webview`。

- `src/test/unit/` —— 宿主侧用例，按被测目录镜像分层（`utils/`、`request/`、`state/`、`match/`、`views/`、`webview/`、`reminder/`）。
- `webview/src/**/*.test.tsx` —— 组件用例，与被测组件同目录。渲染用 `@testing-library/preact` 的 `render`/`screen`，查询用语义选择器（`getByText`），不要断言完整 HTML 字符串。
- `src/test/setup.ts` —— 全局 `setupFiles`，负责把 `vscode` 模块替换成桩，测试文件里不要再写 `vi.mock("vscode")`。
- `src/test/mocks/vscode.ts` —— `vscode` 桩工厂。新增用到的 API 时在这里补，不要在各用例里就地 mock。
- `src/test/mocks/fixtures/` —— 响应夹具（`bangumi.ts`、`weekBangumi.ts`），用带 `overrides` 的工厂函数构造，不要在用例里手写完整对象。
- `src/test/mocks/panel.ts` —— `WebviewPanel` 桩，记录 `postMessage` 的每一份 state，并支持 `receive()` 模拟 Webview 发来的命令。视图测试一律用它，不要再手工拼 `webview` 对象。
- 每个用例自己装配依赖（`useAppState`、`usePanel`、`createBangumiApi` …），状态互不共享，不需要 `vi.resetModules()`，也不需要任何全局上下文；`vi.resetModules()` 只留在 `extension.test.ts`，用于验证 `activate()` 只建一个会话。
- 断言统一用 Vitest 原生 matcher（`toBe`/`toEqual`/`toBeUndefined`/`toBeGreaterThanOrEqual`），**不要**用 chai 风格（`to.be.equal`、`to.be.exist`）——后者是裸表达式，会迫使 oxlint 关掉 `no-unused-expressions`。
- 涉及时间、定时器、随机数的用例必须用假时钟（`vi.useFakeTimers()` + `vi.setSystemTime`）或 `vi.spyOn(Math, "random")`，不要依赖真实时钟。
- 提醒相关的用例用 `useReminder({ source, overview, now })` 注入假数据源（`source` 是 B 站原始周番，`overview` 是周番统一模型）与时钟，不要共享实例；`src/reminder/*` 的纯函数（`schedule`、`notice`、`summary`）与调度器各自有独立用例，改动其中一处时同步补对应断言。
- 提醒通知有两个按钮：「打开周番表」与「不再提醒」。点「不再提醒」会再弹一个 QuickPick 二级菜单（`buildMuteOptions`）：逐部忽略、忽略整个时段、关闭全部提醒。前两项写入 `bangumiOpen.IgnoredReminders` 的全局设置（`Settings.ignoreReminders()`），最后一项沿用 `Settings.disableReminder()` 关闭 `bangumiOpen.EnableReminder`，并置上本地静音标记：写入是异步的，关闭必须立刻生效，因此本地先记一笔；静音只由用户显式重新打开设置才解除。**静音只针对弹窗，状态栏条目不受影响**：`EnableReminder` 只控制弹窗，状态栏由 `DisplayStatusBar` 单独控制。关闭与忽略过程必须**完全静默**——用户按下「不再提醒」就是要清净，「已关闭…」之类的确认提示本身也是弹窗，不要加。
- 忽略列表在 `fire()` 时实时读取，因此不进 `affectsReminder`：手工编辑设置无需重新拉数据，加进去只会多一次网络请求。列表项带 `ignoredAt`，`start()` 时按 180 天剪枝并在内容变化时写回（未配置过该项则不写，避免新装扩展平白多出一个空数组）。
- 请求层测试 `vi.mock("@/request/http")`，每个用例传入自己 `useCache(...)` 组出的缓存，不要共享实例；缓存的 TTL 行为单独用 `useCache(...)` 覆盖。Bangumi 的存储替身同理，用 `createKeyValueStoreStub()` 现建一个：「上一个会话留下的副本」直接写进它的 `values`，再用同一个替身新建接口实例来表达跨会话。
- `src/test/unit/manifest.test.ts` 校验 `package.json` 的 commands 与 `src/commands.ts` 的 `COMMAND_IDS` 一致、`@types/vscode` 不高于 `engines.vscode`。新增命令时先改 `src/commands.ts`，TypeScript 会强制 `extension.ts` 补上处理函数。
- Webview 用例需要在 `acquireVsCodeApi` 存在的前提下运行；`webview/src/test/setup.ts` 已注入桩，断言消息用其中的 `vsCodeApi`。Preact 的 effect 清理是异步刷新的，涉及卸载的断言要先 `await new Promise(r => setTimeout(r, 0))`，否则会读到未清理的监听器。

## 编码约定

- 所有面向用户的文案一律用中文，包括 `package.json` 的命令标题与配置项说明、面板标题、`showInformationMessage` / `showInputBox` 的文案、通知按钮、Webview 里的可见文本与 `aria-label`。项目不提供 `l10n` 多语言包，不要重新引入英文界面文案。
- 代码注释同样用中文书写：`/** */` 文档注释、行内 `//` 与 `/* */` 都是中文，变量名、函数名、类型名、配置键、接口字段、日志里的错误信息等技术标识符保持英文。JSDoc 标签（`@param`、`@returns`、`@author` 等）保留原样，标签后的说明用中文。
- 4 空格缩进、双引号、行尾分号、K&R 花括号（`{` 与控制语句同行）。这些由 [.oxfmtrc.json](.oxfmtrc.json) 与 oxfmt 保证，不要手动写成相反风格。
- 宿主侧跨目录引用使用 `@/*` 别名指向 `src/*`，该别名在 `vite.config.mts` 与 `vitest.config.mts` 中均已配置。
- Webview 侧代码放在 `webview/src/`，用相对路径引用同目录模块；共享协议用 `@shared/webview/protocol`（映射到 `src/webview/protocol.ts`）。`protocol.ts` 必须保持零运行时依赖，两端都要能编译。共享的纯函数工具（如 `@shared/utils/clock`）同样可以跨端引用，但只能引入不依赖 `vscode` 与 Node.js 的模块。
- Webview 组件一律写成函数组件 + Preact hooks，JSX 走 `jsx: "react-jsx"` + `jsxImportSource: "preact"`（`webview/tsconfig.json` 与 `vitest.config.mts` 的 `oxc.jsx.importSource` 各配一份，改一处就要同步另一处）。
- 样式统一用 UnoCSS（`webview/uno.config.ts`）编写：单元素规则直接写原子类，多处复用的写成 shortcut。颜色只能来自 `theme.colors` 里映射的 `--vscode-*` 变量与 `--surface` / `--line` / `--accent` 等表面 token，不要硬编码色值，否则明暗主题下会看不清。
- `webview/src/styles/main.css` 只保留原子类表达不了的部分：文档 reset、`:where(a)` 默认链接样式、共享表面 token（`--surface` / `--line` / `--tint` / `--hover` / `--accent` / `--muted` / `--warning-*` / `--card-shadow`），以及依赖祖先选择器的主题覆盖（`body.vscode-dark`、`vscode-high-contrast`、`vscode-reduce-motion`、滚动条）。它在 `uno.css` 之后导入，同权重时后者胜出，所以这里的规则可以放心覆盖工具类。
- 三个页面（索引列表、周番、加载/空态）共用同一套 shortcut：`board`（滚动根）、`surface`（卡片表面）、`chip`（小标签）、`row-link`（整行链接）、`focus-ring`。新增页面优先复用它们，不要另造一套色值。
- 周番页按来源拆成两个组件，`webview/src/components/` 下的 `WeekBangumiList.tsx` 只做分派：`week/BilibiliWeek.tsx`（按更新时段分组 + 「你在这里」标记）与 `week/BgmTvWeek.tsx`（没有时段，只有星期、首播日期、评分与原名）。新增来源时加一个组件并在分派处加一个分支，不要往现有组件里塞条件。
- `week/SourceNote.tsx` 是顶部来源提示条的共用实现（`week-source`、`role="note"`），两个来源各自通过 `WeekBoard` 的 `source` 槽传入自己的文案：B 站说明「播出时刻为北京时间」，Bangumi 说明「不含播出时间，因此没有更新提醒」。
- `bangumiOpen.WeekSource` 的默认值是 `bangumi`（bgm.tv）：收录更全，但没有播出时刻，因此默认状态下没有更新提醒。`createSettings()` 只接受显式写出的 `bilibili`，其余取值（缺省、手写错误、旧版本）一律回退到 `bangumi`；`WeekBangumiList` 与 `WeekDayPayload.source` 的缺省分支同理，不要改回按 B 站处理，否则缺省界面与设置项不一致。提醒相关的测试因此必须显式写 `bangumiOpen.WeekSource = "bilibili"`。
- **来源回退与停摆态只存在于运行期，不写回设置。** `getBgmTvSchedule()` 在 Bangumi 拉不到数据时借用 B 站的周番，返回的 `source` 因此可能是 `bilibili`，界面提示条与「你在这里」标记会自动跟着变；反向不回退（B 站是用户显式选中的来源）。每次请求都会 `availability.report()`，不做会话级记忆，来源恢复后下一次请求自动切回。两个来源都失败时 `availability.isDown()` 为真：视图改走 `panel.showUnavailable()`（`ViewKind` 的 `"unavailable"`），提醒 `suspend()` 清空日程、`scheduler.disarm()`、`statusBar.hide()` 且不再叠加自己的重试定时器，恢复探测统一由 `useAvailability` 按 `RETRY_DELAYS_MS` 负责。停摆与恢复全程静默，不弹提示。请求层（`createBgmTvApi`、`getWeekBangumi`）因此不再直接调 `notifier`——否则重试循环会让同一条提示反复出现。
- **只有 Bangumi 落盘，B 站不落盘。** `createBgmTvApi(caches, store)` 的 `store` 由组合根传入 `context.globalState`（本地端口 `KeyValueStore`，请求层因此不依赖 `vscode` 的类型；落盘是 `globalState`，不是设置项）。取用顺序是「会话缓存 → 出网 → 落盘副本」：每次出网成功都把响应连同 `fetchedAt` 写进 `bangumiOpen.calendar`；请求失败（网络错误、超时、非 2xx、结构不对）时读回副本，读回后重新过 `isStoredCalendar` 与 `isUsableCalendarDay`，损坏的内容不会流出去。副本从抓取时刻起满七天（`STORED_CALENDAR_TTL_MS`）即过期：过期只是不再使用，不删除，下一次成功时覆盖。**副本顶上时对可用性照样上报成功**：有数据可看就不回退 B 站、也不停摆，`getBgmTvSchedule()` 只在请求失败且没有可用副本时才借用 B 站。副本未满七天时数据可能是旧的，这是有意的取舍——bgm.tv 的故障常持续数小时到数天，而放送表一周才变一次。写盘失败静默，不影响本次返回。
- 提示条右侧的切换按钮（`SourceSwitch`，`week-source-switch`）只切换当前面板的数据来源：`useWeekBangumiView` 用闭包变量记住它，通过 `weekBangumi:switchSource` 命令按需重拉，**不写回** `bangumiOpen.WeekSource`，因此提醒、状态栏与下次打开的面板仍按设置项走。`openWeekBangumi` 会清掉这个临时选择，`weekBangumi:refresh` 则保留它。两个页面都要把它接到 `SourceNote` 的 `action` 槽；`onSwitchSource` 缺省时不渲染按钮（测试与预览页依赖这一点）。按钮文案用站点名（`bilibili` / `bgm.tv`）而不是设置项的枚举值，与标题里的「Bangumi 每日放送」区分开。
- `week/marker.ts` 放两个来源共用的纯函数与 hooks（`pubTimeMinute`、`markerIndex`、`nextGapMinutes`、`describeGap`、`describeNow`、`groupByPubTime`、`useNow`）以及标记文案常量；`week/WeekBoard.tsx` 放两页共用的滚动网格（`week-shell` / `week-board`）与「今天」滚动锚点，Bangumi 页通过 `source` prop 传入来源提示条（`week-source`）。
- Bangumi 页的条目没有播出时刻与延期概念，因此 `SeasonRow` 不渲染 `.time-point`、不画标记、不渲染空的进度行；首播日期占集数的位置，评分单独一枚 `chip`，原名放在 `.season-title` 的悬浮提示里。首播日期必须带「首播」前缀：`air_date` 是整部作品的第一集开播日，不带前缀会被读成本周的更新日期。
- 两个来源的封面尺寸不同：B 站是方图，用 `season-cover`（56×56）；Bangumi 多是约 1:1.4 的书封长条，用单独一套更高的 `season-poster`（56×80），否则方形画框会把构图裁掉大半。不要合并这两个 shortcut。
- Bangumi 的封面地址在适配器里取 `images.common`（约 150 像素宽）而不是 `grid`（只有 48×48，放大后明显发糊）；`large` 常有 1500 像素以上、单张几百 KB，只作为 `common` 缺失时的回退。
- 「今天」徽标（`today-badge` / `today-badge-image`）与两个占位界面共用同一张 `miyagi.jpg`，它是 746×870 的竖向立绘，因此这两个画框也都是竖向的（加载占位 7:8，徽标 6:7）：换成方形框会把立绘裁成一条。换图时若比例差得远，要同步调这两个 shortcut。
- 周番页的「你在这里」标记（`now-marker`）只画在 `isToday` 的那一列，位置由 `markerIndex()` 按 `HH:MM` 计算；时间来源是 `@shared/utils/clock` 的 `minuteOfDay()`（UTC+8，与接口一致），不要改用本地时区或新的 Date 计算。时钟只在当天那一列订阅（`useNow`），其余六列保持静态；`now` prop 用于测试冻结时间。标记用 `--gold`（`main.css` 中由警告色与前景色混合，保证明暗主题下都够对比度），高对比主题下回退到前景色。标记后缀是倒计时而不是墙钟：`nextGapMinutes()` 从 `markerIndex()` 的位置向后找第一场，`describeGap()` 负责文案（<60 分钟用分钟，否则小时+分钟），`describeNow()` 处理「今日已播完」与「今日没有更新」；墙钟只保留在 `aria-label` 里。
- `.today` / `.delay` 用 `!` 前缀（如 `!border-accent`）压过同一元素的其它颜色工具类：UnoCSS 的输出顺序不按 class 书写顺序，不加 `!` 时结果不可预测。
- `@unocss/vite` 会自动扫描 `.tsx`，但也会把源码里的普通英文单词当成候选类名（例如注释里出现 `tab` 之类的英文单词会生成 `.tab`）。这些多出来的规则无害，不要为了消除它们而下调 `content` 的扫描范围：关掉 pipeline 会让 Vite 引入的虚拟样式表解析失败。
- **`src/` 下不写 class，也不用 `this`。** 可变状态只有两个去处：`src/state/` 的 store，或 `use*()` 工厂的闭包。
- **工厂的命名按「是否持有状态」区分，不要混用。**
    - `use*()` —— **持有可变状态**（闭包里的 `let`、会被修改的集合）：`useAppState`、`useCache`、`usePanel`、`useWeekBangumiView`、`useScheduler`、`useStatusBar`、`useReminder`。前缀的意义是「这次调用创建了一份状态」。
    - `create*()` —— **不持有状态**，只是把一段逻辑包成对象返回：`createSettings`、`createNotifier`、`createCommands`、`createWebviewHost`、`createBilibiliApi`、`createBgmTvApi`、`createBangumiApi`、`createFilterMenu`、`createIndexCommand`、`createBangumiView`，以及 `createStore`。
    - 判别方法：函数体里有没有会被修改的 `let` 变量或集合。没有就用 `create*` —— 写成 `use*` 只是为了「看起来一致」，反而让前缀失去判别力。与已有的 `createStore` 保持一致。
- **状态与方法一律封装进工厂，不要写成模块级单例。** 模块顶层只允许放不可变的纯数据（`FILTERS`、`DEFAULT_QUERY`、`MENU_LABELS` 之类）和纯函数。
- **工厂里不许再调用别的工厂。** 工厂只创建自己那份状态，需要别的模块的实例（面板、调度器、状态栏、缓存、API）时一律通过参数从外部注入，由组合根 `createSession()` 负责装配。同理，`onCommand` 之类把两个对象连起来的接线也只能在组合根里做。
- **状态一律通过端口注入，不许在工厂里读环境。** 依赖方向是「组合根 → 工厂 → 端口接口」：`Settings`（用户配置）、`Notifier`（消息与选择框）、`Commands`（命令调用）、`Commands`/`Panel`/`WebviewHost`（宿主能力）都由 `src/extension.ts` 建好后传入。工厂只依赖这些接口，测试传 double 即可，不需要 `vi.mock("vscode")` 去改环境状态。
- **控制反转的边界在 `src/extension.ts`。** 谁创建、谁持有、谁释放（`context.subscriptions`、`deactivate()`）都写在组合根；工厂只接收并使用，不自己注册监听、不自己读配置、不自己弹窗。
- 组合根在 `src/extension.ts` 的 `createSession()`：只有它能同时拿到 state、缓存、api、host、面板、视图、菜单与提醒，负责把它们装配起来；其他模块通过参数接收依赖，不许自己去取，也不许自己 new。
- 扩展宿主的东西（`ExtensionContext`、`extensionPath`、`subscriptions`）只能从 `activate()` 往下传，不要再引入 `setContext` / `getContext` 这类全局取用点。
- 不要在模块求值时创建 `StatusBarItem` 或面板：状态栏条目在首次 `show()` 时创建，面板在首次 `show(state)` 时创建。
- 新增命令需同时修改 `contributes.commands`、`src/commands.ts` 的 `COMMAND_IDS` 与 `src/extension.ts` 的 `createSession()` 返回值。它返回 `Record<CommandId, …>`，漏写会编译失败；注册时统一 push 进 `context.subscriptions`。
- 用户配置统一通过 `src/configuration.ts` 的 `ConfigKey` 读取，不要直接调用 `workspace.getConfiguration`。
- 宿主引用 `resources/` 下的图片必须走 `getResourceFile(webview, name)`（内部调用 `webview.asWebviewUri`），不要再用已废弃的 `vscode-resource` scheme。
- Vitest 只收集 `src/test/unit/**/*.test.ts` 与 `webview/src/**/*.test.tsx`。放在别处的测试文件不会被执行，新增目录时记得同步 `vitest.config.mts` 的 `include`。
