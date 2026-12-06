# Recall 离路径措辞把 Compaction 替换误称为"编辑/重试分支"

Status: ready-for-human

## 问题

`range` 与 `expand` 的整日志兜底注语固定写 "showing edited or retried branches"，
但被 Summary 以 `surfaceOp: replace` 压掉的条目同样走这条路径——读者会被引去
找一个从未存在的分支。实测：真实会话中 `range:[440,456]` 兜底捞回的被压条目
（#441–#452）全部被冠以分支措辞。

## 修复（`lib/recall.js`）

- 新增导出 `compactionShadowedSeqs(session)`：遍历 `session.ownEvents()`，
  收集每个 `surfaceOp.op === 'replace'` 的 `[min(startSeq,endSeq)..max(...)]`
  （区间可能倒序——合并时新 Summary 替换旧 Summary）与 `sourceEventSeqs` 数组；
  同时兼容顶层与 `data` 内嵌两种字段形态。
- 新增 `offPathReason(entries, shadowed)`：全替换 / 全分支 / 混合三种措辞。
- `range` 兜底注语改用 reason-aware 版本。
- `expand` 将离路径命中拆分为 replaced 与 branched 两组，各自生成单复数一致的
  注语（"#5 was replaced by a Compaction; #4 is not on the current conversation
  path (edited or retried branch)"）。
- 设计决定：`drill` 不加注语（返回原始摘录；发现只覆盖 query/range/expand/touched，
  避免范围蔓延）。

## 验证

- `test/recall.test.js` 新增 `Compaction-aware recall` 组：倒序区间 + sourceEventSeqs
  单元测试、range 混合措辞、expand 拆分注语。`node --test` 全绿。
- ~~待人工验证（需 Host 重启）~~：原计划对旧日志（shadowed 集合 = {430..456} ∪
  {475..481}）重跑 `range:[440,456]`。重启后日志结构已变化，改用自动压缩
  （Summary #1346，replace 1318–1322）的真实区间验证，覆盖面相同——见下。

### 活体验证（2026-12-06，重启后同一会话）

`/vcc-recall range:1318-1322`（#1346 的 replace 区间；当前路径零命中）实际输出：

> Nothing on the current conversation path; showing entries a Compaction replaced (scope:'all').
>
> Range #1318..#1322 (3 messages, scope: all):
>
> #1318 [user] This is an automatically generated checkpoint condensing an earlier span…
> #1321 [user] <system-reminder> …
> #1322 [user] <system-reminder> …

判定：

- 注语精确命中 `offPathReason` 全替换分支（`replaced === entries.length` →
  "entries a Compaction replaced"，无分支尾巴；`lib/recall.js:81-87` 三分支）。
- "3 messages" 正确只计条目（user/assistant/tool message）：1319–1320 的
  compaction/step 事件不入 entries。
- shadowed 集合来自真实顶层 `surfaceOp`（replace 1318–1322）+ 29 条
  `sourceEventSeqs`——`compactionShadowedSeqs` 在活体数据上验证通过。

对 Host 生成 checkpoint 同样有效（同轮日志扫描的附加证据）：

- Host 原生压缩也走 `surfaceOp: replace`，区间可倒序（#1418: startSeq 1392 >
  endSeq 1381；#1458: 1418 → 1402）——Min/Max 合并被真实倒序区间验证。
- checkpoint #1392 的 `sourceEventSeqs` 引用了 KeepTail 内的 #1325：on-path
  查询正确排除 #1325，`scope:'all'` 含它——引用收集对 Host checkpoint 生效。

## Comments

- 2026-12-06：修复完成并通过单元测试。发现来自 M3 前置的 dsh-vcc 实测。
- 2026-12-06：活体验证通过——用 auto-Summary #1346 的真实替换区间 1318–1322
  替代原计划的旧日志区间；倒序区间与 Host checkpoint 引用收集同时获得活体
  证据。验证完毕，可关闭。