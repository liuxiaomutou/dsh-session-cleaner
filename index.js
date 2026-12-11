/**
 * DSH Host plugin: per-type session cleanup (archive / delete).
 *
 * Session types are decided by id prefix plus the stored session header:
 *   - automation : `dsh-automation-session-*`  (scheduled-task runs)
 *   - im         : `dsh-im-session-*`, `im:*`, `xiaoyi-listen-*`
 *   - task       : `session-*`                  (ordinary interactive chats)
 *   - subagent   : header.origin === 'subagent' or header.parentSession set
 *   - other      : everything else
 * Subagent and "other" slots are never touched. Each of the three real types
 * carries its own archive/delete policy, so e.g. task sessions can be deleted
 * without ever being archived while IM sessions are archived first.
 *
 * The plugin owns its own timer; it does NOT depend on a DSH scheduled task
 * (those run in a read-only sandbox and cannot use host APIs).
 */
import z from '@deepseek-ai/schemastery'
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import {
  isInside,
  projCachePath,
  removeSessionArtifacts,
  sessionDirOf,
} from './purge-core.js'

export const name = 'dsh-session-cleaner'

/** 归档/删除 两个动作的开关对。叶子字段必须 .volatile() 才会进设置表单。 */
function actionPair(archive, remove) {
  return z.object({
    archive: z.boolean().default(archive).volatile(),
    delete: z.boolean().default(remove).volatile(),
  })
}

export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  archiveAfterDays: z.number().step(1).min(1).max(3650).default(3).volatile(),
  deleteAfterDays: z.number().step(1).min(1).max(3650).default(15).volatile(),
  checkIntervalMinutes: z.number().step(1).min(1).max(1440).default(60).volatile(),
  dryRun: z.boolean().default(false).volatile(),
  // 默认：定时任务与 IM 都「归档 + 删除」；普通任务只「删除」，不归档。
  types: z.object({
    task: actionPair(false, true),
    automation: actionPair(true, true),
    im: actionPair(true, true),
  }),
})

const AUTOMATION_PREFIX = 'dsh-automation-session-'
const IM_PREFIXES = ['dsh-im-session-', 'im:', 'xiaoyi-listen-']
const TASK_PREFIX = 'session-'
const DAY_MS = 24 * 60 * 60 * 1000
const TERMINAL_STATUS = new Set(['succeeded', 'failed', 'cancelled', 'skipped'])
const TYPE_DEFAULTS = {
  task: { archive: false, delete: true },
  automation: { archive: true, delete: true },
  im: { archive: true, delete: true },
}

const LOG_CANDIDATES = [
  process.env.DSH_PROFILE_DIR && join(process.env.DSH_PROFILE_DIR, 'dsh-session-cleaner.log'),
  process.env.DSH_HOME && join(process.env.DSH_HOME, 'dsh-session-cleaner.log'),
  join(tmpdir(), 'dsh-session-cleaner.log'),
].filter(Boolean)

function logLine(line) {
  const text = new Date().toISOString() + ' ' + line + '\n'
  for (const target of LOG_CANDIDATES) {
    try {
      appendFileSync(target, text)
      return
    } catch {
      // Logging must never break cleanup.
    }
  }
}

/** Config fields are schemastery getters; accept plain values too. */
function cfg(config, key, fallback) {
  const field = config?.[key]
  if (field === undefined || field === null) return fallback
  const value = typeof field.get === 'function' ? field.get() : field
  return value === undefined || value === null ? fallback : value
}

function intCfg(config, key, fallback, min, max) {
  const n = Number(cfg(config, key, fallback))
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(n)))
}

/** 嵌套字段：types.<type>.<action>，缺失时回落默认。 */
function pairCfg(config, type, action) {
  const field = config?.types?.[type]?.[action]
  if (field === undefined || field === null) return TYPE_DEFAULTS[type][action]
  const value = typeof field.get === 'function' ? field.get() : field
  return value === undefined || value === null ? TYPE_DEFAULTS[type][action] : value === true
}

/** 该类型的动作策略；两者都关则整类跳过。 */
function policyOf(config, type) {
  const policy = {
    archive: pairCfg(config, type, 'archive'),
    delete: pairCfg(config, type, 'delete'),
  }
  return policy
}

function homeFromLogPath(logPath) {
  if (typeof logPath !== 'string' || logPath.length === 0) return null
  const candidate = dirname(dirname(dirname(dirname(logPath))))
  return existsSync(join(candidate, 'storages')) ? candidate : null
}

/** Resolve the DSH home without hardcoding this machine's layout. */
async function resolveHome(ctx) {
  const candidates = []
  if (process.env.DSH_HOME) candidates.push(process.env.DSH_HOME)
  if (process.env.DSH_PROFILE_DIR) candidates.push(dirname(dirname(process.env.DSH_PROFILE_DIR)))
  candidates.push(join(homedir(), '.dsh'))
  for (const candidate of candidates) {
    if (candidate && existsSync(join(candidate, 'storages'))) return candidate
  }
  try {
    const persistence = ctx.get('sessionPersistence')
    const list = typeof persistence?.list === 'function' ? await persistence.list() : []
    for (const item of Array.isArray(list) ? list : []) {
      const id = item?.header?.id ?? item?.id
      if (typeof id !== 'string' || id.length === 0) continue
      const snapshot = typeof persistence.stat === 'function' ? await persistence.stat(id) : null
      const home = homeFromLogPath(snapshot?.location?.path ?? null)
      if (home) return home
    }
  } catch (error) {
    logLine('[home] resolve via persistence failed: ' + String(error))
  }
  return null
}

/** Automation runs are stored in the dsh_automation domain, read-only here. */
function readRunIndex(home) {
  const index = new Map()
  const file = join(home, 'storages', 'dsh_automation.json')
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const runs = data?.tables?.runs ?? {}
    for (const run of Object.values(runs)) {
      const id = run?.sessionId
      if (typeof id !== 'string' || !id.startsWith(AUTOMATION_PREFIX)) continue
      index.set(id, {
        status: typeof run.status === 'string' ? run.status : null,
        startedAt: run.startedAt ?? null,
        finishedAt: run.finishedAt ?? null,
      })
    }
  } catch (error) {
    if (!existsSync(file)) logLine('[runs] no automation storage yet: ' + file)
    else logLine('[runs] read failed: ' + String(error))
  }
  return index
}

/** 目录里最新的文件/子目录 mtime，代表这次会话最后一次活动。 */
function lastActivityMs(path) {
  let newest = null
  const bump = (ms) => {
    if (Number.isFinite(ms) && (newest === null || ms > newest)) newest = ms
  }
  try {
    bump(statSync(path).mtimeMs)
  } catch {
    return null
  }
  let entries
  try {
    entries = readdirSync(path, { withFileTypes: true })
  } catch {
    return newest
  }
  for (const entry of entries) {
    const child = join(path, entry.name)
    try {
      bump(statSync(child).mtimeMs)
    } catch {
      // 扫描期间消失的条目直接忽略。
    }
  }
  return newest
}

/** Session directories on disk with their id and last-activity time. */
function readSessionDirs(home) {
  const dirs = new Map()
  const root = join(home, 'sessions')
  let workspaces
  try {
    workspaces = readdirSync(root, { withFileTypes: true })
  } catch {
    return dirs
  }
  for (const ws of workspaces) {
    if (!ws.isDirectory()) continue
    const wsPath = join(root, ws.name)
    let slots
    try {
      slots = readdirSync(wsPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const slot of slots) {
      if (!slot.isDirectory()) continue
      const path = join(wsPath, slot.name)
      dirs.set(slot.name, { path, mtimeMs: lastActivityMs(path) })
    }
  }
  return dirs
}

/** Persistence view: id -> header, for every stored slot. */
async function readStoredHeaders(ctx) {
  const headers = new Map()
  try {
    const persistence = ctx.get('sessionPersistence')
    const list = typeof persistence?.list === 'function' ? await persistence.list() : []
    for (const item of Array.isArray(list) ? list : []) {
      const id = item?.header?.id ?? item?.id
      if (typeof id !== 'string') continue
      headers.set(id, item?.header ?? null)
    }
  } catch (error) {
    logLine('[list] persistence list failed: ' + String(error))
  }
  return headers
}

/** 会话类型判定：前缀 + 存储头的 origin/parentSession。 */
function classify(id, header) {
  if (typeof id !== 'string' || id.length === 0) return 'other'
  if (header?.origin === 'subagent' || typeof header?.parentSession === 'string') return 'subagent'
  if (id.startsWith(AUTOMATION_PREFIX)) return 'automation'
  for (const prefix of IM_PREFIXES) {
    if (id.startsWith(prefix)) return 'im'
  }
  if (id.startsWith(TASK_PREFIX)) return 'task'
  return 'other'
}

function ageDays(run, dir, header, now) {
  let stamp = run?.finishedAt ?? run?.startedAt ?? null
  if (stamp === null && dir?.mtimeMs != null) stamp = dir.mtimeMs
  if (stamp === null && header?.createdAt != null) stamp = header.createdAt
  if (stamp === null) return null
  const time = typeof stamp === 'number' ? stamp : Date.parse(String(stamp))
  if (!Number.isFinite(time)) return null
  return Math.max(0, (now - time) / DAY_MS)
}

function isResident(ctx, id) {
  try {
    const sessions = ctx.get('sessions')
    return typeof sessions?.get === 'function' && sessions.get(id) !== undefined
  } catch {
    return false
  }
}

/** Finish a delete: detach from every workspace and clear the archive mark. */
async function settleRegistry(registry, id) {
  let entities = []
  try {
    entities = registry.list()
  } catch {
    entities = []
  }
  for (const entity of entities) {
    try {
      await entity.detachSession(id)
    } catch (error) {
      logLine('[settle] detach failed ' + id + ': ' + String(error))
    }
  }
  try {
    await registry.unarchiveSession(id)
  } catch (error) {
    logLine('[settle] unarchive failed ' + id + ': ' + String(error))
  }
}

function broadcastRemoved(ctx, id) {
  try {
    ctx.emit('api-session/removed', id)
  } catch {
    // No client listener in this process; harmless.
  }
}

async function storedFacts(ctx, id, home, dir) {
  let logPath = null
  try {
    const persistence = ctx.get('sessionPersistence')
    if (typeof persistence?.stat === 'function') {
      const snapshot = await persistence.stat(id)
      logPath = snapshot?.location?.path ?? null
    }
  } catch {
    logPath = null
  }
  let sessionDir = sessionDirOf(logPath)
  if (!sessionDir || !existsSync(sessionDir)) {
    sessionDir = dir?.path && existsSync(dir.path) ? dir.path : null
  }
  let projCacheFile = projCachePath(home, id)
  if (!existsSync(projCacheFile)) projCacheFile = null
  return { sessionDir, projCacheFile, home }
}

async function archiveSession(registry, id) {
  if (typeof registry?.enqueueOperation !== 'function' || typeof registry?.requireState !== 'function') {
    logLine('[archive] registry unavailable for ' + id)
    return false
  }
  return registry.enqueueOperation(async () => {
    const state = registry.requireState()
    if (Array.isArray(state.archivedSessionIds) && state.archivedSessionIds.includes(id)) return false
    const next = [...(state.archivedSessionIds ?? []), id]
    await registry.setState({ ...state, archivedSessionIds: next })
    return true
  })
}

export async function cleanupOnce(ctx, config) {
  if (cfg(config, 'enabled', true) !== true) {
    logLine('[sweep] disabled by config')
    return
  }
  const archiveDays = intCfg(config, 'archiveAfterDays', 3, 1, 3650)
  const deleteDays = intCfg(config, 'deleteAfterDays', 15, 1, 3650)
  const dryRun = cfg(config, 'dryRun', false) === true
  const policies = {
    task: policyOf(config, 'task'),
    automation: policyOf(config, 'automation'),
    im: policyOf(config, 'im'),
  }
  const active = Object.entries(policies).filter(([, p]) => p.archive || p.delete)
  logLine(
    '[sweep] config types=' +
      Object.entries(policies)
        .map(([type, p]) => `${type}:${p.archive ? 'A' : '-'}${p.delete ? 'D' : '-'}`)
        .join(',') +
      ` archiveDays=${archiveDays} deleteDays=${deleteDays}`,
  )
  if (active.length === 0) {
    logLine('[sweep] no session type enables archive or delete; skipping')
    return
  }
  if (deleteDays < archiveDays && active.some(([, p]) => p.archive && p.delete)) {
    logLine(`[sweep] invalid config: deleteAfterDays(${deleteDays}) < archiveAfterDays(${archiveDays}); skipping`)
    return
  }
  const home = await resolveHome(ctx)
  if (!home) {
    logLine('[sweep] cannot resolve DSH home; skipping')
    return
  }
  const registry = ctx.get('workspaceRegistry')
  const runs = readRunIndex(home)
  const dirs = readSessionDirs(home)
  const headers = await readStoredHeaders(ctx)
  const ids = new Set([...runs.keys(), ...dirs.keys(), ...headers.keys()])
  const now = Date.now()
  const counts = {
    archived: 0,
    purged: 0,
    skipped: 0,
    task: 0,
    automation: 0,
    im: 0,
  }

  logLine(`[sweep] candidates=${ids.size} runs=${runs.size} dirs=${dirs.size} stored=${headers.size} dryRun=${dryRun}`)
  for (const id of ids) {
    const header = headers.get(id) ?? null
    const type = classify(id, header)
    if (type === 'subagent') {
      logLine('[skip] subagent slot ' + id)
      counts.skipped += 1
      continue
    }
    if (type === 'other') {
      logLine('[skip] unknown session type ' + id)
      counts.skipped += 1
      continue
    }
    const policy = policies[type]
    if (policy === undefined || (!policy.archive && !policy.delete)) {
      logLine('[skip] type disabled ' + type + ' ' + id)
      counts.skipped += 1
      continue
    }
    const run = runs.get(id)
    const dir = dirs.get(id)
    if (type === 'automation' && run && run.finishedAt === null && run.status && !TERMINAL_STATUS.has(run.status)) {
      logLine('[skip] active automation run ' + id + ' status=' + run.status)
      counts.skipped += 1
      continue
    }
    if (isResident(ctx, id)) {
      logLine('[skip] session still resident ' + id)
      counts.skipped += 1
      continue
    }
    const age = ageDays(run, dir, header, now)
    if (age === null) {
      logLine('[skip] no reliable timestamp for ' + id)
      counts.skipped += 1
      continue
    }
    const alreadyArchived = Array.isArray(registry?.archivedSessionIds)
      && registry.archivedSessionIds.includes(id)
    let effectivelyArchived = alreadyArchived

    if (policy.archive && age >= archiveDays) {
      if (dryRun) {
        effectivelyArchived = true
        logLine('[dry] would archive ' + id + ' type=' + type + ' age=' + age.toFixed(1) + 'd')
      } else {
        try {
          const changed = await archiveSession(registry, id)
          effectivelyArchived = changed || alreadyArchived
          if (changed) logLine('[archive] ' + id + ' type=' + type + ' age=' + age.toFixed(1) + 'd')
        } catch (error) {
          logLine('[archive] failed ' + id + ': ' + String(error))
        }
      }
      if (effectivelyArchived) counts.archived += 1
    }

    if (!policy.delete) continue
    if (age < deleteDays) continue
    // 删除只作用于「已在归档区」的会话：没有归档的会话一律不动，
    // 无论该类型是否勾了自动归档（手动归档的会话同样适用）。
    if (!effectivelyArchived) {
      logLine('[skip] delete only applies to archived sessions: ' + id)
      counts.skipped += 1
      continue
    }

    const facts = await storedFacts(ctx, id, home, dir)
    if (facts.sessionDir) {
      const sessionsRoot = join(home, 'sessions')
      const projCacheRoot = join(home, 'storages', 'session_projcache', 'sessions')
      if (!isInside(sessionsRoot, facts.sessionDir)) {
        logLine('[skip] session dir outside root ' + id)
        counts.skipped += 1
        continue
      }
      if (dryRun) {
        logLine('[dry] would delete ' + id + ' type=' + type + ' dir=' + facts.sessionDir)
      } else {
        try {
          const result = removeSessionArtifacts({
            sessionId: id,
            sessionsRoot,
            sessionDir: facts.sessionDir,
            projCacheRoot,
            projCacheFile: facts.projCacheFile,
          })
          logLine('[delete] ' + id + ' type=' + type + ' bytes=' + result.bytes + ' removed=' + result.removed.join(','))
        } catch (error) {
          logLine('[delete] failed ' + id + ': ' + String(error))
          counts.skipped += 1
          continue
        }
      }
    } else {
      logLine('[delete] log already absent, settling registry only: ' + id)
    }
    if (!dryRun) {
      try {
        await settleRegistry(registry, id)
      } catch (error) {
        logLine('[settle] failed ' + id + ': ' + String(error))
      }
      broadcastRemoved(ctx, id)
    } else {
      logLine('[dry] would settle registry for ' + id)
    }
    counts.purged += 1
    counts[type] += 1
  }
  logLine(
    `[sweep] done archived=${counts.archived} purged=${counts.purged} skipped=${counts.skipped} ` +
      `deleted(task=${counts.task},automation=${counts.automation},im=${counts.im})`,
  )
}

export function apply(ctx, config) {
  ctx.effect(async () => {
    let stopped = false
    let timer = null
    const schedule = (delayMs) => {
      if (stopped) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(async () => {
        if (stopped) return
        const minutes = intCfg(config, 'checkIntervalMinutes', 60, 1, 1440)
        try {
          await cleanupOnce(ctx, config)
        } catch (error) {
          logLine('[sweep] unexpected error: ' + (error?.stack ?? String(error)))
        }
        schedule(minutes * 60 * 1000)
      }, delayMs)
      timer.unref?.()
    }
    logLine('[start] dsh-session-cleaner armed')
    schedule(60 * 1000)
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      logLine('[stop] dsh-session-cleaner stopped')
    }
  }, 'dsh-session-cleaner: sweeper')
}
