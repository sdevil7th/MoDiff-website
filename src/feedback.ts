export const feedbackFields = [
  ['steps', 'Steps to reproduce', 'Which actions led to the issue?'],
  ['expected', 'Expected result', 'What did you expect to see?'],
  ['actual', 'Actual result', 'What happened instead?'],
] as const

type Notes = Record<(typeof feedbackFields)[number][0], string>

/** Keep the review, clipboard and plain text file identical. Never attach app or device state. */
export function feedbackDraft(version: string, topic: string, notes: Notes) {
  const sections = []
  for (const [key, title] of feedbackFields) {
    const text = notes[key].trim()
    if (text) sections.push(title + '\n' + text)
  }
  return sections.length ? ['MoDiff Web ' + version, 'Topic\n' + topic, ...sections].join('\n\n') : ''
}
