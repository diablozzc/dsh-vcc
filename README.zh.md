# dsh-vcc

DeepSeek Harness 无 LLM 调用的算法化会话压缩。移植自 [pi-vcc](https://github.com/sting8k/pi-vcc)（MIT）：纯抽取 + 格式化，**不调用模型**。

## 安装

```bash
dsh plugin --profile web add dsh-vcc
```

或用 `plugin_manager` 的 `install_bundle` 装本地目录。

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

## 设计

- [GLOSSARY.md](GLOSSARY.md) —— Compaction / Summary / Recall / KeepTail / TrackedCommand 的定义。
- [ADR-0001](docs/adr/0001-own-compaction-surface.md) —— 接管 DSH 的压缩表面，而不是照搬 Pi 的钩子。
- [ADR-0002](docs/adr/0002-surface-replace-write-path.md) —— 通过 `session.append` 带 `surfaceOp: replace` 落地摘要，从不调用 `ctx.compaction`，因此不会触发任何 LLM 摘要。
- [ADR-0003](docs/adr/0003-auto-without-service-takeover.md) —— 自动压缩自己盯压力，不接管压缩服务。

测试：`node --test`（不引入测试框架依赖）。

## 市场上架

本包通过"公开 GitHub 仓库 + `dsh-plugin` 话题标签"被 [dsh-plugin.org](https://dsh-plugin.org/zh) 收录——站点每日扫描该标签，并为每个插件标注兼容状态与目标 DSH 版本。本地用 `plugin_manager` 的 `install_bundle` 安装，或从 npm 用 `dsh plugin --profile web add dsh-vcc`。

## 状态

M1 与 M2 均已完成：手动与自动压缩、六段摘要、KeepTail 伸缩、跨压缩合并、全局 `#N` 引用、完整 recall 面。后续：Web UI 面板与 benchmarks。

## 许可证

MIT。派生自 pi-vcc（© 2026 sting8k，MIT）。
