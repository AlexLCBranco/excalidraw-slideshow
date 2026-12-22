// backlogkit BL-74: decides whether a push to main needs a new Vercel deployment, and starts it (.github/workflows/deploy.yml).
// Vercel counts every deployment against the free plan's 100 a day, so its automatic ones are off for main (vercel.json),
// and this starts one through a Deploy Hook (secret VERCEL_DEPLOY_HOOK) unless the push only changed list files, which the
// site never shows. The hook builds the newest commit on main. Anything unclear deploys; any failure exits 1 (red check).
// Usage: node scripts/deploy.mjs [--check]   (BEFORE = the commit before the push; --check only says needed=true/false)
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const LIST_FILES = ['FEATURE_BACKLOG.md', 'BUILT.md', 'IDEAS.md', 'REPORTS.md']

/** The files changed between `base` and HEAD in `cwd`; null when git can't tell. A renamed file counts under both names. */
export function changedFiles(base, cwd = process.cwd()) {
  try {
    return execFileSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').map((l) => l.trim()).filter(Boolean)
  } catch {
    return null
  }
}

/** Only a readable, non-empty, lists-only push needs no deployment. */
export const needsDeploy = (files) => !files || files.length === 0 || !files.every((f) => LIST_FILES.includes(f))

/** Calls the hook once (no retry: a second call could make a second deployment). Throws unless Vercel accepts it. */
export async function startDeploy(hook, fetchFn = fetch) {
  if (!hook) throw new Error('The secret VERCEL_DEPLOY_HOOK is missing, so nothing was deployed.')
  const r = await fetchFn(hook, { method: 'POST', signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`Vercel refused the deployment (HTTP ${r.status}), so nothing was deployed.`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const files = changedFiles(process.env.BEFORE || 'no-earlier-commit')
  const needed = needsDeploy(files)
  console.log(files ? `Changed: ${files.join(', ') || 'nothing'}` : 'Changed files unknown.')
  if (!needed) console.log('Only list files changed: no deployment.')
  if (process.argv.includes('--check')) {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `needed=${needed}\n`)
  } else if (needed) {
    try {
      await startDeploy(process.env.VERCEL_DEPLOY_HOOK)
      console.log('Deployment started on Vercel.')
    } catch (e) {
      console.error(`::error::${e.message}`)
      process.exitCode = 1
    }
  }
}
