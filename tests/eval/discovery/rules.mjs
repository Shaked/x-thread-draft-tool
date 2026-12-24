// The discovery score of the list that an account with the flag writing_rules sees: the normal tools plus the four writing rules tools (#1053).
// Its phrases are the normal corpus plus rules-intents.json. It has files of its own, so the normal list keeps its floors and statistics.
//
//   node tests/eval/discovery/rules.mjs            prints what the four tools cost the normal phrases, and their own score
//   node tests/eval/discovery/rules.mjs --record   rewrites rules-stats.json and rules-baseline.json; refuses to lower a floor without --allow-lower
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { computeAllStats, evaluate, formatTable, loadServer, loweredFloors, runCorpus, toBaseline, MODES } from './score.mjs'

const file = (name) => new URL(name, import.meta.url)
const readJson = (name) => JSON.parse(readFileSync(file(name), 'utf8'))

/** The real server's list with the flag on, and the corpus with the phrases about rules. */
export async function rulesCorpus() {
  const server = await loadServer()
  const { listRulesTools } = await import('../../../server/mcp/rules-tools.js')
  const { intents, negatives } = readJson('./intents.json')
  const own = readJson('./rules-intents.json').intents
  return { instructions: server.instructions, admin: server.admin, tools: [...server.tools, ...listRulesTools()], intents: [...intents, ...own], own, negatives }
}

export const loadRulesStats = () => readJson('./rules-stats.json')
export const loadRulesBaseline = () => readJson('./rules-baseline.json')

/** Per language and mode: the hits of the normal phrases without and with the four tools, those a rules tool takes, and the hits of the rules phrases. */
export function compareRules(normal, withRules, own) {
  const ownIds = new Set(own.map((intent) => intent.id))
  const hits = (rows) => ({ top1: rows.filter((row) => row.top1).length, top3: rows.filter((row) => row.top3).length, total: rows.length })
  return MODES.flatMap((mode) => ['en', 'he'].map((lang) => {
    const rows = withRules.modes[mode].phrases.filter((row) => row.lang === lang)
    const others = rows.filter((row) => !ownIds.has(row.intent))
    return {
      mode, lang, before: hits(normal.modes[mode].phrases.filter((row) => row.lang === lang)), after: hits(others),
      taken: others.filter((row) => ownIds.has(row.first)).map((row) => `${row.text} (${row.first})`), rules: hits(rows.filter((row) => ownIds.has(row.intent)))
    }
  }))
}

export function formatComparison(rows) {
  const cell = ({ top1, top3, total }) => `${top1}/${top3}/${total}`.padEnd(12)
  return ['mode              lang  normal phrases: without, with; rules phrases (top-1/top-3/all); taken by a rules tool',
    ...rows.map((row) => `${row.mode.padEnd(17)} ${row.lang}    ${cell(row.before)} ${cell(row.after)} ${cell(row.rules)} ${row.taken.length}`)].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const corpus = await rulesCorpus()
  const recording = process.argv.includes('--record')
  const stats = recording ? computeAllStats(corpus) : loadRulesStats()
  const report = evaluate({ ...corpus, stats })
  console.log(formatTable(report))
  const rows = compareRules((await runCorpus()).report, report, corpus.own)
  console.log(formatComparison(rows))
  for (const { mode, lang, taken } of rows) for (const text of taken) console.log(`taken ${mode} ${lang}: ${text}`)
  if (recording) {
    let lowered = []
    try {
      lowered = loweredFloors(loadRulesBaseline(), toBaseline(report))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (lowered.length > 0 && !process.argv.includes('--allow-lower')) {
      console.error(['refused: this run lowers floors. Fix the regression, or pass --allow-lower on purpose:', ...lowered].join('\n  '))
      process.exit(1)
    }
    writeFileSync(file('./rules-stats.json'), `${JSON.stringify(stats, null, 2)}\n`)
    writeFileSync(file('./rules-baseline.json'), `${JSON.stringify(toBaseline(report), null, 2)}\n`)
    console.log('rules-stats.json and rules-baseline.json rewritten')
  }
}
