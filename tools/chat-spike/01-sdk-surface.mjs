// Phase 0, script 1 (no key needed): which calls does the installed @google/genai expose?
// Uses a dummy key and makes NO network request; it only inspects the client object.
import { readFileSync } from 'node:fs'
import { GoogleGenAI, ThinkingLevel } from '@google/genai'


const { version } = JSON.parse(readFileSync(new URL('./node_modules/@google/genai/package.json', import.meta.url), 'utf8'))
const ai = new GoogleGenAI({ apiKey: 'dummy-key-no-request' })

const methods = (obj) => {
  const names = new Set()
  for (let p = obj; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    for (const n of Object.getOwnPropertyNames(p)) if (n !== 'constructor' && typeof obj[n] === 'function') names.add(n)
  }
  return [...names].sort()
}

console.log(`@google/genai ${version}`)
console.log('client properties:', Object.keys(ai).sort().join(', '))
console.log('ai.models:', methods(ai.models).join(', '))
if (ai.interactions) console.log('ai.interactions:', methods(ai.interactions).join(', '))
console.log('ThinkingLevel enum:', Object.values(ThinkingLevel ?? {}).join(', '))
