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
| `vcc_recall`（工具） | 同一套检索，供模型调用 |

`vcc_recall` 按摘要里打印的 `#N` 引用工作：

- `{ query: "auth token" }` —— 多词 OR 匹配并排序，支持正则（无匹配时回退关键词）
- `{ range: [1250, 1290] }` —— 按序读取区间，每页 20 条
- `{ expand: [1253] }` —— 展开单条全文
- `{ mode: "touched" }` —— 本会话动过的文件及其引用
- `{ query: "#1253:auth.ts" }` —— 该条目里某个文件的内容
- `{ scope: "all" }` —— 同时读被编辑/重试出来的分支（默认只读当前可见对话）

## 配置

| 键 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `mode` | `"manual"` | M1 只实现 `manual`；`auto`/`override` 属 M2 |
| `keepTailTurns` | `1` | 未写 `keep:N` 时的默认 KeepTail |
| `trackedCommands` | `[]` | 需要跨压缩保留的命令前缀 |
| `debug` | `false` | 往 profile 目录写 `dsh-vcc-debug.json` |

配置写错会在加载时直接失败，而不是带着半截配置运行。

## 设计

- [GLOSSARY.md](GLOSSARY.md) —— Compaction / Summary / Recall / KeepTail / TrackedCommand 的定义。
- [ADR-0001](docs/adr/0001-own-compaction-surface.md) —— 接管 DSH 的压缩表面，而不是照搬 Pi 的钩子。
- [ADR-0002](docs/adr/0002-surface-replace-write-path.md) —— 通过 `session.append` 带 `surfaceOp: replace` 落地摘要，从不调用 `ctx.compaction`，因此不会触发任何 LLM 摘要。

测试：`node --test`（不引入测试框架依赖）。

## 状态

M1 完成：手动压缩、六段摘要、KeepTail 伸缩、跨压缩合并、全局 `#N` 引用、完整 recall 面。M2 包含自动接管压缩、Web UI 面板与插件市场上架。

## 许可证

MIT。派生自 pi-vcc（© 2026 sting8k，MIT）。
