// The audience of a feature flag (#956) as SQL, for the server paths that read a flag inside one statement (share view log, locking,
// the encryption job and its stats). The rule, one place: audience none gives nobody the flag's value, admin gives it to the admin accounts
// (server/admin/identity.js), all gives it to every account. Everyone else gets the flag's default. A missing row reads as audience admin
// with the default value. `effectiveFlags` in server/admin/flags.js is the same rule in JavaScript; tests/api/flag-audience.test.js checks both.
import { protectedGithubIds } from './identity.js'
import { roleOf } from './role.js'

const adminTest = (u) => {
  const ids = protectedGithubIds().filter((id) => /^\d+$/.test(id) && roleOf(id) === 'admin')
  return ids.length ? `${u}.github_id in (${ids.join(', ')})` : 'false'
}
const word = (text) => {
  if (!/^[a-z_]+$/.test(text)) throw new Error('flag-sql: a name or value is words in lower case only')
  return text
}

/** `left join` of the one row of a flag, as `ff`. */
export const flagJoin = (name, ff = 'ff') => `left join feature_flags ${ff} on ${ff}.name = '${word(name)}'`

/** SQL for the value flag `ff` gives account `u` (alias of users): the flag's value when its audience covers the account, else `def`. */
export function flagValueSql(def, { ff = 'ff', u = 'u' } = {}) {
  const audience = `coalesce(${ff}.audience, 'admin')`
  return `case when ${audience} = 'all' or (${audience} = 'admin' and ${adminTest(u)}) then coalesce(${ff}.value, '${word(def)}') else '${def}' end`
}

/**
 * SQL for the encryption mode of account `u` (shadow, no or yes). Audience none: shadow for everyone. An admin account gets the flag's value.
 * Another account keeps the value the admin set for that account (`users.ui_flags`, POST /admin/users/:id/encryption) and otherwise gets the
 * flag's value only when the audience is all.
 */
export function encryptionModeSql({ ff = 'ff', u = 'u' } = {}) {
  const audience = `coalesce(${ff}.audience, 'admin')`
  const value = `coalesce(${ff}.value, 'shadow')`
  const own = `${u}.ui_flags->>'encryption'`
  return `case when ${audience} = 'none' then 'shadow' when ${adminTest(u)} then ${value}
    when ${own} in ('shadow', 'no', 'yes') then ${own} when ${audience} = 'all' then ${value} else 'shadow' end`
}
