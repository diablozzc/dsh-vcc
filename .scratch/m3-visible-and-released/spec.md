# dsh-vcc M3 规格说明

Status: needs-triage

> 领域词汇取自 [GLOSSARY.md](../../GLOSSARY.md)；架构受 [ADR-0001](../../docs/adr/0001-own-compaction-surface.md)、[ADR-0002](../../docs/adr/0002-surface-replace-write-path.md)、[ADR-0003](../../docs/adr/0003-auto-without-service-takeover.md) 约束。

## Problem Statement

M1 与 M2 交付了完整的压缩能力：手动与自动压缩、六段式 Summary、跨压缩合并、全局 `#N` 引用、recall 面。但它离"能交到一个用户手里"还差三件事：

1. **不可见。** 压缩之后，转录被 Summary 替换，但 GUI 里没有任何地方能看到"压成了什么、什么时候压的、省了多少 token、压掉了多少历史"。客户端存在感只有输入框下一个胶囊菜单。不认识 `/vcc-recall` 的用户在自动压缩后会觉得"历史没了"，也找不回 Recall 这条路。
2. **不可信。** 没有一个实测数字：压缩率多少、recall 命中率多高、默认参数（阈值 0.8、KeepTail 1）是否合理，全是推断。README 与市场页无数字可引，潜在用户无法判断它值不值得装。
3. **不可发布。** 仓库没有 remote、没有 tag；`package.json` 的 `homepage`/`repository` 指向不存在的 `github.com/dsh-vcc/dsh-vcc`；`main` 分支落后于 `integration/m1-compaction-core`。dsh-plugin.org 的每日扫描依赖公开仓库 + `dsh-plugin` topic，README 里"已上架市场"的说法不成立；`dsh plugin --profile web add dsh-vcc` 也没有 npm 包支撑。

## Solution

- **Web UI 面板**：在会话界面挂一个压缩面板——压缩时间线（时间、触发方式、前后 token）、Summary 浏览、被压历史的检索（复用现有 Recall 语义）。
- **Benchmarks**：可复现地重放合成会话，报告压缩率、recall 命中率、KeepTail 保真度；仍然 LLM-free、确定性、离线。数字进 README 与市场页。
- **发布**：建远程仓库、把集成分支并回 `main`、打 `v0.2.0` tag、加 `dsh-plugin` topic；决定 npm 发布与否，若不发布则修正 README 的安装说明。M3 完成时版本升 `0.3.0`。

## User Stories

### 面板

1. 作为一个压缩过的用户，我想在 GUI 里直接浏览那次的 Summary，这样我不用在转录里翻找。
2. 作为一个用户，我想看到压缩时间线（何时、手动还是自动、压缩前后 token 数），这样我能判断阈值是否合适。
3. 作为一个用户，我想在面板里搜索被压缩的历史，这样我不用记住命令语法。
4. 作为一个用户，我想面板跟随主题与 locale（中英），这样它不显得突兀。
5. 作为一个没有压缩历史的用户，我想面板显示空状态，这样它不报错。

### Benchmarks

6. 作为一个维护者，我想有一个可复现的基准脚本，重放合成会话并报告压缩率与 recall 命中率，这样 README 的主张有数字支撑。
7. 作为一个维护者，我想基准离线运行、不调用 LLM，这样跑它不花钱且结果确定。
8. 作为一个潜在用户，我想在市场页/README 看到实测的压缩率数字，这样我能快速判断它值不值得装。

### 发布

9. 作为一个维护者，我想仓库有远程、tag 与 `dsh-plugin` topic，这样 dsh-plugin.org 的每日扫描能收录它。
10. 作为一个安装者，我想 README 里的安装说明与实际一致（npm 发布或修正文案），这样我不会被误导。
11. 作为一个用户，我想 `main` 与集成分支统一且有版本标记（tag + CHANGELOG），这样升级时我知道变动范围。

## Implementation Decisions

- **面板是客户端 bundle**，沿用 `lib/client.js` 的先例：`window.__ModuleLoader__.load`、只 `require` `react`、不 require 任何 harness 客户端包（practices.md 禁止）、样式用 `currentColor`/`Canvas` 跟随主题。
- **挂载点与数据来源是前置调查**：先用 dsh-doc 查 DSH 会话界面暴露了哪些 slot、客户端能否读到会话事件流；规格不假设具体 slot 名。
- **Recall 走现有命令事务**：面板通过 `commands.execute` 发 `/vcc-recall …`（与 composer 菜单同一路径），不发明新协议、不在客户端解析会话日志。
- **基准放 `bench/`**，不进 `files` 发布清单；合成会话用与 `test/` 相同的事件结构生成；指标计算（压缩率、命中率、KeepTail 保真度）是纯函数。
- **发布顺序**：先把 `integration/m1-compaction-core` 并回 `main`（含 composer 菜单修正），再建仓库、推送、打 tag、加 topic；仓库命名空间与 npm 发布与否由维护者决定（见 Further Notes）。
- 版本号：M3 完成升 `0.3.0`，CHANGELOG 记录面板、基准、发布三件事。

## Testing Decisions

- 主缝不变：纯函数入口 + `compactSession`。
- 新增缝：基准的指标计算是纯函数，`node --test` 可测。
- 面板与 composer 菜单同为客户端 bundle，`node --test` 无法加载 `window.__ModuleLoader__` 形态，只有人工目视验证（与 M2 ticket 04 同样的处理）。
- 发布验证：`npm pack --dry-run` 检查 `files` 清单；仓库结构（remote/tag/topic）人工核对。

## Pre-M3 修复（已交付，计入 M3 验证）

M3 前置实测（2026-12-06，真实会话 seq 706/708 与 recall 抽查）发现三个 M2 缺陷，
自动压缩活体验证（同日，auto-Summary #1346 与后续日志扫描）又发现两个（issues
04/05）。五个均已修复并通过 `node --test`（283/283）；前三个的活体验证依赖
Host 重启加载新代码，与 M3 自动压缩测试同一次重启完成：

1. [01-vcc-config-override-never-applied](issues/01-vcc-config-override-never-applied.md)
   —— `/vcc-config` 会话覆盖从未生效：DSH 只向 shell 子进程注入 `DSH_*`，Host 进程
   `process.env` 缺失导致目录解析为 null。修复为三级 `profileDirectory`
   （identity-gated 的 `~/.dsh` 兜底）+ 内存兜底 + 三种诚实提示。
2. [02-recall-offpath-wording-conflates-compaction](issues/02-recall-offpath-wording-conflates-compaction.md)
   —— Recall 离路径注语把 Compaction 替换误称为"编辑/重试分支"。新增
   `compactionShadowedSeqs`（兼容倒序 replace 区间与 `sourceEventSeqs`），
   range/expand 注语按替换/分支区分。
3. [03-recall-query-missing-wide-fallback](issues/03-recall-query-missing-wide-fallback.md)
   —— `query` 与 `touched` 无整日志兜底，工具描述过度承诺。补上 reason-aware 兜底；
   `scope:'all'` 不二次兜底。
4. [04-files-section-absorbs-script-fragments](issues/04-files-section-absorbs-script-fragments.md)
   —— auto-Summary #1346 的 Files And Changes 段被 `node -e` 内联脚本碎片污染
   （`=>`/`>=`/`$null` 被当成重定向目标）。收紧 `REDIRECT_RE` 环视 +
   `looksLikePath` 合理性过滤；裸比较 `x>y` 为已接受残留（活体未观察到）。
5. [05-previous-summary-fallback-adopts-host-checkpoint](issues/05-previous-summary-fallback-adopts-host-checkpoint.md)
   —— `findPreviousSummary` 尾注兜底会把逐字引用 `[dsh-vcc v1]` 的 Host
   checkpoint 当作上一条 Summary，导致结构化段落丢失、Brief 污染。加 kind
   门槛：非空外来 `source.kind` 不参与兜底；source 缺失的 markerless 旧
   Summary 仍可合并。

对 M3 的直接影响：自动压缩测试必须先重启 Host，再重新执行 `/vcc-config threshold:0.4`
（issue 01 的验证步骤）——threshold 0.4 ≈ 52.4k tok 低于 Host 原生 `compaction-basic`
的 0.6 ≈ 78.6k tok，dsh-vcc 才会先触发。

### 活体验证记录（2026-12-06，重启后同一会话）

- **issue 01** ✓：`/vcc-config threshold:0.4` 回显成功且无"未能应用"后缀；
  `dsh-vcc-sessions.json` 落盘 `{"autoThreshold": 0.4}`（seq 1226–1227）。
- **自动压缩首次活体触发** ✓：第 8 回合末（seq 1346）出现 `trigger: 'auto'` 的
  `[dsh-vcc v1]` Summary——28 items、KeepTail 1/8、`previousSummaryUsed: true`、
  `surfaceOp: {op:'replace', startSeq:1318, endSeq:1322}` + 29 条 `sourceEventSeqs`
  引用、零 LLM 调用。Host 按新表面重建了下一请求上下文（Summary 尾注行出现在
  后续回合的模型输入中），证明 replace 真正落地而非仅追加日志。
- **与 Host 原生 `compaction-basic` 的共存观察**（无冲突，两层各司其职）：
  1. 时序差：Host 每步 prune 可先于回合末把压力压到 0.4 阈值之下（第 7 回合末
     因此跳过；第 8 回合推高上下文后触发）。
  2. Host 的 LLM 检查点会引用 dsh-vcc Summary 文本（多条 checkpoint 消息含
     `[dsh-vcc v1]` 字样）。
  3. dsh-vcc 的 replace 区间吸收了 Host checkpoint（#1318）与 system-reminder
     （#1321/1322），内容保留在 Summary 内（`previousSummaryUsed: true`），
     模型上下文不丢信息。ADR-0003（不接管压缩服务）在真实双层环境下成立。
- **issues 02/03 活体验证** ✓（2026-12-06，同一会话，auto-Summary #1346 真实数据）：
  - `/vcc-recall range:1318-1322`（#1346 的 replace 区间）→ 当前路径零命中，
    整日志兜底捞回 3 条被压条目（#1318/#1321/#1322），注语精确命中全替换分支
    "entries a Compaction replaced"（无分支尾巴）；"3 messages" 正确排除
    compaction/step 非条目事件。**issue 02 ✓**。
  - 同词 `scope:'all'` → "Page 1/3 (14 matches (scope: all))"，含早期被压条目
    （#89/#283/#298…）与分页页脚、无二次兜底注语；on-path 查询（不带 scope）
    → 5 条可见路径命中、无兜底注语（正确行为）。**issue 03 ✓**。
  - query 兜底分支未直接活体触发（测试词被本轮推理文本带上可见路径），由
    range 路径（共享代码）+ 单元测试覆盖。
- **共存观察补充**（本轮日志扫描新证据，均无冲突）：
  4. Host 原生压缩同样走顶层 `surfaceOp: replace` 写路径（#1392/#1418/#1458），
     且区间可倒序（#1418: 1392→1381）——ADR-0002 是 Host 的规范表面操作，
     `compactionShadowedSeqs` 的 Min/Max 合并被真实倒序区间验证。
  5. checkpoint #1392 replace 1346–1355 并引用 #1346——**Host 检查点吞掉了
     dsh-vcc 的 auto-Summary**（表面层面）；dsh-vcc 日志数据完好，`scope:'all'`
     仍可召回。#1392 的 `sourceEventSeqs` 还引用了 KeepTail 内的 #1325——
     recall 的 shadowed 集合对 Host checkpoint 同样生效（on-path 查询正确
     排除 #1325）。
  6. Host 检查点文本会逐字引用 `[dsh-vcc v1]` 尾注（本日志 15+ 条 checkpoint
     含该字样）。⚠️ 连带风险：`findPreviousSummary` 的尾注兜底会把这类
     checkpoint 文本当作"上一条 Summary"，而 `parseSummary` 无法解析非
     `[Title]` 开头的文本（`merge-summary.js:60-70`：首行不匹配 `HEADER_RE` →
     head 为空、整段 prose 沦为 briefTranscript）→ 下次合并时结构化段落
     （含钉住的 Early Session Requests）丢失、Brief 被 Host prose 污染且
     超 120 行预算时头部先被截断。**已修复**
     （[issue 05](issues/05-previous-summary-fallback-adopts-host-checkpoint.md)，
     判别性单测已补，活体验证待 Host 重启）：尾注兜底跳过带非空外来
     `source.kind`（如 `compact-checkpoint`）的事件
     ——兜底本意是"丢失标记的旧 dsh-vcc Summary"，不是引用尾注的外来事件。

## Out of Scope

- **跨会话 Recall**：隐私边界，需单独 ADR 与 opt-in 设计——留给 M4。
- **子代理压缩配置、回合内压力守卫、BM25 recall 排序、可观测指标**：M4。
- **`override` 的完整语义**（接管 compaction 服务）：ADR-0003 已决策暂缓。
- **Summary 段落标题的 i18n、多模态（图像）recall**：不做。

## Further Notes

- 未决问题（需维护者决定）：
  1. GitHub 仓库命名空间：`package.json` 现在写的是 `dsh-vcc/dsh-vcc`，确认用这个还是个人命名空间。
  2. npm 发布：若无 npm 账号或不打算发布，README 的 `dsh plugin --profile web add dsh-vcc` 与 "Market listing" 文案必须修正。
  3. 面板 slot：若 DSH 会话界面没有合适的 slot，面板退化为 composer 菜单的扩展（加一个"查看压缩历史"入口）。
- M2 规格说过"本仓库目前没有 remote，发布流程需要先建仓库"——M3 落实它。
- 客户端语言判定读 `LocaleSnapshot.active`（见 M2 ticket 04 的 Comments），面板沿用同一处理。