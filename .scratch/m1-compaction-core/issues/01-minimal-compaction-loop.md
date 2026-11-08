# 01: /dsh-vcc 最小闭环

**What to build:** 用户在会话里输入 `/dsh-vcc`，当前会话在 KeepTail 之前的内容被替换为一段 Summary，KeepTail 原文保留，压缩结果以 DSH 的压缩结果形状落地。这一票把整条路走通：适配层（DSH 会话事件流 → 核心层认识的"分支条目序列"）、切点选择、Brief transcript 段、格式化、`/dsh-vcc` 命令注册，以及一条能跑起来的测试运行方式。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `/dsh-vcc` 注册为一条命令：默认保留最后一个用户回合，`keep:N` 覆盖保留回合数，`keep:` 之后的自由文本在压缩完成后回送给 agent
- [ ] 压缩后 Summary 至少包含 `[User Messages]` 与 Brief transcript 两段，工具调用在 transcript 里压成一行
- [ ] KeepTail 之前的条目进摘要、之后的原样保留；压缩结果携带摘要文本、`firstKeptEntryId`、压缩前 token 估计
- [ ] 摘要的 `details` 块带 `compactor: "dsh-vcc"`，可与内置摘要区分
- [ ] 会话太短（无可压缩内容）时返回"还没有可压缩的内容"而不是空摘要
- [ ] 切点不落在工具结果中间；找不到安全边界时回落到全压并把 `firstKeptEntryId` 置为哨兵空串
- [ ] 存在一条命令可跑的核心层单元测试（Node 内置 test runner，无新增测试框架依赖）
