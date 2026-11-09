# 04: 按会话设置与输入框下方的菜单

**What to build:** 每个会话可以有自己的压缩行为（手动/自动、阈值、KeepTail、被跟踪命令），不牵动 profile 里的全局配置；输入框下方的 `VCC` 从静态文字变成可点菜单，用来切这些值。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 新增 `/vcc-config`：无参数显示本会话生效值及来源，`mode:`/`threshold:`/`keep:`/`tracked:`/`reset` 修改
- [x] 覆盖项按会话存盘（profile 目录下的 `dsh-vcc-sessions.json`），重启后仍在
- [x] 只允许按会话覆盖 `mode`、`autoThreshold`、`keepTailTurns`、`trackedCommands`；`enabled`/`debug` 仍是全局
- [x] 手动压缩与自动压缩都经同一个 `settingsForSession`，不会一条路径生效另一条不生效
- [x] 即使 profile 是 `manual`，也监听 `agent/turn-stopping`，否则按会话开 `auto` 不会生效
- [x] 存盘文件损坏/版本不符/目录不可写时降级为"无覆盖"，且命令明确告知未保存
- [x] 输入框下方的控件改为可点菜单：手动 / 自动 / 自动+阈值 / 保留两回合 / 恢复默认
- [x] 菜单文本按客户端 locale 在中英之间选择

## Comments

- **点击即执行**：菜单项不再复制命令，而是走宿主自己的命令事务 `commandUi.execute(session, line)`（其底层是 `ctx.remote.commands.execute(sessionId, line, [])`），所以处理器真的会跑。取不到 `commandUi` 时直接退到 `ctx.remote.commands`。
- **会话来源**：`conversation.composer.dock` 渲染时 props 是空的（`renderSlot(..., {})`），所以按顺序解析：slot props → `ctx.sessions.sessionOf(ctx)`（会话作用域注册时可用）→ 页面 URL 里的会话 id。
- 失败时不再显示整句提示，只在按钮上出现一个字符状态（`…` 进行中、`✓` 已应用、`!` 失败），并把原因写到包标记的 `console.error`，避免占位文字破坏排版。
- 客户端不得 `require` 任何 harness 客户端包（practices.md 明令禁止），因此菜单只用 `react` 与内置符号渲染，样式用 `currentColor`/`Canvas` 跟随主题。
- **语言判定修正**：`LocaleSnapshot` 的字段是 `active`（字符串），不是 `id`。原先按 `id` 读，取不到就静默回落到英文。现已按 `active` 读，并按渲染时读取（locale 可在挂载后变化），另以 `documentElement.lang` 与 `navigator.languages` 兜底。
- 尚未覆盖的测试面：语言与执行路径都发生在客户端渲染里，`node --test` 无法加载 `window.__ModuleLoader__` 形态的 bundle，因此这两条只有人工目视验证；失败时按钮显示 `!` 并在控制台留下 `dsh-vcc: applying "…" failed`。
