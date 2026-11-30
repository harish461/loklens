/**
 * Reply language for the AI chat (api-contract §10 `ChatLanguage`), decided on the server from the reader's own words.
 *
 * Phase 0 showed that "answer in the user's language" alone fails: with Hindi sources, English and Hinglish questions
 * got Hindi answers. So the server detects the language and the prompt names it explicitly.
 *
 * Order matters: quoted headlines are removed first, and Latin-script words decide before the Devanagari ratio, so a
 * Hindi headline pasted into an English or Hinglish question does not flip the answer to Hindi.
 */

export type ChatLanguage = 'hi' | 'en' | 'hinglish'

/**
 * Common Hindi function words written in Latin letters. Words that are also everyday English ("the", "to", "me",
 * "is", "par") are left out on purpose: they would turn English questions into Hinglish.
 */
const HINGLISH_WORDS = new Set(
  (
    'hai hain ho tha thi kya kyu kyun kyon kaise kaisa kab kahan kaha kaun kisne kisko kitna kitne ki ka ke ko se mein ' +
    'aur ya nahi nahin bhi toh wala wali wale hua hui huye hue raha rahi rahe gaya gayi gaye batao bataiye bataye bata ' +
    'chahiye sakta sakti karo kare karna kiya kiye diya liye lekar baare bare ne ji jeeta jeeti hoga hogi honge ' +
    'khabar samachar jaankari abhi aaj sab kuch koi yeh ye woh wo unka iska uska apna'
  ).split(' '),
)

const QUOTED = /["“”'‘’«»][^"“”'‘’«»]{6,}["“”'‘’«»]/g

export function detectLanguage(message: string): ChatLanguage {
  const own = message.normalize('NFC').replace(QUOTED, ' ')
  const words = own.toLowerCase().match(/[a-z]+/g) ?? []
  const hits = words.filter((w) => HINGLISH_WORDS.has(w)).length
  if (hits >= 2) return 'hinglish'
  if (words.length >= 4) return 'en'
  const letters = own.match(/\p{L}/gu) ?? []
  if (letters.length === 0) return 'hi'
  const devanagari = letters.filter((c) => /\p{Script=Devanagari}/u.test(c)).length
  if (devanagari / letters.length > 0.5) return 'hi'
  return words.length > 0 && hits / words.length >= 0.25 ? 'hinglish' : 'en'
}
