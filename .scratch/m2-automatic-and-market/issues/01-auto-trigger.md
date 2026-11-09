# 01: 自动压缩触发

**What to build:** 配置 `mode: "auto"` 时，插件在回合收尾处自己检查上下文压力，越过 `autoThreshold` 就执行一次与 `/dsh-vcc` 完全同源的 Compaction。任何失败都静默降级，回合照常结束。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `autoThreshold` 成为 Config 键：0–1 之间的数，默认 `0.8`，越界或非数值在加载时报可读错误
- [x] `mode: "manual"` 下不注册任何自动行为（装上新插件不改变现有会话）
- [x] `mode: "auto"` 下监听 `agent/turn-stopping`，压力达到阈值时触发压缩
- [x] 没有 `tokenMeter` 服务时自动模式不触发（不拿估算值冒充压力）
- [x] 同一回合不会连续压缩两次（每会话在途标记）
- [x] 自动路径与手动路径共用同一个压缩内核，产出同一种六段式 Summary
- [x] 自动压缩抛错时被吞掉，回合正常结束，`debug` 打开时记录失败原因
- [x] 卸载插件后监听被移除
- [x] 判定逻辑是可纯测的独立函数（要不要压与怎么压分开）
