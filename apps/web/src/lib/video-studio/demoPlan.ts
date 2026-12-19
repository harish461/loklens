/**
 * Sample plan for trying the effects while the AI is not connected. Every text says it is a sample, the plan is
 * marked `source: 'demo'`, and planProblems() stops it from being sent for review.
 */
import { keyframeTimes, sanitizePlan } from './plan'
import type { CaptionSegment, SourceInfo, StoryPlan } from './types'

export function demoPlan(info: SourceInfo, reporterName = ''): StoryPlan {
  const D = info.durationSec
  const captions: CaptionSegment[] = []
  for (let t = 1, i = 1; t + 3 <= D - 1 && captions.length < 200; t += 4.5, i++) {
    captions.push({ start: t, end: t + 3.6, text: `नमूना कैप्शन ${i} — एआई जुड़ने पर यहाँ रिपोर्टर के असली शब्द दिखेंगे` })
  }
  const at = (f: number) => Math.round(D * f * 10) / 10
  const frameTimes = keyframeTimes(D)
  return sanitizePlan(
    {
      headline: 'नमूना शीर्षक: यहाँ एआई खबर का शीर्षक लिखेगा',
      shortHeadline: 'नमूना शीर्षक: एआई यहाँ लिखेगा',
      title: 'नमूना वीडियो — एआई अभी जुड़ा नहीं है',
      shortTitle: 'नमूना शॉर्ट — एआई अभी जुड़ा नहीं है',
      description: 'यह नमूना विवरण है। एआई जुड़ने के बाद यहाँ खबर का असली विवरण लिखा जाएगा।',
      hashtags: ['#नमूना'],
      tags: ['नमूना'],
      mood: 'neutral',
      isBreaking: false,
      location: 'स्थान',
      lowerThirds: reporterName ? [] : [{ start: Math.min(D - 1, 8), name: 'संवाददाता का नाम', role: 'संवाददाता, स्थान' }],
      highlights: [
        { start: at(0.3), text: 'नमूना तथ्य: यहाँ मुख्य बात आएगी' },
        { start: at(0.55), text: 'नमूना तथ्य: दूसरी मुख्य बात' },
        { start: at(0.8), text: 'नमूना तथ्य: तीसरी मुख्य बात' },
      ],
      emphasis: [at(0.4), at(0.7)],
      shortRanges: [{ start: 0, end: Math.min(D, 40) }],
      thumbnailFrame: 1,
      thumbnailText: 'नमूना थंबनेल पाठ',
      article: {
        title: 'नमूना लेख शीर्षक',
        summary: 'यह नमूना सारांश है; एआई जुड़ने पर खबर का सारांश लिखा जाएगा।',
        paragraphs: [
          'यह नमूना अनुच्छेद है। एआई जुड़ने के बाद यहाँ वीडियो में कही गई बातों से खबर लिखी जाएगी।',
          'यह दूसरा नमूना अनुच्छेद है। असली लेख संपादक की जाँच के बाद ही प्रकाशित होगा।',
        ],
        factsToVerify: [],
      },
    },
    { durationSec: D, captions, categories: [], reporterName, frameTimes, model: null, source: 'demo' },
  )
}
