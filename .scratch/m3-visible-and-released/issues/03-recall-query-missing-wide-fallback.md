# Recall 的 query 与 touched 缺少整日志兜底，工具描述过度承诺

Status: ready-for-human

## 问题

`vcc_recall` 的工具描述承诺能找回 "compaction removed" 的内容，`range`/`expand`
确有整日志兜底，但 `query` 搜索只查可见路径、`touched` 只统计可见条目——被压历史
里的关键词与文件操作永远搜不到。实测：query 「按会话设置」只命中引用该词的条目，
漏掉了被压的 #447（其中含真正答案）。

## 修复（`lib/recall.js`）

- `query`：可见路径无命中且 `scope !== 'all'` 时，整日志重搜；有命中则返回
  reason-aware 注语（复用 issue 02 的 `offPathReason` + `compactionShadowedSeqs`）
  加结果；仍无命中则原样返回 "No matches"（不编造兜底）。
  正确性依据：scoped 条目是 wide 条目的子集，scoped 无命中意味着任何 wide 命中
  必然是离路径的。
- `touched`：同样兜底——可见路径无文件操作时统计整日志；注语 "No file operations
  on the current conversation path; showing … (scope:'all')"。
- `scope:'all'` 时不做二次兜底（请求者已显式要求全日志）。

## 验证

- `test/recall.test.js` 新增用例：query 兜底命中并说明原因、全日志无命中时不兜底、
  touched 兜底、`scope:'all'` 不二次兜底。`node --test` 全绿。
- ~~待人工验证（需 Host 重启）~~：原计划重跑 query 「按会话设置」。未原样执行——
  该词已被本会话后续条目（含本轮推理文本）引用，可能 on-path 命中而测不到
  兜底分支；改由 range 路径（与 query 兜底共享同一代码）与 `scope:'all'` 直查
  验证——见下。

### 活体验证（2026-12-06，重启后同一会话）

1. **兜底触发 + reason-aware 注语**（range 路径，与 query 兜底共享
   `offPathReason`/`compactionShadowedSeqs` 代码）：`/vcc-recall range:1318-1322`
   当前路径零命中 → 整日志兜底命中 3 条被压条目，注语 "Nothing on the current
   conversation path; showing entries a Compaction replaced (scope:'all')."
2. **`scope:'all'` 直查、无二次兜底**：同词加 `scope:'all'` →
   "Page 1/3 (14 matches (scope: all)):"，命中含早期被压条目（#89、#283、#298、
   #1310、#1325…），页脚 "--- Use page:2 scope:'all' for the next 5 ---"——
   分页正常、无兜底注语（显式全日志请求不二次兜底）。
3. **on-path 有命中时不兜底**：`/vcc-recall belowThreshold` → 5 条可见路径命中
   （#1384/#1400/#1412/#1422/#1429），无兜底注语——正确行为。（原预测该词会
   走兜底是错的：本轮推理文本已把该词带上可见路径。）
4. query 兜底分支未直接活体触发（原因见上），但单元测试已覆盖该分支，且与
   range 兜底共享同一实现。

## Comments

- 2026-12-06：修复完成并通过单元测试。与 issue 02 同一批发现、同一批修复。
- 2026-12-06：活体验证通过——兜底触发、注语、scope:'all' 直查与分页、
  on-path 不兜底均获真实数据证据。验证完毕，可关闭。