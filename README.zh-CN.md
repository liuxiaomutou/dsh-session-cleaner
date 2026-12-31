# 会话清理（dsh-session-cleaner） v0.3.7

按**会话类型**分别决定动作（归档 / 删除），不再只清理定时任务会话。
旧名 `dsh-automation-session-cleaner` v0.2.0 已由本插件取代。

## 会话类型与默认策略

| 类型 | 判定规则 | 默认「归档」 | 默认「删除」 |
| --- | --- | --- | --- |
| 任务会话 `task` | ID 以 `session-` 开头，且不是子智能体 | 否 | **是** |
| 定时会话 `automation` | ID 以 `dsh-automation-session-` 开头 | 是 | 是 |
| 频道会话 `im` | ID 以 `dsh-im-session-` / `im:` / `xiaoyi-listen-` 开头 | 是 | 是 |

- 永不触碰：子智能体会话（存储头 `origin: "subagent"` 或 `delegationDepth > 0`）以及无法归类的 ID。
  种子/衍生会话（`isSeeded: true` + `parentSession`）属于普通任务会话，不会被误判成子智能体。
- **收藏（置顶）的会话永不清理**：既不自动归档、也不删除，与开关无关（见下文「永久规则」）。
- 两个开关都关掉的类型 = 该类会话完全不动。
- 只勾「删除」未勾「归档」的类型：界面上会给出提醒——未归档的这类会话永远不会被清理（删除只作用于已归档会话）。
- **未被归档的会话永远不会被删除。** 删除只从归档区里删：只有已经在归档区（自动归档或你手动归档）的会话才会被删；
  从未归档的会话即使到了删除天数也一律不动。所以「任务会话只勾删除」意味着它们不会被自动删除，
  除非你先手动归档、或把任务会话的「归档」也勾上（7 天进归档、30 天删除）。
- 默认即「定时会话与频道会话都归档+删除；任务会话只删除不归档」。

## 动作语义

- **归档**：通过 DSH 的 `workspaceRegistry` 把会话标记为归档（数据仍在，侧边栏归档区可见、可恢复）。
- **删除**：只对**已在归档区**的会话生效——删除它的日志目录与投影缓存（`storages/session_projcache/sessions/<id>.json`），并从工作区分组 / 归档集合清理。
  从未归档的会话（含没勾归档的类型）即使到了删除天数也不会被动。
  附件是共享的内容寻址文件，**永不删除**。
- 若某类型同时勾了归档与删除：先到「归档天数」标记归档，再到「删除天数」才真正删除 → 即「归档后的会自动删」。
- 若某类型只勾了删除（例如默认的任务会话）：只删除**已被归档**的该类会话，不再先归档后删。

## 永久规则（与开关无关）

1. **未被归档的会话永远不会被删除** —— 删除只从归档区里删。
2. **已收藏（置顶）的会话永远不归档、也永不删除** —— 收藏即等于永久保留。
   收藏列表来自 Workspace 注册表的 `pinnedSessionIds`（`storages/workspace.json` 的 `global.pinnedSessionIds`），
   与 `archivedSessionIds` 同级；手动归档的会话也仍留在收藏列表里，所以「归档 + 收藏」= 永久保留。
3. 子智能体会话与未知前缀的会话永不被清理；仍在运行或已打开的会话本轮跳过。

想要「归档后过一段时间自动删除」，就**不要**把那类会话加入收藏；
想长期保留某个会话，就把它收藏（右键 → 置顶/收藏）。

## 内置安全护栏

- 跳过当前仍驻留（正在运行 / 已打开）的会话（`sessions.get(id) !== undefined`）。
- 跳过仍在运行的定时任务会话（`dsh_automation.json` 里 `status` 非终态且无 `finishedAt`）。
- 跳过无法解析时间戳的会话。
- 跳过已收藏（`pinnedSessionIds`）的会话：归档与删除都会被跳过，日志里记 `[skip] pinned session is never archived or deleted: <id>`。
- 删除前要求会话已在归档区（`archivedSessionIds`），未归档一律跳过。
- 删除前校验会话目录确实位于 `<DSH_HOME>/sessions` 之下，且目录名与会话 ID 完全一致。

## 设置面板

在 **设置 → 会话清理**（`settings.section`，插件名 `dsh-session-cleaner`）可以看到：

- 启用自动清理（总开关）
- **会话类型 × 动作** 矩阵（任务会话 / 定时会话 / 频道会话，各两列：归档、删除）
- 每种类型的归档天数、删除天数（直接在每个类型行的 归档/删除 开关后面）
- 扫描间隔（分钟）
- 常驻「永久规则」卡片，三条：
  1. 未被归档的会话永远不会被删除 —— 删除只从归档区里删。
  2. 已收藏（置顶）的会话永远不归档、也永不删除 —— 收藏即等于永久保留。
  3. 子智能体会话与未知前缀的会话永不被清理；仍在运行或已打开的会话本轮跳过。
- 恢复默认值
- **清理日志**面板：显示最近 200 行清理日志（每 10 秒自动刷新），并在上方给出扫描器运行状态（运行中/未启动）、上次扫描时间、下次扫描时间与日志文件路径；提供「刷新」与「立即扫描」按钮（立即扫描会先弹确认框，再按当前配置执行一轮清理并刷新日志）。

改动即时生效（`Config` 的叶子字段全部标了 `.volatile()`，无需重启、不写盘也不丢）。
摘要行形如：`每 1440 分钟扫描 · 已启用（任务会话:删除 30 天 · 定时会话:归档 7 天/删除 30 天 · 频道会话:归档 7 天/删除 30 天）`。

同一份表单也挂在插件页的包级配置（`plugins.bundle.config`）与行详情（`plugins.row.config`）上。

## 配置字段

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 总开关；关闭后只保留定时器，不动任何会话 |
| `types.task.archive` | `false` | 任务会话是否归档 |
| `types.task.delete` | `true` | 是否删除**已归档**的任务会话 |
| `types.automation.archive` | `true` | 定时会话是否归档 |
| `types.automation.delete` | `true` | 是否删除**已归档**的定时会话 |
| `types.im.archive` | `true` | 频道会话是否归档 |
| `types.im.delete` | `true` | 是否删除**已归档**的频道会话 |
| `types.<type>.archiveAfterDays` | `7` | 该类型最后活动后多少天归档（1–3650），`<type>` 可为 task / automation / im |
| `types.<type>.deleteAfterDays` | `30` | 该类型最后活动后多少天从归档区删除（1–3650）；该类型同时勾归档+删除时须 ≥ 它自己的 `archiveAfterDays` |
| `checkIntervalMinutes` | `1440` | 扫描间隔（分钟，1–1440，默认每天一次） |

「最后活动时间」取值顺序：定时任务运行记录的 `finishedAt` → `startedAt` → 会话目录内最新的 mtime → 存储头的 `createdAt`。

## 安装 / 升级

源仓库（Gitea）：`https://git.jianxiao.net:8043/liuxiaomu/dsh-session-cleaner.git`

```bash
# 从 Gitea 安装（推荐，源仓库）
dsh plugin --profile web add 'dsh-session-cleaner@git+https://git.jianxiao.net:8043/liuxiaomu/dsh-session-cleaner.git'

# 从 GitHub 安装（需先建好镜像仓库 liuxiaomutou/dsh-session-cleaner）
dsh plugin --profile web add 'dsh-session-cleaner@github:liuxiaomutou/dsh-session-cleaner'

# 从本地目录安装（离线 / 调试）
dsh plugin --profile web add link:/path/to/dsh-session-cleaner

# 升级已装版本
pnpm --dir <DSH_HOME>/profiles/web update dsh-session-cleaner

# 装完重启 DSH（桌面端重启或 dsh restart）
```

> GitHub 推送镜像已配置（Gitea → `https://github.com/liuxiaomutou/dsh-session-cleaner`，
> 每 8 小时或每次提交后同步）。若该 GitHub 仓库尚未创建，镜像会报
> `remote: Repository not found.`，此时请用上面的 Gitea 地址安装。

> 从旧插件 `dsh-automation-session-cleaner` 迁移：先在插件页卸载旧插件（否则两个包会同时挂载、重复清理），
> 再安装本插件。旧名的日志 `/data/dsh/dsh-automation-session-cleaner.log` 不会被继续写入，
> 新日志见下一节。

## 日志

写入候选路径中第一个可写者：

1. `$DSH_PROFILE_DIR/dsh-session-cleaner.log`
2. `$DSH_HOME/dsh-session-cleaner.log`
3. `/tmp/dsh-session-cleaner.log`

在设置页的「清理日志」面板里可以直接看到同一份日志（自动刷新），无需登录主机看文件。
面板读取的是宿主注册在已鉴权 API 通道上的路由：

- `GET /api/dsh-session-cleaner/logs?limit=200` —— 返回 `{ file, exists, size, mtime, lines, runtime }`
- `POST /api/dsh-session-cleaner/run` —— 立即执行一轮清理（已有一轮在跑时返回 409）

（DSH 的 Connection 层会在请求到达插件之前完成鉴权，浏览器侧用同源相对路径 `api/dsh-session-cleaner/logs` 调用。）

每轮扫描开始写 `[sweep] config types=task:-D(archive=7d,delete=30d),automation:AD(archive=7d,delete=30d),im:AD(archive=7d,delete=30d)`，
结束写 `[sweep] done archived=… purged=… skipped=… deleted(task=…,automation=…,im=…)`。
单条动作形如 `[archive] <id> type=automation age=4.2d`、`[delete] <id> type=task bytes=…`、
`[skip] type disabled task <id>`。
`archived=` 只统计本轮**新**归档的数量（已归档的不再重复计数）。
若某类型只勾了删除未勾归档，每轮开头会多一行 `[sweep] note: type <type> enables delete without archive; …` 提示。
`[skip] run points to a session that no longer exists: <id>` 表示只剩定时任务 run 记录、会话已不在磁盘上（不会再被重复归档）。

## 卸载

```bash
dsh plugin --profile web remove dsh-session-cleaner
```

卸载插件不会恢复已删除的会话数据。首次上线建议把「扫描间隔」临时调小，观察一轮日志里的 `[skip] delete only applies to archived sessions` 与 `[archive]` 行，确认范围后再改回 1440。

## 更新记录

### v0.3.7
- 修复：设置页每个会话类型块出现大段空白——类型行改为横向 flex 布局，`rowText` 的 `flex: 1 1 160px` 不再被当成高度基准；窄屏下动作条自动换行。

### v0.3.6
- 按类型单独设置天数：`types.<type>.archiveAfterDays` / `types.<type>.deleteAfterDays`（原来全局的 `archiveAfterDays` / `deleteAfterDays` 已移除）。
- 设置界面：每个类型行内增加归档天数与删除天数的输入框；摘要行同步显示各类型的天数。
- 配置校验改为逐类型：某类型「归档+删除」且删除天数 < 归档天数时，只跳过该类型（日志 `[sweep] invalid config for type …`）。

### v0.3.5
- 修复：种子/衍生任务会话（`isSeeded: true` 带 `parentSession`）被误判为子智能体而永久跳过；现在子智能体只认 `origin: "subagent"`（或 `delegationDepth > 0`）。
- 修复：已删除会话的定时任务 run 记录每轮被重新归档再 settle（幽灵循环）；现在无会话目录且无存储头的候选会被跳过。
- 修复：日志 `[sweep] done archived=` 把已归档的会话也计入（虚高），现在只计本轮新归档数。
- 改进：对「只勾删除未勾归档」的类型增加每轮日志 note 与界面行内提醒。
