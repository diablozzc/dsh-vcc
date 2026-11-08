# 03: Files And Changes 与 Commits 两段

**What to build:** Summary 里出现 `[Files And Changes]`——本会话被读、写、改过的文件，路径裁剪到公共根；以及 `[Commits]`——本会话做过的提交（hash + subject）。用户压完不用回头翻工具调用就知道动过哪些文件、代码基线在哪。

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] 摘要包含 `[Files And Changes]`，区分"修改过"与"读取过"，路径裁剪到公共根
- [ ] 摘要包含 `[Commits]`，最多列出本会话最近 8 条提交的 hash + subject
- [ ] 会话里没有任何提交时，`[Commits]` 段整体不出现
- [ ] 空段一律不出现（不渲染空标题）
