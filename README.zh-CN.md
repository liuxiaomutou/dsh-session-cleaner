# 定时任务会话自动清理（dsh-automation-session-cleaner） v0.2.0

只处理定时任务生成的会话，即 ID 以 `dsh-automation-session-` 开头的会话；不会碰普通 `session-*`、`dsh-im-session-*` 或其它会话。

## 功能

- 按运行结束时间计算年龄（`finishedAt` / `startedAt`；无运行记录时回退到会话日志目录的 mtime）。
- 到达「归档天数」：通过 DSH 的 `workspaceRegistry` 把会话标记为归档（会话仍在，侧边栏归档区可见）。
- 到达「删除天数」：仅删除**已归档**的目标会话的日志目录与投影缓存，并从工作区分组/归档集合清理；附件为共享内容寻址文件，不删除。
- 内置安全护栏：跳过当前仍驻留（正在运行/打开）的会话、跳过正在运行的定时任务 session、跳过会话目录不在 persistence root 下的异常路径。

## 设置面板

v0.2.0 起插件带浏览器半（`exports["./client"]` + `dsh.client = { platform: "web" }`），
在 **设置 → 定时任务会话清理**（或直接在设置里搜 `dsh-automation-session-cleaner`）
即可看到「启用自动清理 / 归档天数 / 删除天数 / 扫描间隔（分钟）/ 演练模式」以及「恢复默认值」，
改动即时生效（`Config` 五个字段都标了 `.volatile()`，不写盘重启也不丢）。

摘要行会显示当前策略，例如「归档 3 天 · 删除 15 天 · 每 60 分钟扫描 · 已启用」。
若 `删除天数 < 归档天数`，面板直接给出警告且清理会被跳过。

> 只有宿主半（v0.1.x）时设置面板里不会出现本节内容——必须装到 v0.2.0 并重启 DSH，
> 因为客户端包由宿主在启动时按 `dsh.client` 声明发现并下发。

## 配置（设置面板，可实时生效）

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 是否启用自动清理 |
| `archiveAfterDays` | `3` | 运行结束后多少天归档（1–3650） |
| `deleteAfterDays` | `15` | 运行结束后多少天删除（1–3650，须 ≥ `archiveAfterDays`） |
| `checkIntervalMinutes` | `60` | 扫描间隔（分钟，1–1440） |
| `dryRun` | `false` | 只写日志、不实际归档/删除 |

## 安装

在能写 DSH profile 的宿主机上执行（当前沙箱 `/data/dsh` 为只读，不能直接安装）。
真实 profile 的 `package.json` 依赖写的是 `github:liuxiaomutou/dsh-automation-session-cleaner`，
所以升级到 v0.2.0 最省事的做法是：

```bash
# 若 profile 里是 github: 依赖，直接更新并重启
pnpm --dir /path/to/dsh-home/profiles/web update dsh-automation-session-cleaner
dsh restart   # 或重启桌面端

# 从本地目录安装
dsh plugin --profile web add link:/path/to/dsh-automation-session-cleaner
# 或打包后安装 tgz
dsh plugin --profile web add /path/to/dsh-automation-session-cleaner-0.1.0.tgz
```

安装后重启 DSH；在设置面板搜索 `dsh-automation-session-cleaner` 调整天数与开关。

## 日志

日志写到候选路径中第一个可写者：`$DSH_PROFILE_DIR/dsh-automation-session-cleaner.log` → `$DSH_HOME/dsh-automation-session-cleaner.log` → `/tmp/dsh-automation-session-cleaner.log`。

## 卸载

```bash
dsh plugin --profile web remove dsh-automation-session-cleaner
```

卸载插件不会恢复已删除的会话数据；请先在设置里把 `dryRun` 设为 `true` 观察日志，确认目标符合预期再关闭。
