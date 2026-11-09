# dsh-vcc M2 规格说明

Status: ready-for-agent

> 领域词汇取自 [GLOSSARY.md](../../GLOSSARY.md)；架构受 [ADR-0001](../../docs/adr/0001-own-compaction-surface.md)、[ADR-0002](../../docs/adr/0002-surface-replace-write-path.md)、[ADR-0003](../../docs/adr/0003-auto-without-service-takeover.md) 约束。

## Problem Statement

M1 让用户可以在上下文快满时手动输入 `/dsh-vcc`。但真实使用里没人愿意盯着上下文水位：会话是**在用户没注意的时候**长满的，等到模型开始报 context overflow 或者被内置压缩偷偷换成一段 LLM 摘要时，已经晚了，而且那份摘要不可复现、也丢了文件/提交/命令这些事实。

同时，插件现在只能从本地目录装。目标是把 `dsh-vcc` 发到 `dsh-plugin.org`，让别人也能用一条命令装上——这就要求包元数据、图标、双语说明、以及能被市场扫描到的仓库标签齐全。

## Solution

- **自动压缩（`mode: "auto"`）**：插件自己盯着上下文压力，越过阈值就在回合收尾处做一次 Compaction。它**不替换** DSH 的 `compaction` 服务（见 ADR-0003），因此不会与内置压缩抢锁，也不会在用户没同意时关掉内置能力。
- **默认仍然安全**：`mode` 默认 `manual`，只有显式配置才自动触发；自动路径任何异常都吞掉，绝不让一次失败的压缩弄坏用户的回合。
- **可发布**：包元数据、关键词、仓库、许可证归属、双语 README、变更日志齐备，仓库打 `dsh-plugin` topic 即可被 `dsh-plugin.org` 收录。

## User Stories

### 自动压缩

1. 作为一个长时间跑任务的用户，我想在上下文压力超过阈值时插件自动压缩，这样我不必盯着水位手动敲命令。
2. 作为一个用户，我想自动压缩发生在回合收尾、没有待办工具调用的时候，这样它不会切断进行中的工具调用。
3. 作为一个用户，我想能配置触发阈值（占窗口的比例），这样我能决定"早压一点"还是"尽量撑满"。
4. 作为一个用户，我想默认值是 `manual`，这样装上新插件不会改变我现有会话的行为。
5. 作为一个用户，我想自动压缩失败时静默降级、回合照常结束，这样插件的 bug 不会变成我的故障。
6. 作为一个用户，我想自动压缩与手动压缩产出同样的六段式 Summary，这样两条路径没有行为差异。
7. 作为一个用户，我想自动压缩后仍然能用 `vcc_recall` 找回被压掉的历史，这样自动路径不削弱 recall。
8. 作为一个用户，我想同一个回合里不会连续压缩两次，这样我不会得到一串空摘要。
9. 作为一个用户，我想没有安全切点时自动压缩直接放弃（而不是压出一个没用的摘要），这样我不会丢失 KeepTail。
10. 作为一个用户，我想自动压缩的结果能从 debug 快照里看到触发原因（压力 vs 手动），这样我能判断阈值是否合适。

### 可发布

11. 作为一个想装它的人，我想 `package.json` 里有描述、关键词、仓库、许可证、作者，这样市场页面有据可查。
12. 作为一个审查者，我想仓库带 `dsh-plugin` 主题标签，这样 `dsh-plugin.org` 的每日扫描能收录它。
13. 作为一个用户，我想中英双语 README 都说明它不调用模型，这样我能立刻判断它省不省钱。
14. 作为一个用户，我想有 CHANGELOG 记录 M1/M2 各做了什么，这样升级前我知道变动范围。
15. 作为一个谨慎的用户，我想 `files` 字段只发布运行所需内容（不含测试与规格），这样安装体积可控。
16. 作为一个 npm 用户，我想 `engines.dsh` 明确声明目标版本，这样版本不匹配时安装就报错而不是运行期出错。

## Implementation Decisions

- 自动触发挂在 `agent/turn-stopping`（serial，可 await），而非替换 `ctx.compaction`。理由与代价见 ADR-0003。
- 压力来自 `ctx.tokenMeter.contextPressure(session)`；没有该服务时自动模式静默不触发（而不是用估算值猜）。
- 阈值 `autoThreshold`（0–1，默认 0.8）是 Config 新键；`mode` 只接受 `manual | auto | override`，M2 实现 `manual` 与 `auto`，`override` 仍保留但**行为等同 `auto`** 并在文档里写明。
- 手动与自动共用同一个 `compactSession` 内核：命令只负责解析参数与把结果映射成 `CommandResult`。
- 自动路径的代价：不与内置压缩互斥，两者可能各压一次；已用"每会话在途标记"防止自己连压。
- 发布物不含 `.scratch/`、`test/`、`docs/`；`files` 显式列出。

## Testing Decisions

- 主缝不变：`compactSession` 与各纯函数入口。
- 新增一缝：**自动触发判定**（纯函数 `shouldAutoCompact({ pressure, threshold, mode, inFlight })`），把"要不要压"与"怎么压"分开，前者可以纯测。
- 集成缝：`apply` 里确实监听了 `agent/turn-stopping`，且卸载后监听被移除。
- 依然不引入测试框架依赖，`node --test`。

## Out of Scope

- **真正替换 `ctx.compaction` 服务**（`override` 的完整语义）：需要实现 DSH 的持久锁与生命周期事件，且会与内置压缩互斥，风险高于收益；M2 不做，ADR-0003 记录理由。
- **压缩后自动继续**：DSH 自身在自动压缩后会继续，无需插件介入；不做。
- **跨会话 recall**：隐私边界，保持单会话。
- **benchmarks / 压缩率数字**：不影响可用性，后续单独做。
- **Web UI 面板**：M2 之后；当前 client 只保留最薄声明性存在。
- **i18n 扩展语言**：先保证中英。

## Further Notes

- 市场收录方式：GitHub 公开仓库 + `dsh-plugin` topic，站方每日扫描，人工标注 `verified`/`dshTarget`。本仓库目前没有 remote，发布流程需要先建仓库。
- `override` 在文档中必须写明"等同 auto，不会接管内置压缩"，否则用户会以为它能替代内置压缩。
