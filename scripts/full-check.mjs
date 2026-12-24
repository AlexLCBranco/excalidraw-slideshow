// backlogkit BL-76: only one full check runs on this PC at a time. Two at once slow each other down until parts hit
// their time limit and tests fail only because the PC is busy. Wrap each command of a repo's full check in this:
//
//   node scripts/full-check.mjs "npm test"
//   node scripts/full-check.mjs --limit 20 "npm run build && npm run e2e"
//
// It waits until no other repo's full check is running (one line a minute saying who has it and how many are ahead), runs the
// command (in the system's own shell: cmd.exe on Windows), and passes on its exit code. The limit (default 10 minutes)
// starts when the command starts, not while it waits; at the limit the command is stopped (exit code 124).
// Run it in the background when a caller has a time limit of its own: the wait can be long.
//
// The lock is one file for the whole PC, ~/.backlogkit/full-check.lock: the process id, when the PC was started, the
// repo and the time. A lock whose process is gone, or that is older than the PC's last start, is taken over.
// BL-77: whoever waits stands in line: a ticket in ~/.backlogkit/full-check-queue/ (process id, PC start, repo, since when,
// runner or not). A free lock goes to the first ticket only: first come, first served, but a session the build runner
// started (BACKLOGKIT_RUNNER=1) stands ahead of every one it did not start. A running check is never interrupted. A ticket
// whose process is gone, or that is older than the PC's last start, is dropped.
// The same file is in every repo: change it in backlogkit only, then copy it (backlogkit's scripts/check-copies.mjs
// fails when a copy differs). No dependencies.
import { execFileSync, spawn } from 'node:child_process'
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, uptime } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const LOCK = process.env.FULL_CHECK_LOCK || join(homedir(), '.backlogkit', 'full-check.lock')
/** The line of waiting checks, next to the lock. */
export const queueOf = (lock = LOCK) => join(dirname(lock), 'full-check-queue')
/** Set by the build runner for the sessions it starts: their tickets go first. */
export const RUNNER_ENV = 'BACKLOGKIT_RUNNER'
const POLL_MS = Number(process.env.FULL_CHECK_POLL_MS) || 2_000
const SAY_MS = Number(process.env.FULL_CHECK_SAY_MS) || 60_000
/** Set for the command: a wrapped command inside a wrapped command must not wait for itself. */
const INSIDE = 'FULL_CHECK_INSIDE'
/** Two boot times this close are the same start. */
const BOOT_SLACK_MS = 2 * 60_000

export const bootTime = () => Date.now() - uptime() * 1000
export const lockText = (repo, pid = process.pid, boot = bootTime()) => `pid ${pid}\nboot ${new Date(boot).toISOString()}\nrepo ${repo}\nsince ${new Date().toISOString()}\n`

/** A lock's or a ticket's text → { pid, boot, repo, since (ms, or null), runner }; null = unreadable. */
export function readLock(text) {
  const pid = Number(/^pid (\d+)$/m.exec(text)?.[1])
  const boot = Date.parse(/^boot (\S+)$/m.exec(text)?.[1] ?? '')
  const since = Date.parse(/^since (\S+)$/m.exec(text)?.[1] ?? '')
  return pid && !Number.isNaN(boot)
    ? { pid, boot, repo: /^repo (.+)$/m.exec(text)?.[1]?.trim() || 'another repo', since: Number.isNaN(since) ? null : since, runner: /^runner yes$/m.test(text) }
    : null
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/** Left by a check that is gone: unreadable, made before the PC's last start, or its process is not running. */
export function leftOver(text) {
  const l = readLock(text)
  return !l || l.boot < bootTime() - BOOT_SLACK_MS || !alive(l.pid)
}

const read = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
}

/** Who has the full check now (readLock's answer); null = nobody. Only looks. */
export function lockNow(file = LOCK) {
  const text = read(file)
  return text === null || leftOver(text) ? null : readLock(text)
}

/** In line: the runner's tickets first, then by when they started waiting. */
const inLine = (a, b) => Number(b.runner) - Number(a.runner) || a.since - b.since || a.pid - b.pid

/** The line, first one first: [{ file, pid, repo, since, runner }]. drop: also removes the tickets of checks that are gone. */
export function queueNow(dir = queueOf(), drop = false) {
  let names
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.ticket'))
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
  const line = []
  for (const name of names) {
    const file = join(dir, name)
    let text
    try {
      text = read(file)
    } catch {
      continue // Windows is just removing it
    }
    if (text === null) continue
    const t = readLock(text)
    if (t && t.since !== null && !leftOver(text)) line.push({ file, ...t })
    else if (drop)
      try {
        rmSync(file, { force: true })
      } catch {
        /* another one is just removing it */
      }
  }
  return line.sort(inLine)
}

/** Writes this process's ticket (all at once: under another name first). */
function stand(file, repo, since) {
  mkdirSync(dirname(file), { recursive: true })
  const text = lockText(repo).replace(/^since .*$/m, `since ${new Date(since).toISOString()}`)
  writeFileSync(`${file}.new`, `${text}runner ${process.env[RUNNER_ENV] === '1' ? 'yes' : 'no'}\n`)
  renameSync(`${file}.new`, file)
}

/** Makes the lock with its text already in it (a hard link is all or nothing). false = somebody holds it. */
function take(file, repo) {
  const own = `${file}.${process.pid}`
  writeFileSync(own, lockText(repo))
  try {
    linkSync(own, file)
    return true
  } catch (e) {
    if (e.code === 'EEXIST') return false
    throw e
  } finally {
    rmSync(own, { force: true })
  }
}

/** Removes a left-over lock. One process at a time, and it looks again first, so a new lock is never removed. */
function clear(file) {
  const guard = `${file}.clearing`
  try {
    writeFileSync(guard, String(process.pid), { flag: 'wx' })
  } catch (e) {
    if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e
    try {
      if (Date.now() - statSync(guard).mtimeMs > 30_000) rmSync(guard, { force: true }) // its process died in here
    } catch {
      /* gone already */
    }
    return
  }
  try {
    const text = read(file)
    if (text !== null && leftOver(text)) rmSync(file, { force: true })
  } finally {
    rmSync(guard, { force: true })
  }
}

const release = (file) => {
  try {
    if (readLock(read(file) ?? '')?.pid === process.pid) rmSync(file, { force: true })
  } catch {
    /* a lock that stays names a process that is gone: the next check takes it over */
  }
}

const say = (line) => console.log(`[full check] ${line}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const min = (ms) => Math.round(ms / 60_000)

/** The waiting line: "waiting for the full check: gauntlet has it, 1 more ahead of you (3 min so far)". */
export const waitingLine = (holder, ahead, ms) =>
  `waiting for the full check: ${holder ? `${holder} has it` : 'nobody has it right now'}, ${ahead ? `${ahead} more ahead of you` : 'you are next'} (${min(ms)} min so far)`

const ticketFile = (lock) => join(queueOf(lock), `${process.pid}.ticket`)

/** Stands in line and waits for the lock. → who it waited for and how long (ms). */
async function waitForLock(file, repo) {
  const ticket = ticketFile(file)
  const from = Date.now()
  const waitedFor = new Set()
  let said = 0
  stand(ticket, repo, from)
  for (;;) {
    const line = queueNow(queueOf(file), true)
    const ahead = line.findIndex((t) => t.pid === process.pid)
    if (ahead < 0) {
      stand(ticket, repo, from) // somebody removed it: back to the same place
      continue
    }
    if (ahead === 0 && take(file, repo)) break
    const text = read(file)
    if (text !== null && leftOver(text)) {
      clear(file)
      await sleep(50)
      continue
    }
    const holder = text === null ? null : readLock(text).repo
    if (ahead === 0 && !holder) continue // freed just now
    if ((holder && !waitedFor.has(holder)) || Date.now() - said >= SAY_MS) {
      said = Date.now()
      say(waitingLine(holder, ahead, Date.now() - from))
    }
    if (holder) waitedFor.add(holder)
    await sleep(POLL_MS)
  }
  rmSync(ticket, { force: true })
  return { who: [...waitedFor], ms: Date.now() - from }
}

/** The repo's name on GitHub, else its folder's name. */
function repoName() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return basename(url.replace(/\\/g, '/')).replace(/\.git$/, '')
  } catch {
    return basename(process.cwd())
  }
}

/** Stops the command and everything it started. */
function stopTree(child) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(-child.pid, 'SIGKILL')
  } catch {
    child.kill('SIGKILL') // it ended already
  }
}

async function main() {
  const args = process.argv.slice(2)
  let limit = 10
  if (args[0] === '--limit') {
    limit = Number(args[1])
    args.splice(0, 2)
  }
  if (args.length !== 1 || !args[0].trim() || !(limit > 0)) {
    console.error('Use: node scripts/full-check.mjs [--limit <minutes>] "<command>"   (the whole command in one pair of quotes)')
    return 2
  }
  const inside = !!process.env[INSIDE]
  let waited = { who: [], ms: 0 }
  let child = null
  if (!inside) {
    process.on('exit', () => {
      try {
        rmSync(ticketFile(LOCK), { force: true })
      } catch {
        /* a ticket that stays names a process that is gone: the next one drops it */
      }
      release(LOCK)
    })
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]])
      process.on(signal, () => {
        if (child) stopTree(child)
        process.exit(code)
      })
    waited = await waitForLock(LOCK, repoName())
  }
  const waitText = waited.who.length ? ` (waited ${min(waited.ms)} min for ${waited.who.join(', then ')}'s check)` : ''
  if (!inside) say(`Running now${waitText}: ${args[0]}`)
  const from = Date.now()
  const code = await new Promise((done) => {
    child = spawn(args[0], { shell: true, stdio: 'inherit', detached: process.platform !== 'win32', env: { ...process.env, [INSIDE]: '1' } })
    const timer = setTimeout(() => {
      say(`Stopped: it was still running after ${limit} min.`)
      stopTree(child)
      done(124)
    }, limit * 60_000)
    child.on('error', (e) => {
      clearTimeout(timer)
      say(`Could not start it: ${e.message}`)
      done(1)
    })
    child.on('close', (c) => {
      clearTimeout(timer)
      done(c ?? 1)
    })
  })
  if (!inside) say(`Ended with exit code ${code} after ${min(Date.now() - from)} min${waitText}.`)
  return code
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await main())
