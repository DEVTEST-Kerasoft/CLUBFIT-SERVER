/**
 * Reading time for an article, calculated automatically whenever it is saved (never typed in by staff).
 *
 *   • text   — 200 words a minute (a comfortable pace for fitness/diet content with numbers and lists)
 *   • images — 12 seconds each (time to look at it)
 *   • videos — 60 seconds each (a typical short clip; uploaded clips use their real length when known)
 *
 * Always at least 1 minute. Mirrored in admin-dashboard/src/lib/readTime.js for the live preview in the editor.
 */
const WORDS_PER_MINUTE = 200
const SECONDS_PER_IMAGE = 12
const SECONDS_PER_VIDEO = 60

export function countWords(text) {
  const t = String(text ?? '').replace(/[#*_>`~-]+/g, ' ').trim()
  return t ? t.split(/\s+/).length : 0
}

export function calculateReadMinutes({ summary = '', blocks = [], coverUrl = '' } = {}) {
  let seconds = (countWords(summary) / WORDS_PER_MINUTE) * 60
  if (coverUrl) seconds += SECONDS_PER_IMAGE
  for (const b of blocks) {
    if (b.type === 'text') seconds += (countWords(b.text) / WORDS_PER_MINUTE) * 60
    else if (b.type === 'image') seconds += SECONDS_PER_IMAGE
    else if (b.type === 'video') seconds += b.duration > 0 ? Math.min(b.duration, 600) : SECONDS_PER_VIDEO
  }
  return Math.max(1, Math.ceil(seconds / 60))
}

export function totalWords(blocks = [], summary = '') {
  return blocks.reduce((n, b) => n + (b.type === 'text' ? countWords(b.text) : 0), countWords(summary))
}
