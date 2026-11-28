import fs from 'node:fs'
import path from 'node:path'
import { db, databasePath, projectRoot } from '../server/db.js'

const backupsDir = path.resolve(projectRoot, 'data', 'backups')
fs.mkdirSync(backupsDir, { recursive: true })

const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
const destination = path.join(backupsDir, `taskit-backup-${timestamp}.sqlite`)

await db.backup(destination)
console.log(`Database backed up from ${databasePath} to ${destination}`)
