# 03: 插件设置表单

**What to build:** 在 DSH 的插件设置里能直接看到并修改 dsh-vcc 的配置（模式、阈值、KeepTail、被跟踪命令、debug），而不是只能手改 YAML。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 入口导出 `Config` schema（与 DSH 自有插件同形：`Config, apply, inject, name`）
- [x] 六个配置项都有默认值与一句说明，供表单渲染
- [x] schema 与运行时默认值一致，且 schema 解析后的值能通过运行时校验
- [x] `keepTailTurns: 0` 合法，负值与小数被拒
- [x] `autoThreshold` 限定在 (0, 1]
- [x] 设置被绕开（手改 YAML 写错）时 `apply` 仍在加载期报错
- [x] 重新安装后 `application: applied`，无 warning

## Comments

- 依赖 `@deepseek-ai/schemastery@^3.18.5`（与 dsh 0.2.2-rc.1 自带版本一致），插件的 `dependencies` 增加这一项。
- `link:` 安装不会解析被链接包的依赖，因此仓库内需要 `npm install` 一次，`node_modules/` 已加入 `.gitignore`。
- 无法在本机用浏览器目视确认表单已出现；验证依据是：导出形状与 `dsh-context` 完全一致、schema 可投影为 JSON、Loader 接受该行。若设置页未出现，下一步应检查 `settings.plugins.tab` 的注册。
