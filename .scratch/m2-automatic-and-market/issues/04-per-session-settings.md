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

- 菜单点击首选 `host.call('set-settings', …)`；该通道在本包上未验证存在，因此失败时回退为把等价 `/vcc-config …` 命令复制到剪贴板，并提示粘贴执行。这样控件不会变成死按钮。
- 客户端不得 `require` 任何 harness 客户端包（practices.md 明令禁止），因此菜单只用 `react` 与五个内置符号渲染，样式用 `currentColor`/`Canvas` 跟随主题。
- **语言判定修正**：`LocaleSnapshot` 的字段是 `active`（字符串），不是 `id`。原先按 `id` 读，取不到就静默回落到英文。现已按 `active` 读，并按渲染时读取（locale 可在挂载后变化），另以 `documentElement.lang` 与 `navigator.languages` 兜底。
- 尚未覆盖的测试面：语言选择发生在客户端渲染里，`node --test` 无法加载 `window.__ModuleLoader__` 形态的 bundle，因此这条路径只有人工目视验证。
- 未能目视验证：菜单外观与点击路径需要页面重载后在浏览器里确认。
