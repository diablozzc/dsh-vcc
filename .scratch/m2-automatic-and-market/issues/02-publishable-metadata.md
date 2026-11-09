# 02: 可发布元数据

**What to build:** 让 `dsh-vcc` 能被 npm 安装、被 `dsh-plugin.org` 收录：包元数据齐全、发布物只含运行所需内容、双语说明与变更日志就位、仓库可打 `dsh-plugin` 标签。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `package.json` 含 `keywords`、`repository`、`homepage`、`bugs`、`author`、`license`
- [x] `files` 只发布运行所需内容（不含测试、规格、docs）
- [x] `engines.dsh` 与 `engines.node` 声明目标版本
- [x] 新增 CHANGELOG，记录 M1 与 M2 的变动范围
- [x] README（中英）写明 `override` 等同 `auto`、不接管内置压缩
- [x] README 说明市场收录方式是 GitHub 仓库 + `dsh-plugin` topic
- [x] 安装后 `plugin_manager install_bundle` 仍成功，命令与工具照常注册
