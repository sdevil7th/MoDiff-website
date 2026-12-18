import assert from 'node:assert/strict'
import test from 'node:test'
import { feedbackDraft } from '../src/feedback.ts'

test('feedback requires a written observation, even if the topic changes', () => {
  assert.equal(feedbackDraft('beta', 'Models', { steps: ' ', expected: '\n', actual: '' }), '')
})

test('feedback includes only the version, topic and nonblank fields in display order', () => {
  const notes = {
    steps: '  1. Open Library\n2. Select a picture  ',
    expected: '',
    actual: 'No image appeared. <link> 🎨',
    prompt: 'This prompt must stay private',
    context: { userAgent: 'No browser details' },
  }
  assert.equal(
    feedbackDraft('0.4.0-beta.1', 'Library', notes),
    'MoDiff Web 0.4.0-beta.1\n\nTopic\nLibrary\n\nSteps to reproduce\n1. Open Library\n2. Select a picture\n\nActual result\nNo image appeared. <link> 🎨',
  )
  assert.equal(
    feedbackDraft('beta', 'Studio', { steps: '', expected: 'An undo button', actual: '' }),
    'MoDiff Web beta\n\nTopic\nStudio\n\nExpected result\nAn undo button',
  )
})
