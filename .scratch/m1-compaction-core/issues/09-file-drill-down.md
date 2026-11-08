# 09: 按文件下钻

**What to build:** 用户或 agent 能顺着"文件"这条线索回到被压掉的细节：`vcc_recall({ mode: "touched" })` 给出动过的文件与对应引用号之后，可以用 `vcc_recall({ query: "#1253:auth.ts" })` 从那条引用里取出某个文件的内容，直接看到某次读或写的具体文本。

**Blocked by:** 08

**Status:** ready-for-agent

- [ ] `#N:path` 形式的查询能从该条引用里取回该文件的内容
- [ ] 取不到该文件时给出可读的说明而不是空结果
- [ ] 与 `[Files And Changes]` 段列出的文件口径一致（读/写/改都算）
