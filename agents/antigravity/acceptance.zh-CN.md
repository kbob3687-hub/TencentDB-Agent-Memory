# Antigravity 原生插件验收记录

2026-12-12 初测，2026-12-13 六项 P0 与两项 P1 复验 · [三天路线图](roadmap.zh-CN.md) · [架构第 9 节](architecture.zh-CN.md#9-合并验收) · [中文安装](README_CN.md) · [English](README.md) · [历史导入](asset-import.md)

**候选包**　面板下载 `tdam-0.2.0.zip`，协议 1。P0 初次复验的基线为 `codex/antigravity-native` 的 `e500c37ac062` 加未提交的工作区改动。当时的构建输出中 `commit` 为 `null`。版本号相同，升级、降级记录按哈希区分。

**P0 提交后复核**　从提交 `6a8c19c1fb21` 执行 `python adapters/antigravity/package.py dist --check-panel`，产物与面板下载包的 SHA-256 一致。Windows 上再次运行 agy 严格校验和解析、候选包、导入、恢复、分发测试，校验通过，测试 27/27 通过。

**运行环境与导入复验**　提交 `9dae7bd` 的插件在 Windows 上通过 36 项本地测试。关闭 SQLite 或移除 `Map.groupBy` 时，Hook 仍返回 `{}`，管理命令报出当前版本和修复建议。导入测试覆盖独立脚本指定插件目录、环境变量隔离、预演无写入和重放去重。面板命令测试覆盖任务选择和绑定请求。本版未重跑桌面 App 和 IDE 实机验收。

| 文件 | SHA-256 |
|---|---|
| 12 月 13 日 macOS 路径别名与 Windows 目录联接入口修复版（当前下载） | `61d3a9b8fcaa10771bc29bcd9bb9c203471600229cbf20c20fa10be5f8d6796a` |
| 12 月 13 日运行环境检查、任务选择与导入隔离版 | `6769c6244afded304b6701639bcf05b917cc1c403384cb518b1783c1d13c678a` |
| 12 月 13 日只读校验及 WAL 版 | `eda45232487e20f91c3c3b2d08697b60cecd64b70de8e6be520bb1062846984d` |
| 12 月 13 日 P1 与工作区配置修复版 | `dae098aadeb6e1471ab72298a65ff5a7551e0ce3a207baee62d38caf40045c96` |
| 12 月 13 日六项 P0 修复版 | `83ed38e675a9d485c10b29bd0b284051e847c9d99e8350726d8f70b68583ab3c` |
| 12 月 13 日前一版 | `304b8aa0c74e0ee34fc6331536769ebc3552e5cc741ddccc171da52996313a46` |
| 12 月 12 日第三天初测包 | `2b20246752002a8f3fd496b6282e8d3f765ae0db67efd150c9d56c5cb626224f` |
| 第二天 e500c37ac062 | `e4dd2e1e90546bcdf636206efbfc6b9a0bdc7dd6e614c69e428a6997507769be` |

## 2026-12-13 只读校验、任务隔离及并发复验

基线 `e156dd1`，候选包从 `a41f418` 构建并通过 `--check-panel`。以下测试使用临时数据，未清理历史生产记录。

| 复测项 | 修复前 | 修复后 |
|---|---|---|
| 诊断和 MCP | 在回环 HTTP 夹具中接入真实 Core 路由及内存 SQLite。两次 doctor 后绑定表有 2 行，再调用 status、kb_list、skill_find，发出 5 个请求并增至 3 行 | 相同步骤后始终为 0 行，三次 MCP 调用共 3 个请求。另以真实 Panel 验证无会话读取、绑定不存在及越权拒绝 |
| 带 Task 的借入记忆 | 显式检索不带 Task，自动查询继承本地 Task，按 Task 过滤的夹具中没有共享命中 | 本地过滤保留，借入来源的两种查询结果一致 |
| SQLite 并发 | 版本 1 使用 DELETE 日志，另一连接持有独占写锁时 PreInvocation 未发出 context | 版本 2 的 WAL 模式下可以读取已验证身份并发起查询，空闲读不改数据版本。旧库确认及待同步指针保留 |
| Knowledge 故障 | 客户端创建、读取目录、执行读取时注入故障均得到通用 500 | 三者均得到 503。权限拒绝仍为 403，失效目录返回 502 |
| SkillWorkerPool | 模拟时钟推进 201 ms，竞争者占据新的退避窗口，首个任务成功后同一 Agent 的新工作停滞 | 分别验证竞争等待结束前后释放，下一项均可执行。原有 60 worker 故障、隔离及恢复测试通过 |

Windows 插件与分发测试 32/32，Core Vitest 16/16、召回契约 8/8，Panel 后端 39/39、前端 15/15，Panel 后端构建通过。真实 Core、Panel、Knowledge 联验覆盖 9 个 MCP 工具。SQLite 和 MongoDB 元数据 HTTP 检查、租约竞争及可选回执清理测试通过。额外对本轮改动的 Core 源文件及其依赖做 TypeScript 严格检查，两版均有 78 条诊断，按文件、错误码和消息比对无新增。该项仍未通过。

## 2026-12-13 两项 P1 与分发复验

- **Skill 采集**　使用合成日志验证 `read_file`、`run_command`、`edit_file`、`write_file`、`grep_search` 的参数和结果配对。覆盖按 ID 乱序返回、无 ID 的连续结果、未允许工具、缺失正文和错误配对。真实 Stop 子进程向回环测试服务发送了四条新增工具事件，Chat 收到零条工具事件。重放导入跳过四条。新增工具尚未逐项在桌面宿主实测。[解析回归](../../adapters/antigravity/test/transcript.test.mjs) · [通道与重放](../../adapters/antigravity/test/recovery.test.mjs)
- **共享资产**　路由测试注入可见性查询抛出的 `asset_not_found`，修复前得到 HTTP 500。修复后可见性、来源解析及所有者查询中的已知失效情形均返回 `403 ASSET_NOT_BOUND`。自动召回保留自身命中，未知存储异常仍按服务错误处理，客户端看不到内部错误文本。[Core 召回契约](../../MemoryCore/scripts/test-antigravity-context.mjs) 6/6 通过。
- **安装及升级**　从 `709047bdce6d` 运行 `python adapters/antigravity/package.py dist --check-panel`，产物与面板 ZIP 一致。Windows 上 agy 1.5.30 严格校验通过，插件、恢复、导入及分发测试共 29/29 通过。工作区目录联接与真实路径都遵守关闭采集的配置。用解压后的 ZIP 运行 `smoke.mjs --fixture`，通过本地 Panel 和 SQLite Core 验证共享读取、撤权及三组 Stop 重放。
- **面板安装指南**　在独立临时目录执行 `npm ci`，不依赖父级 Node 类型声明。面板 Web 测试 15/15 通过，包括用下载包执行复制的指令。`tsc && vite build` 通过，`dist/downloads` 中 ZIP 的哈希与上表当前下载一致。

## 2026-12-13 六项 P0 修复后复验

本节对应 SHA-256 以 `83ed38e675a9` 开头的下载包。Windows 与 WSL 使用同一份 ZIP。回退目标为上一版 `304b8aa0c74e`。两次构建从工作区读取内容，面板源码目录和 Web 构建目录的 ZIP 哈希一致。历史实测保留在下方，不能代替本次结果。[本轮逐次计时、工具清单及测试摘要](../../adapters/antigravity/test/evidence/six-p0.json)

| 修复项 | 复验方式及结果 |
|---|---|
| 独立 IDE 日志根目录 | 仅有 `antigravity-ide` 时自动发现和 Stop 成功。三个目录中同一会话预演去重，近似目录被拒。App、IDE 脱敏样本分别放到真实目录结构，经 CLI 子进程回放 Stop 和重放，两个会话各 2 条 L0，恢复快照 4 条。[回放脚本](../../adapters/antigravity/test/smoke.mjs) · [导入测试](../../adapters/antigravity/test/importer.test.mjs) |
| 逐轮召回截止时间 | 本机 HTTP 测试在 2600 ms 档案下延迟 750 ms 返回上下文。501 条目录只追加请求 offset 100，次页 503 仍保留首屏 Skill 和记忆。Core 对挂起的 HTTP Embedding 主动断开，两个分区共用一次向量请求，两路全文命中均保留。不可取消的向量迟到后不再发起查询。[Core 4 项测试](../../MemoryCore/scripts/test-antigravity-context.mjs) |
| 异常输入隔离 | 单行、附加元数据、无标签输入及合法后继消息混合。只有明确用户正文进入归档。异常位置可见，下一次 Stop 继续，修复日志后 sync 补回 1 条并清除隔离记录。[恢复测试](../../adapters/antigravity/test/recovery.test.mjs) |
| 工具关联 | 有 ID 的逆序结果、系统及审批步骤保持与顺序执行相同的配对和分片号。重复、缺失及陌生 ID 和不连续的无 ID 结果拒绝配对。跨 Stop 的未完工具组在补齐后可重读，Skill 失败单独恢复。[解析测试](../../adapters/antigravity/test/transcript.test.mjs) |
| 长日志增量归档 | 24 MiB 日志的半行、单通道前移、双通道追平、截断、改写、轮转均通过。另用 24,000 条合成助手消息、48,000 条旧确认记录做升级压力测试，三次 Stop 均无新增上传。见下表。 |
| 共享 Chat Memory 自动召回 | 真实 Panel 和 Core 在 SQLite、MongoDB 两种元数据后端下，分别验证借入来源的 L3、L2、预置 L1 及显式 L0。当前 Agent 自身命中不混入借入数据。向源 Agent 写入被拒。撤权后两类自动注入都不再返回借入内容，显式查询返回 403。缺失来源测试覆盖空结果与元数据异常。[HTTP 联验](../../MemoryCore/scripts/test-antigravity-http.mjs) |

### 分发、长日志与本机耗时

| 环境 | 插件与导入回归 | 旧确认库首次 Stop | 第二次 Stop | 第三次 Stop |
|---|---:|---:|---:|---:|
| Windows 11，Node 24.14.1，agy 1.5.30 | 27/27 | 5718 ms | 520 ms | 489 ms |
| WSL Ubuntu，Node 24.14.1，agy 1.5.29 | 27/27 | 2633 ms | 508 ms | 522 ms |

长日志测量覆盖独立 Node 进程和模拟 Panel 绑定。首次需要逐条核对本地 SQLite 旧回执。两套环境都通过严格校验、安装、升级、回退和重装。用源码运行的解析和故障测试与分发包测试分别执行，分发包测试直接读取面板 ZIP。

| Windows 独立 Hook 进程 | 样本 | p50 | p95（最近秩） | 最大值 | 超过本机目标 |
|---|---:|---:|---:|---:|---:|
| SessionStart | 20 | 482.5 ms | 749 ms | 902 ms | 0 |
| PreInvocation | 20 | 349.5 ms | 690 ms | 838 ms | 0 |

该组采用回环 HTTP、SQLite、预置全文索引和独立 Knowledge 服务，逐次断言画像、场景或 L1 与 Skill。计时覆盖进程启动至退出。本地目标为启动 2 秒、逐轮 1 秒。远程 HTTPS 和生产 Embedding 的成功率与延迟仍需单独测量。

### 服务与宿主

- Windows 真实 CLI 启动和恢复会话，输入步骤 0、3、5 分别落库，最后一次 Stop 快照与日志相符，Core 已入队。干净安装下实际发现 9 个 MCP 工具。另用 stdio 验证 11 次调用，包括 Wiki 读页和 CodeGraph 查调用方。
- [固定响应跨会话测试](../../adapters/antigravity/test/fixture-recall.mjs)使用两个真实 CLI 会话，在宿主生成前结束。Core 的提炼任务接到本机固定响应后实际写入 L1，第二个会话注入命中，另一个 Agent 命中 0 条。仅模型响应采用测试替身。当前未配置 `TDAI_TEST_LLM_BASE_URL`，文档示例端口 8081 拒绝连接，未复验真实模型提炼质量。
- Core Vitest 16/16、独立召回契约 4/4、Panel 后端 35/35、前端 15/15。Core 插件打包、Panel 后端与 Web 构建通过。60 个 worker 故障恢复、SQLite 和 MongoDB 事件竞争、租约过期、强制退出与重启通过。数据写入后回执提交前崩溃，重试仍可能从 1 条变为 2 条，符合至少一次投递契约。
- 额外对 `MemoryCore/src/gateway/v2-router.ts` 及其依赖执行 TypeScript 严格检查。当前工作区和 `e500c37` 均有 77 条错误。按文件、错误码、消息比对没有新增，包括既有可空值和可选依赖缺失。该检查仍未通过。
- 本次没有在桌面 App、独立 IDE 中交互式复跑，也未验证 macOS 或远端 CI。桌面结论限于分目录样本回放。

## 历史验收记录

下列记录对应本次修复前的包，包含上一版真实模型提炼实验。旧版的进程裕量、服务端固定等待时间和旧套件数量仅供对比。

### 历史系统与宿主

| 系统 | 宿主 | 实测范围 |
|---|---|---|
| Windows 11 10.0.26200 | agy 1.5.30，Node 24.14.1 | P0 ZIP 严格校验、中文及空格路径、用户级与工作区级安装、执行、升级、无效包拒绝、回退、卸载重装和待同步保留。插件、导入与分发测试 21/21 |
| Ubuntu 24.04.5 x86_64，WSL2 | Linux agy 1.5.29，Node 24.14.1 | 同一个 ZIP，同一套 21/21。真实 Linux 可执行文件与文件系统。未运行桌面宿主和在线模型 |
| Windows 11 | App 2.38.0，独立 IDE 2.10.0 | 核实已安装的版本。前两天的[双会话 Hook 样本](../../adapters/antigravity/test/fixtures/desktop-multitool/)和[恢复会话快照](../../adapters/antigravity/test/fixtures/desktop-stop/)可回放。第三天未在两个桌面宿主内重新加载最终包，实机工具发现待复核 |
| macOS | 未运行 | 已配置 CI 安装、校验、执行、升级和卸载测试，等待有 macOS 的运行环境 |

### 面板与跨会话

- 12 月 13 日在 jsdom 中切换面板语言、账号和 Team，只列当前用户拥有的 Agent。通过页面链接读取 ZIP 并逐文件核对，实际复制并执行工作区 install、setup、doctor、status、import 命令。临时用户目录与中文带空格路径，真实 agy 校验，回环模拟 Panel。预演扫描 4、上传 0，首次新增 4，重放跳过 4。前端 15/15，后端 35/35。

#### 12 月 12 日初测（agy 1.5.29）

- Windows 真实 CLI 会话 A 保存「项目主题色统一使用冰川蓝」。经本机 Panel 与 Core 查得 1 条 L0。Core 调用本机推理服务提炼出 1 条匹配 L1，核实向量库中的 Agent、原会话及记录 ID。新会话 B 的第一次 PreInvocation 注入相同 L1。[两次会话、L0、L1 与注入证据](../../adapters/antigravity/test/evidence/day-three-recall.json)。两个 CLI 回合都在调用宿主模型前由测试 Hook 终止，验证到注入为止。多工具调用由单独的实测 transcript 覆盖。
- 第二次用同一安装包和全新的数据目录跑通跨会话召回。相同用户在同一团队切到另一个 Agent，用同一关键词检索，命中原 Agent 私有 L1 的记录数为 0。再回到原绑定开启新会话，成功注入这条 L1。[隔离验证、提炼原文与第二组耗时](../../adapters/antigravity/test/evidence/day-three-isolation.json)
- 另一次真实 CLI 测试在同一会话连续输入两次“继续”。三次输入的步骤是 0、2、4，均有独立回执，共 3 条 L0。最后一次 Stop 的快照与最终日志一致。Core 已将该会话加入 L1 提炼队列。
- 并行运行多套服务时曾出现召回超时，另一次 SessionStart 返回空结果，当时 Panel 直接读取画像正常。已消除同一账号、同一目标和同一凭据下逐轮重复的绑定请求。每次读取仍由后端复核权限。凭据变化需再次解析身份。网络错误、旧版服务及撤权不会推进未确认事件。
- 四类资产单独复跑通过。联验启动真实 Panel、Core 和 Knowledge，并在隔离库预置 L1。启动时读取画像和场景，逐轮读取 L1 和 Skill。11 次 stdio 调用覆盖全部 9 个工具。读取 Skill 正文和附件 `references/tone.txt`、Wiki 的 `guide.md`，查询 CodeGraph 中 `chooseColor` 的调用方，返回 `paint`，位置为 `colors.ts:2`。同一日志在线保存 2 条 L0，补导 Skill 得到 2 对文件读取调用与结果。两个 Stop 和一次导入并发后仍是 2 条 L0。
- CLI 资格检查首次出现 EOF。独立在全新用户目录安装同一包，确认 `agy plugin list` 列出 tdam，使用测试 Hook 在宿主模型生成前终止合成会话。从该次创建的 `tdam_mem` 目录读取实际工具定义，发现 `chat_find`、`kb_list`、`kb_read`、`kb_tools`、`mem_find`、`scene_read`、`skill_find`、`skill_read`、`status`。[调用与发现记录](../../adapters/antigravity/test/evidence/day-three-tools.json)
- App 和 IDE 已有同一场景的两份独立脱敏样本。最终包向新建的真实 Panel 和 SQLite Core 回放并重放 Stop，两会话各 2 条 L0，其中各 1 条助手回复。另一个 App 恢复快照得到 4 条 L0，其中 2 条相同正文的助手回复位于不同步骤。每条结果都与服务端回执的 record_id、角色和正文匹配。

下表记录两组跨会话召回，单位为毫秒。每组包含写入约定的会话 A 和召回约定的会话 B。探针测量包内 Hook 子进程从启动到退出的耗时。每类事件只有 4 个样本，p50 取中间两值的平均数，p95 取最近秩。样本量不足以推断生产环境的分位数。

| 事件 | 第一组 A | 第一组 B | 第二组 A | 第二组 B | p50 | p95 |
|---|---:|---:|---:|---:|---:|---:|
| SessionStart | 1924 | 1441 | 1583 | 1792 | 1687.5 | 1924 |
| PreInvocation | 1332 | 790 | 1396 | 1392 | 1362 | 1396 |
| Stop | 2271 | 1598 | 2850 | 3293 | 2560.5 | 3293 |

优化前，4 次 SessionStart 均在 2 秒内完成。4 次 PreInvocation 中 3 次超过 1 秒目标，最慢 1396 毫秒。两次会话 B 均成功注入。

### 12 月 13 日 Hook 性能复验

Skill 提炼服务不可用时，多个后台任务反复尝试同一个 Agent，重复加载模块和写日志，拖慢前台召回。现在同一实例的任务共享 200 毫秒重试间隔，模块只加载一次。[并发测试](../../MemoryCore/scripts/test-antigravity-workers.mjs)覆盖 60 个任务、故障恢复和实例隔离。

Hook 通过 `include_assets` 一次请求并行读取记忆和已授权的前 100 条资产，按需翻页。旧服务未返回 `asset_page` 时仍可单独查询，403 直接停止。每次都复核权限，不缓存资产。启动和逐轮读取分别等待最多 900 和 400 毫秒，某一路超时可使用另一路的结果。插件在 2 秒和 1 秒总预算内为进程开销预留时间，Windows 预留 450 毫秒，其他系统预留 100 毫秒。调度或退出耗时仍可能使总时间超出预算。

Windows agy 1.5.30 实际运行两个 CLI 会话。会话 A 写入 L0，本机推理服务提炼出 L1。另一个 Agent 命中该私有记录 0 次。会话 B 在首次调用前注入该 L1。两个回合都在宿主模型生成前终止。A、B 的 SessionStart 分别耗时 566、582 毫秒，PreInvocation 为 347、425 毫秒，Stop 为 599、633 毫秒。[原始耗时与召回证据](../../adapters/antigravity/test/evidence/day-three-hook-performance.json)

下表为同一 ZIP 的两轮合成事件测试，单位为毫秒。每轮每类事件各启动 20 个独立 Hook 进程，测量从启动到退出的时间。使用真实 Panel、SQLite Core 和 Knowledge，预置 L1。每次启动都校验画像和场景，每次逐轮召回都校验 L1 和 Skill。两轮均通过 9 个工具的 11 次 stdio 调用。当前包未重新执行宿主工具发现。

| 运行条件 | 事件 | p50 | p95（最近秩） | 最慢 | 超预算 |
|---|---|---:|---:|---:|---:|
| 并行运行其他测试，启用 Node 编译缓存 | SessionStart | 404 | 564 | 569 | 0/20 |
| 同上 | PreInvocation | 290.5 | 395 | 1094 | 1/20 |
| 单独运行，未设置 NODE_COMPILE_CACHE | SessionStart | 539 | 643 | 675 | 0/20 |
| 同上 | PreInvocation | 347.5 | 481 | 492 | 0/20 |

两轮 p95 均在预算内。并行测试中一次 PreInvocation 超出 1 秒目标 94 毫秒，仍成功注入。以上数据只代表本机测试条件。

## 故障、权限与迁移

[HTTP 故障脚本](../../MemoryCore/scripts/test-antigravity-http.mjs)在隔离 Core 中使用[中断探针](../../MemoryCore/scripts/fixtures/antigravity-interrupt.mjs)，同一次强制退出覆盖两个通道的三个阶段。重启后用原 ID 重放。SQLite 与 MongoDB 7.0.24 副本集分别持久化绑定和去重记录，两轮都用 SQLite 存储 L0，Skill 使用本地文件。下表的数字是消息数。Skill 的工具调用及结果构成一对。

| 中断位置 | 预期 | SQLite 元数据 | MongoDB 元数据 |
|---|---|---|---|
| 取得占用，写入前 | 60 秒租约后补写一次 | Chat 0 → 1，Skill 0 → 2（一对） | Chat 0 → 1，Skill 0 → 2（一对） |
| 数据落库，去重记录未提交 | 至少一次投递允许重复 | Chat 1 → 2，Skill 1 → 2 | Chat 1 → 2，Skill 1 → 2 |
| 去重记录已提交，响应丢失 | duplicate 返回原结果 | Chat 1 → 1，Skill 1 → 1 | Chat 1 → 1，Skill 1 → 1 |

- 第二行两个通道各多写 1 条。正常重放和已提交前缀保持原 ID。4 个并发 HTTP 请求只有一次新写。[双后端契约](../../MemoryCore/scripts/test-antigravity-state.ts)还覆盖 12 路并发、旧写者延迟 ACK 返回 LEASE_LOST、同 ID 不同内容冲突、旧 confirmed/committed 原 ID、writing/uncertain 过期接管和损坏回执报错。
- [客户端故障测试](../../adapters/antigravity/test/recovery.test.mjs)使用独立 Node 子进程和本机 HTTP 故障服务。Skill 第二项失败时 Chat 2、Skill 1、待确认 1，恢复后各 2。写入前退出保留指针且远端 0 条，提交后未收响应退出保留 1 条，重放跳过 1 条并新增 1 条。后台续跑和半行等待完整 Stop。HTTP 403、业务码 403、错配回执、旧 Panel、账号切换和目标变更均不能覆盖原确认。相同账号轮换密钥可继续同步。
- [权限回归](../../MemoryPanel/tests/panel/antigravity.test.ts)验证身份和实例伪造被拒、Skill 附件撤权、Knowledge 资产与参数校验以及旧 Core 缺少协议时提示升级。真实 HTTP 测试验证共享对话可读、对源 Agent 写入拒绝、撤销共享后拒绝旧引用。
- [旧来源回归](../../adapters/antigravity/test/importer.test.mjs)核对 Proxy 与 Core 的 9 个来源和协议、7 个既有导入器的 JSONL 扫描、两个根目录重复会话、异常文件和预演不写状态。面板覆盖原有 8 个手动配置选项及 Pi 的默认路由。未向九种代理分别发送在线模型请求。

## 复跑六项 P0 验收

在仓库根目录运行。先安装 MemoryCore、MemoryPanel、MemoryPanel/web、MemoryKnowledge 的开发依赖。Windows 的旧 Pi 测试需要 Git Bash 优先于 WSL 的 bash。准备 Node 24、Python 3.12 和 agy。下列示例使用 PowerShell，临时目录需为空。

```powershell
npm run build --prefix MemoryPanel/web
python adapters/antigravity/package.py dist --worktree --check-panel
$zip = 'MemoryPanel/web/public/downloads/tdam-0.2.0.zip'
agy plugin validate $zip --strict
$env:TDAI_TEST_CANDIDATE_DIR = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
python -m zipfile -e $zip $env:TDAI_TEST_CANDIDATE_DIR
node --test --test-concurrency=1 adapters/antigravity/test/distribution.test.mjs adapters/antigravity/test/transcript.test.mjs adapters/antigravity/test/candidate.test.mjs adapters/antigravity/test/importer.test.mjs adapters/antigravity/test/recovery.test.mjs
npm test --prefix MemoryPanel -- --maxWorkers=2 --minWorkers=1
npm run build --prefix MemoryPanel
npm test --prefix MemoryPanel/web -- --maxWorkers=2 --minWorkers=1
npm run build --prefix MemoryPanel/web
Push-Location MemoryCore
npm test -- --maxWorkers=2
node --import tsx --test scripts/test-antigravity-context.mjs
node --import tsx scripts/test-antigravity-workers.mjs
node --import tsx scripts/test-antigravity-state.ts --mongo
Pop-Location
node MemoryCore/scripts/test-antigravity-http.mjs
node MemoryCore/scripts/test-antigravity-http.mjs --mongo
node adapters/antigravity/test/smoke.mjs --fixture
node adapters/antigravity/test/smoke.mjs --live-stop
Remove-Item Env:TDAI_TEST_HOST_DISCOVERY -ErrorAction SilentlyContinue
node adapters/antigravity/test/smoke.mjs --day2 --hook-perf
node adapters/antigravity/test/fixture-recall.mjs
$env:TDAI_TEST_HOST_DISCOVERY = 'true'
node adapters/antigravity/test/smoke.mjs --day2
Remove-Item Env:TDAI_TEST_HOST_DISCOVERY
# 仅在已配置本机推理服务时验证真实提炼
if ($env:TDAI_TEST_LLM_BASE_URL) { node adapters/antigravity/test/smoke.mjs --model-recall }
```

`TDAI_TEST_PREVIOUS_DIR` 指向待回退版本的解压目录时执行实际降级测试。本次使用前一版 304b8aa0c74e。请在运行测试前设置。`--day2` 使用预置 L1 和隔离的 Knowledge 服务，`KNOWLEDGE_TEST_NODE` 需与 better-sqlite3 的 ABI 匹配，本机使用 Node 22。`--model-recall` 要求将 `TDAI_TEST_LLM_BASE_URL` 指向回环地址的 OpenAI 兼容推理服务，模型别名为 gpt-4o。两个实测脚本可用 `TDAI_TEST_EVIDENCE` 和 `TDAI_TEST_MODEL_EVIDENCE` 输出合成会话的 JSON。请分开运行占用资源较多的联验。

`--hook-perf` 与 `--day2` 一起使用，对每类事件采样 20 次并检查 p95。另行验证宿主工具发现时，需登录 CLI，设置 `$env:TDAI_TEST_HOST_DISCOVERY = 'true'` 并运行 `--day2`。

面板启动开发服务器或构建前端时自动生成下载包。修改插件后请重新启动或构建，复测后更新哈希。Git 仅跟踪插件源码。正式验收时从干净检出构建面板，再用 `python adapters/antigravity/package.py dist --check-panel` 从当前提交独立打包。CI 还会逐字节比对前端 `dist/downloads/` 与两个 Docker 前端构建阶段的产物。

## 评审前尚需核实

依赖顺序为 Core 与 Panel 后端、插件及导入、前端与说明，目标分支 `feat/server_team`。按反序回退，保留去重记录、档案和原始日志。前两天的[服务端 CI](https://github.com/kbob3687-hub/TencentDB-Agent-Memory/actions/runs/48737720692) 和[插件 CI](https://github.com/kbob3687-hub/TencentDB-Agent-Memory/actions/runs/48740509368)已通过，既有相关提交可见 Signed-off-by。第三天改动已按功能提交并附 Signed-off-by。上述 CI 链接只对应前两天，第三天的远程检查结果需按提交另行核对。

真机复核时，按[使用指南](README_CN.md)分别在 App 和独立 IDE 开启干净工作区。记录系统、版本、插件来源、宿主发现工具及 Hook 耗时。用会话 A 读两个合成文件并写入项目约定，等待提炼，再从会话 B 检查召回。追加两次“继续”，取消、恢复后核对最终日志和 L0。单独保留每个宿主的脱敏快照。macOS 还需按上面的分发测试复核安装、执行和升级。
