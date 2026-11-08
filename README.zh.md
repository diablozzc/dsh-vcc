# dsh-vcc

DeepSeek Harness 无 LLM 调用的算法化会话压缩：纯抽取 + 格式化，不调用模型。
移植自 [pi-vcc](https://github.com/sting8k/pi-vcc)（MIT）。

## 安装

```bash
dsh plugin --profile web add dsh-vcc
```

或从本地目录安装（`plugin_manager install_bundle <本目录绝对路径>`）。

## 用法（M0 空壳——核心在 M1）

- `/dsh-vcc` —— 立即压缩，保留最后一个用户回合，`keep:N` 保留最后 N 个回合，`[prompt]` 压缩后回送给 agent。
- `/vcc-recall` —— 在聊天界面内检索已被压缩的历史。
- `vcc_recall` 工具 —— agent 搜索被压缩历史（`query`、`range`、`expand`、`mode:"touched"`、`scope:"all"`）。

## 设计

见 [GLOSSARY.md](GLOSSARY.md) 与 [docs/adr/](./docs/adr/)。

- **压缩（Compaction）**：用六段式 Summary 替代早期内容，保留 KeepTail 原文。
- **双埋（Dual evidence encoding）**：每个 Summary 同时带 `details.dshVcc` 机器块与正文 `#NNN` 引用。
- **自有压缩表面（ADR-0001）**：Host 侧服务驱动 `compaction.compactNow`，pi hooks 映射为 DSH 的 `context` / `system-prompt/assemble` 监听。

## 许可证

MIT。派生自 pi-vcc（© 2026 sting8k，MIT）。
