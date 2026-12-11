/**
 * Destructive filesystem helpers for dsh-automation-session-cleaner.
 * Adapted from dsh-del-chat (MIT, SLZ2025): only a single stored session slot
 * under the persistence root may be removed; shared attachments are never touched.
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

function pathKey(value) {
  const normalized = resolve(String(value)).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function isInside(parent, target) {
  const p = pathKey(parent)
  const t = pathKey(target)
  if (t === p) return true
  return t.startsWith(p.endsWith(sep) ? p : p + sep)
}

export function assertSessionDir(sessionsRoot, sessionDir, sessionId) {
  if (typeof sessionDir !== 'string' || sessionDir.length === 0) {
    throw new Error('session directory unknown')
  }
  if (basename(pathKey(sessionDir)) !== String(sessionId).toLowerCase()) {
    throw new Error('session directory does not match the session id')
  }
  if (!isInside(sessionsRoot, sessionDir)) {
    throw new Error('session directory outside the persistence root')
  }
}

export function measureDirectory(directory) {
  let total = 0
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const child = join(directory, entry.name)
    try {
      if (entry.isDirectory()) total += measureDirectory(child)
      else if (entry.isFile()) total += statSync(child).size
    } catch {
      // A file that vanished between listing and stat contributes nothing.
    }
  }
  return total
}

export function removeSessionArtifacts(options) {
  const { sessionsRoot, sessionDir, projCacheRoot, projCacheFile } = options
  assertSessionDir(sessionsRoot, sessionDir, options.sessionId)
  const bytes = measureDirectory(sessionDir)
  const removed = []
  const skipped = []

  rmSync(sessionDir, { recursive: true, force: true })
  removed.push('session-log')

  if (typeof projCacheFile === 'string' && projCacheFile.length > 0) {
    if (!isInside(projCacheRoot, projCacheFile)) {
      skipped.push('projection-cache-outside-root')
    } else if (existsSync(projCacheFile)) {
      rmSync(projCacheFile, { force: true })
      removed.push('projection-cache')
    }
  }

  return { bytes, removed, skipped }
}

export function projCachePath(home, sessionId) {
  return join(home, 'storages', 'session_projcache', 'sessions', `${sessionId}.json`)
}

export function sessionDirOf(logPath) {
  return typeof logPath === 'string' && logPath.length > 0 ? dirname(logPath) : null
}
