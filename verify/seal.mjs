// Seals the Furtive ceremony. Run from furtive/ceremony at or after the announced close.
//
//   node verify/seal.mjs 6693446          the real thing
//   node verify/seal.mjs <past round> --dry   a rehearsal: nothing is closed or published
//
// 1. closes the coordinator (nobody new can join; whoever is mid-turn may finish)
// 2. waits until every upload has been checked by the public verifier
// 3. waits for the announced drand round
// 4. downloads the last accepted key from the public release
// 5. mixes in the drand randomness (verify/finalize.mjs) and checks that the final key
//    holds every accepted contribution, in order, plus the beacon
// 6. publishes the final key, verification key, verifier contract and FINAL.md
//    to github.com/furtiveapp/furtive-ceremony, then marks the ceremony finished
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import * as snarkjs from 'snarkjs'

const URL_ = process.env.CEREMONY_URL || 'https://furtive-ceremony.furtivehq.workers.dev'
const REPO = 'furtiveapp/furtive-ceremony'
const PUBLIC_DIR = process.env.CEREMONY_REPO_DIR || '../../furtive-ceremony'
const GENESIS = 1595431050, PERIOD = 30 // drand mainnet
const [round] = process.argv.slice(2)
const DRY = process.argv.includes('--dry')
if (!/^\d+$/.test(round || '')) throw new Error('usage: node verify/seal.mjs <drand round> [--dry]')

const KEY = readFileSync('worker/.verifier-key', 'utf8').trim()
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...opts })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const state = async () => (await fetch(`${URL_}/state`)).json()
const admin = async (body) => {
  const r = await fetch(`${URL_}/admin/status`, { method: 'POST', headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`status ${JSON.stringify(body)}: ${r.status} ${await r.text()}`)
}

// 1 and 2: close, then let the last turn finish and be checked
if (!DRY) {
  await admin({ status: 'closed' })
  console.log('closed: nobody new can join')
  sh('gh', ['workflow', 'run', 'verify.yml', '-R', REPO]) // a checker run for any last upload
  for (let i = 0; ; i++) {
    const s = await state()
    if (!s.busy && !s.queue) break
    if (i % 6 === 0) console.log(`waiting for the last turn to finish: ${JSON.stringify(s.busy)}`)
    if (i > 240) throw new Error('the last turn did not finish within 40 minutes; check the coordinator')
    await sleep(10_000)
  }
}
const s = await state()
const accepted = s.contributions
if (!accepted.length) throw new Error('no accepted contributions')
console.log(`${accepted.length} accepted contributions: ${accepted.map((c) => `#${c.n} ${c.name}`).join(', ')}`)

// 3: the announced drand round
const due = (GENESIS + (Number(round) - 1) * PERIOD) * 1000
while (Date.now() < due + 5_000) {
  console.log(`drand round ${round} is due at ${new Date(due).toISOString()}, waiting`)
  await sleep(Math.min(60_000, due + 5_000 - Date.now()))
}

// 4: the last accepted key, exactly as published
const last = `contribution_${String(accepted.length).padStart(4, '0')}.zkey`
mkdirSync('seal', { recursive: true })
if (!existsSync(`seal/${last}`)) sh('gh', ['release', 'download', 'contributions', '-R', REPO, '-p', last, '-D', 'seal', '--clobber'])

// 5: mix in drand and check the result
sh('node', ['verify/finalize.mjs', `seal/${last}`, round], { stdio: 'inherit' })
const lines = []
const ok = await snarkjs.zKey.verifyFromR1cs('circuit/transact.r1cs', 'ptau/ppot_0080_16.ptau', 'final/transact_final.zkey', {
  info: (m) => lines.push(String(m)), warn: (m) => lines.push(String(m)), error: (m) => lines.push(String(m)), debug: () => {},
})
// snarkjs prints the newest first: place each hash by its number
const found = []
for (const l of lines) {
  const m = l.match(/^contribution #(\d+) ?(.*):\n([\s\S]+)$/)
  if (m) found[Number(m[1]) - 1] = m[3].replace(/\s+/g, '')
}
if (!ok) throw new Error('final key failed verification')
if (found.length !== accepted.length + 1) throw new Error(`expected ${accepted.length} contributions and the beacon, found ${found.length}`)
accepted.forEach((c, i) => {
  if (found[i] !== c.hash) throw new Error(`contribution #${c.n} in the final key does not match the transcript`)
})
const beacon = await (await fetch(`https://api.drand.sh/public/${round}`)).json()
const sha = createHash('sha256').update(readFileSync('final/transact_final.zkey')).digest('hex')
console.log(`final key verified: ${accepted.length} contributions + drand round ${round}; sha256 ${sha}`)

const final = { round: Number(round), randomness: beacon.randomness, contributions: accepted.length, sha256: sha, url: `https://github.com/${REPO}/releases/tag/final` }
writeFileSync('final/final.json', JSON.stringify(final, null, 1))
if (DRY) {
  console.log('rehearsal done: nothing was closed or published. Output in final/')
  process.exit(0)
}

// 6: publish
const pub = PUBLIC_DIR
sh('git', ['pull', '-q', '--rebase'], { cwd: pub })
mkdirSync(`${pub}/final`, { recursive: true })
for (const f of ['transact_vkey.json', 'TransactVerifier.sol', 'final.json']) copyFileSync(`final/${f}`, `${pub}/final/${f}`)
copyFileSync('verify/seal.mjs', `${pub}/verify/seal.mjs`)
writeFileSync(`${pub}/FINAL.md`, [
  '# The sealed key',
  '',
  `The Furtive ceremony closed with **${accepted.length} contributions**, listed in [TRANSCRIPT.md](TRANSCRIPT.md).`,
  `The last accepted key was finished with drand round [${round}](https://api.drand.sh/public/${round}), announced before the ceremony opened, so nobody could choose the final randomness:`,
  '',
  `\`${beacon.randomness}\``,
  '',
  `Final key: [\`transact_final.zkey\`](https://github.com/${REPO}/releases/tag/final), SHA-256:`,
  `\`${sha}\``,
  '',
  'Verification key: [`final/transact_vkey.json`](final/transact_vkey.json). Verifier contract: [`final/TransactVerifier.sol`](final/TransactVerifier.sol).',
  '',
  '## Check it yourself',
  '',
  '```',
  'npx snarkjs zkey verify circuit/transact.r1cs ppot_0080_16.ptau transact_final.zkey',
  '```',
  '',
  `It lists all ${accepted.length} contributions with the same hashes as the transcript, then the beacon from drand round ${round}.`,
  '',
].join('\n'))
sh('git', ['add', 'final', 'FINAL.md', 'verify/seal.mjs'], { cwd: pub })
sh('git', ['-c', 'user.name=Furtive', '-c', 'user.email=noreply@furtive.app', 'commit', '-q', '-m', `Sealed: ${accepted.length} contributions + drand round ${round}`], { cwd: pub })
sh('git', ['push', '-q'], { cwd: pub })
sh('gh', ['release', 'create', 'final', 'final/transact_final.zkey', '-R', REPO, '--title', 'The sealed key', '--notes', `${accepted.length} contributions + drand round ${round}. SHA-256 ${sha}. See FINAL.md.`])
await admin({ status: 'finished', final })
console.log(`sealed and published: https://github.com/${REPO}/blob/main/FINAL.md`)
console.log('next: node tools/new-vault.mjs  (from furtive/)')
process.exit(0)
