# 04: Config 与 Tracked Commands 段

**What to build:** 插件有一份可校验的 Config（`enabled`、`mode`、`keepTailTurns`、`trackedCommands`、`debug`），配置写错时启动即报出可读错误而不是带着半截配置运行；`trackedCommands` 非空时 Summary 出现 `[Tracked Commands]` 段，保留被跟踪命令的最近 10 次运行；`debug` 打开时把每次压缩的过程细节写到 profile 目录下的一个 JSON。

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Config 五项可读可覆盖，`mode` 只接受三个枚举值，非法值被拒绝并给出可读错误
- [ ] `enabled: false` 时插件行为整体停用（命令仍存在但不执行压缩）
- [ ] `trackedCommands` 按前缀匹配，只读 shell 调用，每个命令保留最近 10 次
- [ ] `trackedCommands` 为空时 `[Tracked Commands]` 段不出现
- [ ] `debug: true` 时写出过程细节 JSON（消息数、切点、段名、token 校准），路径在 profile 目录内，不写系统临时目录
- [ ] `keepTailTurns` 作为 `keep` 的默认值生效，显式 `keep:N` 优先
