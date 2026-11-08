# 06: 跨压缩合并

**What to build:** 一个会话被压第二次、第三次时，新摘要与上一次摘要合并并按上限重截：`[Early Session Requests]` 永远保持最初那一版，其余段与旧摘要合并后重截，Brief transcript 向前滚动。反复压缩不会越压越丢。

**Blocked by:** 01, 02, 03

**Status:** ready-for-agent

- [ ] 第二次压缩时输入上一次摘要，产出摘要包含旧摘要的内容而不只是新窗口
- [ ] `[Early Session Requests]` 在多次压缩后仍是最初的三条用户请求
- [ ] 各段合并后按上限重截，不会无限增长
- [ ] Brief transcript 合并后保留新窗口的条目，旧条目按预算裁剪
- [ ] 旧摘要为空时行为与首次压缩一致
