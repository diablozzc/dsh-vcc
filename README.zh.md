# dsh-vcc

DeepSeek Harness 无 LLM 调用的算法化会话压缩。移植自 [pi-vcc](https://github.com/sting8k/pi-vcc)（MIT）：纯抽取 + 格式化，**不调用模型**。

## 安装

把仓库地址粘贴进 DSH 的 Plugin Manager，或让 agent 执行 `plugin_manager` 的 `install_bundle`：

```text
https://github.com/diablozzc/dsh-vcc
```

本地克隆的话，直接让 `install_bundle` 指向该目录。（不发 npm；GitHub 仓库就是分发渠道。）

## 它做什么

`/dsh-vcc` 把 KeepTail 之前的内容替换成一段结构化 **Summary**，尾巴原样保留。摘要靠抽取编译而不是生成，因此同一段会话永远得到同一份摘要，且零 token 成本。

```
[Early Session Requests]   会话最初的 3 条用户消息
[Files And Changes]        读/建/改过的文件，路径裁剪到公共根
[Commits]                  本会话的提交（hash: subject）
[Tracked Commands]         你指定要记住的命令的最近几次运行
[User Messages]            最近 15 条更早的用户消息
--- (Brief transcript)     按顺序的对话，每条一行，工具调用压成一行并带 (#N) 引用
[dsh-vcc v1] …             归属信息 + KeepTail/token 统计
```

空段不会出现。第二次压缩会**合并**进第一份摘要，而不是覆盖它；`[Early Session Requests]` 永远保持最初那一版。

## 命令与工具

| | |
|---|---|
| `/dsh-vcc` | 立即压缩，保留最后一个用户回合 |
| `/dsh-vcc keep:3` | 保留最后三个用户回合 |
| `/dsh-vcc keep:0` | 全部压进摘要 |
| `/dsh-vcc keep:2 接着把测试补完` | 压缩后把这句话交给 agent |
| `/vcc-recall <查询>` | 检索被压缩掉的历史 |
| `/vcc-config` | 查看本会话的压缩设置 |
| `/vcc-config mode:auto` | 只把本会话切到自动 |
| `/vcc-config reset` | 恢复 profile 配置 |
| `vcc_recall`（工具） | 同一套检索，供模型调用 |

`vcc_recall` 按摘要里打印的 `#N` 引用工作：

- `{ query: "auth token" }` —— 多词 OR 匹配并排序，支持正则（无匹配时回退关键词）
- `{ range: [1250, 1290] }` —— 按序读取区间，每页 20 条
- `{ expand: [1253] }` —— 展开单条全文
- `{ mode: "touched" }` —— 本会话动过的文件及其引用
- `{ query: "#1253:auth.ts" }` —— 该条目里某个文件的内容
- `{ scope: "all" }` —— 同时读被编辑/重试出来的分支（默认只读当前可见对话）

## Web UI 面板

右侧边栏有一个**压缩**标签页。它跟随当前会话，展示：

- **压缩时间线** —— 每次压缩的触发方式（手动/自动）、压缩前后 token 数、保留的用户回合数，以及"合并了上一份 Summary"、全量回退、尾巴裁剪等徽标。
- **Summary 浏览** —— 就地展开最新一份 Summary，或从时间线里展开任意一份旧的。
- **面板内 Recall** —— 搜索框与 `/vcc-recall` 走同一套检索：关键词、`#N` 或 `range:12-40`，最近一次结果显示在搜索框下方。

输入框菜单里也有同一组按会话控制项（模式、阈值、KeepTail、重置），一键可达。

## 自动压缩

把 `mode` 设成 `"auto"`，插件就会在回合收尾时自己检查上下文压力，越过 `autoThreshold`（占窗口的比例，默认 `0.8`）就压一次：

```json
{ "mode": "auto", "autoThreshold": 0.8 }
```

它**不会**替换 DSH 内置的压缩服务，只是增加自己的那条路径。`/compact` 仍然用内置的 LLM 摘要；`/dsh-vcc` 和自动模式产出的永远是 dsh-vcc Summary。`mode: "override"` 为兼容性保留，行为与 `auto` 完全相同（见 [ADR-0003](docs/adr/0003-auto-without-service-takeover.md)）。

默认是 `mode: "manual"`：装上新插件不会改变你现有会话的任何行为。

## 配置

所有选项都能在 DSH 的插件设置里直接改（入口导出了 `Config` schema，界面会据此渲染表单）。无界面的 profile 里，也可以直接写插件那一行的同名键：

| 键 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `mode` | `"manual"` | `manual`、`auto`，或 `override`（等同 `auto`） |
| `autoThreshold` | `0.8` | 触发自动压缩的压力比例 |
| `keepTailTurns` | `1` | 未写 `keep:N` 时的默认 KeepTail |
| `trackedCommands` | `[]` | 需要跨压缩保留的命令前缀 |
| `debug` | `false` | 往 profile 目录写 `dsh-vcc-debug.json` |

配置写错会在加载时直接失败，而不是带着半截配置运行。

### 按会话覆盖

`mode`、`autoThreshold`、`keepTailTurns`、`trackedCommands` 可以按会话不同。`/vcc-config mode:auto` 只改当前会话，选择存在 profile 目录的 `dsh-vcc-sessions.json`，重启后仍在。`enabled` 与 `debug` 仍然是全局的。输入框下方那个控件打开的就是同一组选项。

## Benchmarks

`npm run bench`（或 `node bench/run.js`）用确定性合成会话重放真实压缩管线——离线、无 LLM、固定种子，两次运行结果完全一致。

| 场景 | 回合 | 压缩次数 | 压缩前 tok | 压缩后 tok | 压缩率 | recall（lineage） | recall（all） | keepTail |
|---|---|---|---|---|---|---|---|---|
| short-8 | 8 | 1 | 2919 | 1880 | 35.6% | 8/8 | 8/8 | 100.0% |
| long-40 | 40 | 1 | 16229 | 2809 | 82.7% | 19/40 | 40/40 | 100.0% |
| twice-24 | 24 | 2 | 9814 | 2901 | 70.4% | 19/24 | 24/24 | 100.0% |
| keep0-16 | 16 | 1 | 6815 | 2295 | 66.3% | 16/16 | 16/16 | — |
| 合计 | — | — | 35777 | 9885 | 72.4% | 62/88 | 88/88 | 100.0% |

数字怎么看：

- **压缩率** = `1 − tokensAfter / tokensBefore`，取每个会话的**第一次**压缩。`twice-24` 压了两次，但第二次是在已压缩的会话上合并进既有 Summary，"节省"按构造趋近于零——可引用的是第一轮。
- **Recall** 对每个植入的 needle 跑 `vcc_recall`。`lineage` 只读可见表面，长会话列掉到 19/40，因为 Brief 转录上限 120 行、`[User Messages]` 只留最近 15 条——这是固定大小摘要的诚实代价。`all` 读完整日志，88/88 全部找回：日志里没有任何东西丢失。
- **KeepTail** 要求保留回合的每个事件都在表面上原样存活；全部 100%。`keep0-16` 什么都不保留，保真度无定义。

`node bench/run.js --json` 输出机器可读报告；`--probes` 附每条 needle 的明细。

## 设计

- [GLOSSARY.md](GLOSSARY.md) —— Compaction / Summary / Recall / KeepTail / TrackedCommand 的定义。
- [ADR-0001](docs/adr/0001-own-compaction-surface.md) —— 接管 DSH 的压缩表面，而不是照搬 Pi 的钩子。
- [ADR-0002](docs/adr/0002-surface-replace-write-path.md) —— 通过 `session.append` 带 `surfaceOp: replace` 落地摘要，从不调用 `ctx.compaction`，因此不会触发任何 LLM 摘要。
- [ADR-0003](docs/adr/0003-auto-without-service-takeover.md) —— 自动压缩自己盯压力，不接管压缩服务。

测试：`node --test`（不引入测试框架依赖）。Benchmarks：`npm run bench`。

## 市场上架

本包通过"公开 GitHub 仓库 + `dsh-plugin` 话题标签"被 [dsh-plugin.org](https://dsh-plugin.org/zh) 收录——站点每日扫描该标签，并为每个插件标注兼容状态与目标 DSH 版本。用 `plugin_manager` 的 `install_bundle` 从仓库地址安装（见[安装](#安装)）。

## 状态

M1–M3 均已完成：手动与自动压缩、六段摘要、KeepTail 伸缩、跨压缩合并、全局 `#N` 引用、完整 recall 面、右侧边栏 Web UI 面板、确定性离线 benchmarks。

## 许可证

MIT。派生自 pi-vcc（© 2026 sting8k，MIT）。
