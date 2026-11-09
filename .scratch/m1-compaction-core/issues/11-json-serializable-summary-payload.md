# 11: Summary 事件必须可 JSON 序列化

**What to build:** `/dsh-vcc` 无法落盘 Summary：DSH 的 `Session.append` 以 `session event "user/message" carries non-JSON-serializable data` 拒绝整条事件，原因是归属信息把不适用的可选字段写成了 `undefined`（`budgetCut` 在默认压缩里必然为空，`cutReason`、`smartKeepFrom` 同理）。落盘前统一剔除 `undefined`，并让单测复刻会话层的序列化校验，使同类字段问题在测试里失败，而不是在用户的会话里。

**Blocked by:** —

**Status:** resolved

- [x] 默认压缩（无尾巴预算切分、无 smart-keep 调整）能成功落盘
- [x] 不适用的可选字段被丢弃，而不是带着 `undefined` 进入事件
- [x] 单测用与会话层等价的校验（`undefined`、非有限数、稀疏数组、异类对象）复刻 `snapshotJsonValue`

## Comments

- 触发条件：`plan.budgetCut === undefined`（绝大多数压缩），此前每次 `/dsh-vcc` 都会失败并回滚。
- 修复：新增 `lib/core/json-payload.js` 的 `jsonPayload()`，在 `runCompactCommand` 里包住整个 Summary 事件；辅助函数只消除"缺席"，不修复真正的非法值（Map/BigInt/函数），后者仍会在落盘处暴露。
