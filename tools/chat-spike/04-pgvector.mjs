// Phase 0, script 4: is pgvector available on the Supabase database, and may the app role create it?
// READ-ONLY: runs inside a READ ONLY transaction and only queries catalog views plus one article count.
// Uses DATABASE_URL from tools/chat-spike/.env or apps/web/.env. Prints the host, never the credentials.
import pg from 'pg'

import { requireEnv, saveOut } from './common.mjs'

const { DATABASE_URL } = requireEnv('DATABASE_URL')
const url = new URL(DATABASE_URL)
url.searchParams.delete('sslmode')
const isLocal = ['localhost', '127.0.0.1', '::1', 'db'].includes(url.hostname)
const client = new pg.Client({ connectionString: url.toString(), ssl: isLocal ? false : { rejectUnauthorized: false } })

const q = async (sql) => (await client.query(sql)).rows
await client.connect().catch((err) => {
  console.error(`Could not connect to ${url.hostname}:${url.port || 5432} (${err.code ?? err.message}).`)
  console.error('Put the Supabase session-pooler DATABASE_URL in tools/chat-spike/.env, or run the SQL in README step 3.')
  process.exit(1)
})
const report = { host: url.hostname }
try {
  await client.query('BEGIN READ ONLY')
  report.server = (await q('SHOW server_version'))[0].server_version
  report.vectorAvailable = await q(`SELECT name, default_version, installed_version FROM pg_available_extensions WHERE name = 'vector'`)
  report.vectorInstalled = await q(
    `SELECT e.extversion, n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector'`,
  )
  report.extensionsSchema = (await q(`SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'extensions'`))[0].n === 1
  report.role = (
    await q(`SELECT current_user AS name, r.rolsuper AS superuser, r.rolcreatedb AS createdb,
                    has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_in_db,
                    has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public
             FROM pg_roles r WHERE r.rolname = current_user`)
  )[0]
  report.searchPath = (await q('SHOW search_path'))[0].search_path
  report.maxConnections = (await q('SHOW max_connections'))[0].max_connections
  report.connectionsNow = (await q(`SELECT usename, count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() GROUP BY usename ORDER BY n DESC`))
  report.publishedArticles = (await q(`SELECT count(*)::int AS n FROM articles WHERE _status = 'published'`))[0].n
} finally {
  await client.query('ROLLBACK').catch(() => {})
  await client.end()
}
console.log(JSON.stringify(report, null, 2))
saveOut('pgvector-report.json', report)
