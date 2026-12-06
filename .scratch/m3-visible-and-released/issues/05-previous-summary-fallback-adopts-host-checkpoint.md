# 尾注兜底把 Host checkpoint 当作「上一个 Summary」，合并输出退化

Status: ready-for-human

## 问题

`findPreviousSummary`（`lib/command.js`）在被替换区间内倒序找「上一个 Summary」：主信号是 `source.kind === 'dsh-vcc-summary'`；兜底接受任何文本含尾注 `[dsh-vcc v\d+]` 的 `user/message`。

问题在于 Host 的 `compact-checkpoint` 正文会逐字引用 dsh-vcc 的尾注（本会话日志中出现多次）。一旦 checkpoint 落入被替换区间、且区间内没有真正的 dsh-vcc Summary（例如 Host checkpoint 的 replace 吞掉了上一个 Summary——活体案例：#1392 吞掉 #1346），兜底就会把 checkpoint 正文误认成「上一个 Summary」。

退化链（`lib/core/merge-summary.js`）：

1. checkpoint 正文首行不匹配 `HEADER_RE`（`splitSummary`，:60-70）→ `head` 为空，整段正文进 `brief`；
2. `parseSummary`（:95-105）解析不出任何结构化段落 → 五个段落全空；
3. `mergeSummaryData` 的空守卫（:191-193）因 `briefTranscript` 非空而不触发 → 垃圾「previous」被当作真实的 previous 参与合并：
   - 钉住的 `earlyRequests`（:211）失去 previous 值，只剩新 span 的内容——原始早期请求永久丢失；
   - Brief 被 Host 正文污染，占用 120 行预算（`BRIEF_MAX_LINES`），`capBriefToLines`（:171-180）超限时从头截断；
   - 正文被再次转写进下一轮 Summary（正文的正文），逐轮恶化；
4. 归因详情里的 `previousSummaryUsed: true`（command.js :204）也失真——声称合并了 previous Summary，实际合并的是外来正文。

修复安全性（git 历史佐证）：`SUMMARY_SOURCE_KIND` 自 ticket 01（78fc89c）即存在，且那一版的 append 就已写入 `source: { kind: SUMMARY_SOURCE_KIND, ... }`；`findPreviousSummary` 到 ticket 06（16843c2）才引入。即所有真实 dsh-vcc Summary 都带 kind 标记，兜底的本意只覆盖「丢失标记的旧 Summary」（source 缺失或为空），而不是引用尾注的外来事件。

## 修复（`lib/command.js`）

`findPreviousSummary` 在主信号判断后增加 kind 门槛：

```js
const sourceKind = event.data?.source?.kind;
if (sourceKind === SUMMARY_SOURCE_KIND) return text;
if (typeof sourceKind === 'string' && sourceKind !== '') continue; // 外来事件，不参与兜底
```

即：声明了非空外来 `source.kind` 的事件（`compact-checkpoint`、`user` 等）直接跳过；只有 source 缺失或为空的事件仍是兜底候选，保留「日志丢失标记」的防御场景。

## 验证

- `test/command.test.js` 新增用例：
  - 区间内含尾注的 Host checkpoint（`source.kind: 'compact-checkpoint'`）→ `previousSummaryUsed === false`（修复前此例为 `true`，即判别性测试：修复前失败、修复后通过）；
  - 无 source 的 markerless 旧 Summary（含尾注）→ `previousSummaryUsed === true`（回归守卫，修复前后都必须通过）。
- `node --test` 全绿。
- 活体验证待 Host 重启加载新代码（与 M3 同批）。

## Comments

- 2026-12-06：M2 自动压缩活体扫描（spec.md 共存观察第 6 条，原记录为「issue 05 候选，待维护者决定」）发现。修复方向与原记录一致（尾注兜底跳过带已知外来 `source.kind` 的事件），并已实现为「跳过一切非空外来 kind」的通用规则；单测已补。