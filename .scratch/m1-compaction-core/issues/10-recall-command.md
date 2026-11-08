# 10: /vcc-recall 命令面

**What to build:** 同样的检索能力有一个命令版本：用户可以直接输入 `/vcc-recall auth token scope:all`，结果既显示在聊天里，也传给 agent 作为上下文。这样用户不必记工具的 JSON 参数。

**Blocked by:** 08

**Status:** ready-for-agent

- [ ] `/vcc-recall <自由文本>` 把剩余文本当查询执行检索
- [ ] `key:value` 形式的作用域参数（如 `scope:all`、`page:2`）被解析，不被当成查询词
- [ ] 结果在聊天里可见，同时作为消息传给 agent
- [ ] 空查询时给出用法提示而不是报错崩溃
- [ ] 与 `vcc_recall` 工具使用同一检索实现，结果口径一致
