import { spawn } from 'node:child_process'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'taskit-tests-'))
const databasePath = path.join(temporaryDirectory, 'taskit.sqlite')
process.env.TASKIT_DATABASE_PATH = databasePath
let testFailure
let testExitCode = 1

try {
  const { db, initDb, getDefaultCompanyId } = await import('../server/db.js')
  initDb()
  db.prepare(
    'INSERT INTO users (company_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
  ).run(getDefaultCompanyId(), 'Test Owner', 'test-owner@taskit.invalid', 'scrypt$test', 'superuser')
  db.close()

  const testRunner = spawn(process.execPath, [
    '--test',
    'tests/system.test.js',
    'tests/security.test.js',
    'tests/entitlements.test.js',
    'tests/entitlements-api.test.js',
    'tests/pricing.test.js',
    'tests/plan-migration.test.js',
    'tests/public-registration.test.js',
    'tests/auth-workflows.test.js',
  ], {
    cwd: projectRoot,
    env: { ...process.env, TASKIT_DATABASE_PATH: databasePath },
    stdio: 'inherit',
  })
  testExitCode = await new Promise((resolve, reject) => {
    testRunner.once('error', reject)
    testRunner.once('exit', (code) => resolve(code ?? 1))
  })
} catch (error) {
  testFailure = error
}

for (const suffix of ['', '-wal', '-shm', '-journal']) {
  try {
    await unlink(databasePath + suffix)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}
await rmdir(temporaryDirectory)
if (testFailure) throw testFailure
process.exitCode = testExitCode
