# Files And Changes 把内联脚本里的代码碎片当成文件路径

Status: ready-for-human

## 问题

活体日志中 Summary #1346 的 `[Files And Changes]` 段被 shell 命令里的内联脚本碎片污染：

```
- Created: (+1 earlier) d+=c).on('end', ()=>{const, {try{return, e.seq??0, 1100){console.log(e.seq, ', =1215, D:/Projects/dsh-vcc/.scratch/m3-visible-and-released/issues/01-vcc-config-override-never-applied.md, e.type==='session/summary', =1255){const
- Read: D:/Projects/dsh-vcc/lib/auto-compact.js, D:/Projects/dsh-vcc/lib/core/auto-trigger.js
```

`Created` 里的碎片（`d+=c).on('end', ()=>{const`、`{try{return`、`e.seq??0`、`=1215`、`e.type==='session/summary'`、`=1255){const`）全部来自会话自己的日志扫描命令（`zstd -dc … | node -e "…"`），不是真实文件；同段混有该命令真正读过的文件。

根因在 `lib/core/extract-file-ops.js`：

1. `REDIRECT_RE = /(?:^|[^>])>>?\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g` 对整条 shell 命令文本做扫描，`node -e` 传入的内联脚本体也在扫描范围内：
   - 箭头函数 `=>`：前一个字符 `=` 满足 `[^>]`，`>` 被当作重定向起点，后面的 `d+=c).on('end',`（裸词分支在空白处截断）被捕获成「路径」；
   - 比较 `>=`：同样没有环视，捕获 `=1215`（在 `&` 处截断）；
   - 三元运算符、引号内的脚本文本等都被裸词分支捕获为目标。
2. `redirectedPaths` 对捕获目标没有任何合理性检查：非空且不以 `&` 开头的 token 一律接受。

后果：真实重定向目标与脚本碎片混进同一段落，Summary 的文件活动记录不可信；且这些碎片会被 `mergeCategorized` 在后续每次压缩中继续携带。

## 修复（`lib/core/extract-file-ops.js`）

两层过滤：

1. **收紧正则**：改为 `/(?:^|[^><=])>>?(?![=>])\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g`
   - 前缀 `[^><=]` 排除 `=>`、`<=` 中的 `>`（其前一个字符是 `=` 等比较符）；
   - 后行环视 `(?![=>])` 排除 `>=` 与 `>>>`。
2. **合理性过滤**（新增 `looksLikePath`）：捕获目标以 `$` 开头（shell 变量，如 PowerShell 的 `2>$null`），或含代码标点 `( ) { } [ ] = < > ? ! ' "` 或反引号的，一律不视为路径。`:` 与 `+` 特意不排除——Windows 盘符（`C:/Users/...`）与含 `+` 的文件名是合法的。

已知残留（接受，不过度过滤）：无空格的裸比较（如 `x>y`）仍可能漏过。活体日志未观察到该形态；进一步过滤会误伤真实的无扩展名裸文件名（`> out`、`> Makefile`）。

## 验证

- 现有 4 组重定向测试（`out.log`/`err.log`、`"build/report.txt"`、`ls -la`、`if [ 1 -gt 0 ]`）逐一对照新正则与新过滤器，确认全部仍通过。
- `test/files-and-commits.test.js` 新增用例：
  - 复刻 #1346 的污染命令（`node -e` 内含 `=>`、`>=`、`2>$null`）→ `redirectedPaths` 返回 `[]`；
  - `> $null`、`2>&1` 等 shell 变量/文件描述符目标 → `[]`；
  - 三元表达式 `a>b?'yes':'no'` → `[]`（合理性过滤兜底）；
  - 真实目标保留：`C:\Users\x\out.log`、`/dev/null`、`"my file.txt"`。
- `node --test` 全绿（283/283：基线 277 + issue 04 新增 4 例 + issue 05 新增 2 例）。
- 活体验证待 Host 重启加载新代码（与 M3 同批）；本修复不改变任何写路径语义。

## Comments

- 2026-12-06：M2 自动压缩活体扫描（读取 auto-Summary #1346 正文时发现）：Files 段含大量脚本碎片。根因定位为 `REDIRECT_RE` 对 `node -e` 内联脚本体的误捕获；已按上文修复并补单测。