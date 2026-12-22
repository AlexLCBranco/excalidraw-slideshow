// backlogkit BL-74: a push that only changes list files starts no Vercel deployment; anything else starts exactly one.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { changedFiles, LIST_FILES, needsDeploy, startDeploy } from './deploy.mjs'

test('BL-74: only list files → no deployment', () => {
  assert.deepEqual(LIST_FILES, ['FEATURE_BACKLOG.md', 'BUILT.md', 'IDEAS.md', 'REPORTS.md'])
  for (const f of LIST_FILES) assert.equal(needsDeploy([f]), false)
  assert.equal(needsDeploy(LIST_FILES), false)
})

test('BL-74: any other file, a mix, an empty or an unreadable push → a deployment', () => {
  for (const f of ['index.html', 'package.json', 'README.md', 'docs/BUILT.md', 'built.md']) assert.equal(needsDeploy([f]), true)
  assert.equal(needsDeploy(['BUILT.md', 'index.html']), true)
  assert.equal(needsDeploy([]), true)
  assert.equal(needsDeploy(null), true)
})

test('BL-74: every commit of the push counts, and a code file renamed to a list file still deploys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-'))
  const git = (args = ['']) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const commit = (file = '', text = '') => {
    writeFileSync(join(dir, file), text)
    git(['add', '-A'])
    git(['commit', '-qm', file])
    return git(['rev-parse', 'HEAD'])
  }
  try {
    git(['init', '-q'])
    const start = commit('app.ts', 'one\ntwo\nthree\n')
    const code = commit('app.ts', 'one\ntwo\nthree\nfour\n')
    const list = commit('IDEAS.md', 'idea\n')
    assert.equal(needsDeploy(changedFiles(start, dir)), true) // code, then a list, in one push
    assert.equal(needsDeploy(changedFiles(code, dir)), false) // the list alone
    git(['mv', 'app.ts', 'BUILT.md'])
    git(['commit', '-qm', 'rename'])
    assert.equal(needsDeploy(changedFiles(list, dir)), true)
    assert.equal(needsDeploy(changedFiles('0'.repeat(40), dir)), true) // GitHub's "no earlier commit"
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)

test('BL-74: the hook is called once; a missing hook or a refusal fails', async () => {
  let calls = 0
  const answer = (ok = true, status = 201) => async () => {
    calls++
    return { ok, status }
  }
  await startDeploy('https://hook.test/x', answer())
  assert.equal(calls, 1)
  await assert.rejects(startDeploy('', answer()), /VERCEL_DEPLOY_HOOK is missing/)
  assert.equal(calls, 1)
  await assert.rejects(startDeploy('https://hook.test/x', answer(false, 404)), /HTTP 404/)
  assert.equal(calls, 2)
})

test("BL-74: Vercel's own deployments are off for main, and the workflow that replaces them is there", () => {
  assert.equal(JSON.parse(readFileSync('vercel.json', 'utf8')).git.deploymentEnabled.main, false)
  assert.match(readFileSync('.github/workflows/deploy.yml', 'utf8'), /run: node scripts\/deploy\.mjs/)
})
