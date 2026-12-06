# /vcc-config 会话覆盖从未真正生效

Status: ready-for-human

## 问题

用户在真实会话里执行 `/vcc-config threshold:0.4`（seq 706/708），返回文本声称
"the override applies to this session but could not be saved"，但随后读取的有效
设置仍是 profile Config 的 `threshold 0.8`——覆盖既没有落盘，也没有在进程内生效，
提示语还自相矛盾（声称"生效"却什么都没存）。

## 根因

DSH 只把 `DSH_HOME` / `DSH_PROFILE` / `DSH_PROFILE_DIR` 注入给 shell 工具启动的
子进程（`dsh-shell-env`，"process.env is never modified"）。Host 进程内的插件
`process.env` 没有这些变量 → `profileDirectory(process.env)` 返回 null →
`writeStore` 写失败，同时 `readSessionOverride` 也返回 undefined → 覆盖从未被应用。
同一缺陷还静默破坏了 `writeDebugSnapshot`。

## 修复

- 新增 `lib/core/host-paths.js`：三级 `profileDirectory(env)`——
  1. `env.DSH_PROFILE_DIR`（shell 注入路径，测试与子进程用）；
  2. `env.DSH_HOME` + `env.DSH_PROFILE` → `join(home, 'profiles', profile)`；
  3. **identity-gated** 兜底：仅当 `env === process.env`（真实 Host 进程）时
     `join(homedir(), '.dsh')`；合成 env（如测试的 `{}`）仍解析为 null，
     既有测试保持绿色且绝不写真实 home。
- `lib/session-store.js`：内存兜底 `memoryOverrides` Map（键为 `directory\u0000sessionId`，
  目录间不串扰）；`writeSessionOverride` 返回 `{ok, persisted, override?}`。
- `lib/config-command.js`：三种诚实提示——成功落盘无附注；`persisted:false`
  注明"本会话生效但重启即失"；`ok:false` 注明"未能应用，请改用 cordis.patch.yml"。
- `lib/core/debug-snapshot.js`：改用共享 `host-paths.js`（删除本地副本）。

## 验证

- `node --test` 277/277 通过（含新增：persisted 标志、内存兜底、目录间隔离、
  两条提示语、host paths identity-gate）。
- 待人工验证（需 Host 重启加载新代码）：重启后重新执行 `/vcc-config threshold:0.4`，
  必须持久化到 `~/.dsh/dsh-vcc-sessions.json` 且回显 `threshold 0.4`。

## Comments

- 2026-12-06：修复完成并通过单元测试。与 M3 自动压缩测试联动：重启后先执行本
  issue 的验证步骤，threshold 降到 0.4 后自动压缩才会在 Host 原生 compaction-basic
  （0.6 ≈ 78.6k tok）之前先触发（0.4 ≈ 52.4k tok）。
- 2026-12-06（Host 重启后）：**活体验证通过**。会话日志 seq 1226 `command/run`
  `vcc-config threshold:0.4` → seq 1227 `command/done` `kind: "success"`，文本
  `dsh-vcc: auto · threshold 0.4 · keep 1 for this session.`（无附注 = persisted
  路径）；`~/.dsh/dsh-vcc-sessions.json` 落盘 `{"autoThreshold": 0.4}`。旧代码在
  此步骤必然回显 0.8 并附"未能应用"注记，故新代码确认已加载、覆盖真正生效。