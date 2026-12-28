/**
 * DSH Host plugin: per-type session cleanup (archive / delete).
 *
 * Session types are decided by id prefix plus the stored session header:
 *   - automation : `dsh-automation-session-*`  (scheduled-task runs)
 *   - im         : `dsh-im-session-*`, `im:*`, `xiaoyi-listen-*`
 *   - task       : `session-*`                  (ordinary interactive chats)
 *   - subagent   : header.origin === 'subagent' (or delegationDepth > 0)
 *   - other      : everything else
 * Subagent and "other" slots are never touched. Each of the three real types
 * carries its own archive/delete policy, so e.g. task sessions can be deleted
 * without ever being archived while IM sessions are archived first.
 *
 * The plugin owns its own timer; it does NOT depend on a DSH scheduled task
 * (those run in a read-only sandbox and cannot use host APIs).
 */
import z from '@deepseek-ai/schemastery'
import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import {
  isInside,
  projCachePath,
  removeSessionArtifacts,
  sessionDirOf,
} from './purge-core.js'

export const name = 'dsh-session-cleaner'

/** 单个会话类型的策略：归档/删除开关 + 各自的天数。叶子字段必须 .volatile() 才会进设置表单。 */
function typePolicy(archive, remove, archiveDays, deleteDays) {
  return z.object({
    archive: z.boolean().default(archive).volatile(),
    delete: z.boolean().default(remove).volatile(),
    archiveAfterDays: z.number().step(1).min(1).max(3650).default(archiveDays).volatile(),
    deleteAfterDays: z.number().step(1).min(1).max(3650).default(deleteDays).volatile(),
  })
}

export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  checkIntervalMinutes: z.number().step(1).min(1).max(1440).default(1440).volatile(),
  // 每种会话类型各自设置：归档/删除开关 + 归档天数 + 删除天数。
  // 默认：定时任务与 IM 都「归档 + 删除」，普通任务只「删除」，不归档。
  types: z.object({
    task: typePolicy(false, true, 7, 30),
    automation: typePolicy(true, true, 7, 30),
    im: typePolicy(true, true, 7, 30),
  }),
})

const AUTOMATION_PREFIX = 'dsh-automation-session-'
const IM_PREFIXES = ['dsh-im-session-', 'im:', 'xiaoyi-listen-']
const TASK_PREFIX = 'session-'
const DAY_MS = 24 * 60 * 60 * 1000
const TERMINAL_STATUS = new Set(['succeeded', 'failed', 'cancelled', 'skipped'])
const TYPE_DEFAULTS = {
  task: { archive: false, delete: true, archiveAfterDays: 7, deleteAfterDays: 30 },
  automation: { archive: true, delete: true, archiveAfterDays: 7, deleteAfterDays: 30 },
  im: { archive: true, delete: true, archiveAfterDays: 7, deleteAfterDays: 30 },
}

const LOG_CANDIDATES = [
  process.env.DSH_PROFILE_DIR && join(process.env.DSH_PROFILE_DIR, 'dsh-session-cleaner.log'),
  process.env.DSH_HOME && join(process.env.DSH_HOME, 'dsh-session-cleaner.log'),
  join(tmpdir(), 'dsh-session-cleaner.log'),
].filter(Boolean)

let writtenLogFile = null

function logLine(line) {
  const text = new Date().toISOString() + ' ' + line + '\n'
  for (const target of LOG_CANDIDATES) {
    try {
      appendFileSync(target, text)
      writtenLogFile = target
      return
    } catch {
      // Logging must never break cleanup.
    }
  }
}

// ---------------------------------------------------------------------------
// Log route (surfaced in the settings UI so the user can see the sweeper work)
// ---------------------------------------------------------------------------

const LOG_TAIL_MAX = 500
const LOG_TAIL_BYTES = 256 * 1024
const LOG_ROUTE = '/api/dsh-session-cleaner/logs'
const RUN_ROUTE = '/api/dsh-session-cleaner/run'
const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})

/** In-process sweeper state, reported alongside the log tail. */
const runtime = {
  armed: false,
  startedAt: null,
  nextSweepAt: null,
  lastSweepAt: null,
  sweeping: false,
  lastError: null,
}

function activeLogFile() {
  if (writtenLogFile) return writtenLogFile
  for (const target of LOG_CANDIDATES) {
    try {
      if (existsSync(target)) return target
    } catch {
      // Keep probing the remaining candidates.
    }
  }
  return LOG_CANDIDATES[0] ?? null
}

/** Last `limit` lines of the active log (tail-read, capped at 256 KiB). */
function readLogTail(limit) {
  const count = Number.isFinite(limit) && limit > 0 ? Math.min(LOG_TAIL_MAX, Math.trunc(limit)) : 200
  const file = activeLogFile()
  if (!file) return { file: null, exists: false, size: 0, mtime: null, lines: [] }
  let stat
  try {
    stat = statSync(file)
  } catch {
    return { file, exists: false, size: 0, mtime: null, lines: [] }
  }
  const size = stat.size
  const start = Math.max(0, size - LOG_TAIL_BYTES)
  const length = size - start
  if (length <= 0) return { file, exists: true, size, mtime: stat.mtimeMs, lines: [] }
  let text = ''
  let fd
  try {
    fd = openSync(file, 'r')
    const buffer = Buffer.alloc(length)
    const read = readSync(fd, buffer, 0, length, start)
    text = buffer.subarray(0, read).toString('utf8')
  } catch {
    return { file, exists: true, size, mtime: stat.mtimeMs, lines: [] }
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        // Nothing left to do with a failed close.
      }
    }
  }
  if (start > 0) {
    const newline = text.indexOf('\n')
    text = newline === -1 ? '' : text.slice(newline + 1)
  }
  const lines = text.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return { file, exists: true, size, mtime: stat.mtimeMs, lines: lines.slice(-count) }
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
}

function logSnapshot(limit) {
  const tail = readLogTail(limit)
  return {
    ok: true,
    now: Date.now(),
    file: tail.file,
    exists: tail.exists,
    size: tail.size,
    mtime: tail.mtime,
    lines: tail.lines,
    runtime: {
      armed: runtime.armed,
      startedAt: runtime.startedAt,
      nextSweepAt: runtime.nextSweepAt,
      lastSweepAt: runtime.lastSweepAt,
      sweeping: runtime.sweeping,
      lastError: runtime.lastError,
    },
  }
}

async function runTrackedSweep(ctx, config) {
  if (runtime.sweeping) return false
  runtime.sweeping = true
  try {
    await cleanupOnce(ctx, config)
    runtime.lastError = null
    return true
  } catch (error) {
    runtime.lastError = String(error?.stack ?? error)
    logLine('[sweep] unexpected error: ' + runtime.lastError)
    return false
  } finally {
    runtime.sweeping = false
    runtime.lastSweepAt = Date.now()
  }
}

/**
 * Expose the cleanup log and a manual "scan now" trigger on DSH's
 * authenticated `/api` channel. `connection` is optional: a host without the
 * channel (or old DSH) simply never registers the routes.
 */
function registerLogRoutes(ctx, config) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.inject !== 'function') return
  ctx.inject(['connection'], (scope) => {
    const fetch = scope.get?.('connection')?.fetch
    if (typeof fetch?.register !== 'function') return
    const register = fetch.register.bind(fetch)
    scope.effect(
      () =>
        register({
          path: LOG_ROUTE,
          methods: ['GET'],
          requestBody: 'buffered',
          fetch: async (request) => {
            let limit = 200
            try {
              const url = new URL(request.url, 'http://localhost')
              const raw = Number(url.searchParams.get('limit') ?? '')
              if (Number.isFinite(raw) && raw > 0) limit = raw
            } catch {
              // Fall back to the default line count.
            }
            return jsonResponse(200, logSnapshot(limit))
          },
        }),
      'dsh-session-cleaner: log route',
    )
    scope.effect(
      () =>
        register({
          path: RUN_ROUTE,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async () => {
            if (runtime.sweeping) return jsonResponse(409, { ok: false, error: 'sweep already running' })
            const ran = await runTrackedSweep(ctx, config)
            return jsonResponse(200, { ...logSnapshot(200), ran })
          },
        }),
      'dsh-session-cleaner: run route',
    )
  })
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

/** 嵌套字段 types.<type>.<key> 的原始值；缺失返回 undefined。 */
function typeField(config, type, key) {
  const field = config?.types?.[type]?.[key]
  if (field === undefined || field === null) return undefined
  const value = typeof field.get === 'function' ? field.get() : field
  return value === undefined || value === null ? undefined : value
}

function typeBool(config, type, key) {
  const value = typeField(config, type, key)
  return value === undefined ? TYPE_DEFAULTS[type][key] : value === true
}

function typeDays(config, type, key) {
  const value = Number(typeField(config, type, key))
  if (!Number.isFinite(value)) return TYPE_DEFAULTS[type][key]
  return Math.max(1, Math.min(3650, Math.trunc(value)))
}

/** 该类型的完整策略（开关 + 各自的归档/删除天数）；两者都关则整类跳过。 */
function policyOf(config, type) {
  return {
    archive: typeBool(config, type, 'archive'),
    delete: typeBool(config, type, 'delete'),
    archiveDays: typeDays(config, type, 'archiveAfterDays'),
    deleteDays: typeDays(config, type, 'deleteAfterDays'),
  }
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

/**
 * 子智能体判定：只看存储头里的 origin / delegationDepth。
 * 注意：种子/衍生会话（isSeeded: true）同样带 parentSession，但它们是普通任务会话，
 * 不能因为 parentSession 就把它们当子智能体跳过。
 */
function isSubagentHeader(header) {
  if (header === null || header === undefined) return false
  if (header.origin === 'subagent') return true
  if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) return true
  return header.isSeeded !== true && typeof header.parentSession === 'string'
}

/** 会话类型判定：前缀 + 存储头的 origin。 */
function classify(id, header) {
  if (typeof id !== 'string' || id.length === 0) return 'other'
  if (isSubagentHeader(header)) return 'subagent'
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

/**
 * 收藏（pin）的会话一律跳过：既不自动归档，也永不删除。
 * 收藏列表存在 Workspace 注册表（storages/workspace.json 的 global.pinnedSessionIds），
 * 与 archivedSessionIds 同级，手动归档的会话同样保留在列表里。
 */
function isPinned(registry, id) {
  const pinned = registry?.pinnedSessionIds
  return Array.isArray(pinned) && pinned.includes(id)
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
  const policies = {
    task: policyOf(config, 'task'),
    automation: policyOf(config, 'automation'),
    im: policyOf(config, 'im'),
  }
  logLine(
    '[sweep] config types=' +
      Object.entries(policies)
        .map(
          ([type, p]) =>
            `${type}:${p.archive ? 'A' : '-'}${p.delete ? 'D' : '-'}` +
            `(archive=${p.archiveDays}d,delete=${p.deleteDays}d)`,
        )
        .join(','),
  )
  const active = []
  for (const [type, policy] of Object.entries(policies)) {
    if (!policy.archive && !policy.delete) continue
    if (policy.archive && policy.delete && policy.deleteDays < policy.archiveDays) {
      logLine(
        `[sweep] invalid config for type ${type}: deleteAfterDays(${policy.deleteDays}) < archiveAfterDays(${policy.archiveDays}); skipping this type`,
      )
      continue
    }
    active.push([type, policy])
  }
  if (active.length === 0) {
    logLine('[sweep] no session type enables archive or delete; skipping')
    return
  }
  for (const [type, policy] of active) {
    if (policy.delete && !policy.archive) {
      logLine(
        '[sweep] note: type ' + type + ' enables delete without archive; ' +
          'delete only applies to archived sessions, so unarchived ' + type + ' sessions are never cleaned',
      )
    }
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
    pinned: 0,
    task: 0,
    automation: 0,
    im: 0,
  }

  logLine(`[sweep] candidates=${ids.size} runs=${runs.size} dirs=${dirs.size} stored=${headers.size}`)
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
    if (!dir && header === null) {
      // 只剩 run 记录（会话目录与存储头都已不存在，之前被删过）。
      // 不能再当候选，否则每轮都会重新归档再 settle 一遍。
      logLine('[skip] run points to a session that no longer exists: ' + id)
      counts.skipped += 1
      continue
    }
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
    // 收藏（favorited / pinned）的会话永远不动：即使已归档、即使超过删除天数。
    if (isPinned(registry, id)) {
      logLine('[skip] pinned session is never archived or deleted: ' + id)
      counts.skipped += 1
      counts.pinned += 1
      continue
    }
    const alreadyArchived = Array.isArray(registry?.archivedSessionIds)
      && registry.archivedSessionIds.includes(id)
    let effectivelyArchived = alreadyArchived

    if (policy.archive && age >= policy.archiveDays) {
      try {
        const changed = await archiveSession(registry, id)
        effectivelyArchived = changed || alreadyArchived
        if (changed) {
          logLine('[archive] ' + id + ' type=' + type + ' age=' + age.toFixed(1) + 'd')
          counts.archived += 1
        }
      } catch (error) {
        logLine('[archive] failed ' + id + ': ' + String(error))
      }
    }

    if (!policy.delete) continue
    if (age < policy.deleteDays) continue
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
    } else {
      logLine('[delete] log already absent, settling registry only: ' + id)
    }
    try {
      await settleRegistry(registry, id)
    } catch (error) {
      logLine('[settle] failed ' + id + ': ' + String(error))
    }
    broadcastRemoved(ctx, id)
    counts.purged += 1
    counts[type] += 1
  }
  logLine(
    `[sweep] done archived=${counts.archived} purged=${counts.purged} skipped=${counts.skipped} ` +
      `pinned=${counts.pinned} deleted(task=${counts.task},automation=${counts.automation},im=${counts.im})`,
  )
}

export function apply(ctx, config) {
  runtime.armed = true
  runtime.startedAt = Date.now()
  runtime.lastError = null
  registerLogRoutes(ctx, config)
  ctx.effect(async () => {
    let stopped = false
    let timer = null
    const schedule = (delayMs) => {
      if (stopped) return
      if (timer) clearTimeout(timer)
      runtime.nextSweepAt = Date.now() + delayMs
      timer = setTimeout(async () => {
        if (stopped) return
        runtime.nextSweepAt = null
        const minutes = intCfg(config, 'checkIntervalMinutes', 1440, 1, 1440)
        await runTrackedSweep(ctx, config)
        schedule(minutes * 60 * 1000)
      }, delayMs)
      timer.unref?.()
    }
    logLine('[start] dsh-session-cleaner armed')
    schedule(60 * 1000)
    return () => {
      stopped = true
      runtime.armed = false
      runtime.nextSweepAt = null
      if (timer) clearTimeout(timer)
      logLine('[stop] dsh-session-cleaner stopped')
    }
  }, 'dsh-session-cleaner: sweeper')
}
