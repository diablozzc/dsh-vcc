# 02: Early Session Requests 与 User Messages 两段

**What to build:** Summary 里出现 `[Early Session Requests]`——会话最初三个用户请求原文，以及 `[User Messages]`——最近 15 条更早的用户消息（每条一行、上限 300 字符）。这两段让压缩后的 agent 仍然记得会话本来要解决什么、以及用户提过哪些要求。

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] 摘要包含 `[Early Session Requests]`，内容是会话最早三个用户消息原文
- [ ] 摘要包含 `[User Messages]`，内容是最近 15 条更早的用户消息，每条一行、超过 300 字符截断
- [ ] 被扩展注入的消息（非用户亲自键入的）不计入这两段
- [ ] 用户亲手写的 shell 执行条目以 `$ cmd` 形式出现，而不是被当成用户正文
- [ ] 两段在只有一条用户消息时不会互相矛盾或重复渲染同一条
