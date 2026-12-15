import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCorrectionPrompt, parseCorrection, correctionSchema,
  buildPatternPrompt, parsePatterns, patternSchema,
  buildTopicPrompt, parseTopic, topicSchema,
  DEFAULT_PATTERNS, GERMAN_PATTERNS, slugify,
} from '../src/prompt.js';

const ja = { name: 'Japanese', level: 'A2', native: 'Spanish', explain: 'English', goal: 'travel conversations' };
const jaPatterns = [
  { key: 'particles', label: 'Particles', description: 'は/が/を/に/で' },
  { key: 'politeness', label: 'Politeness level', description: 'です/ます vs plain' },
  { key: 'other', label: 'Other', description: '' },
];
const keys = jaPatterns.map((p) => p.key);
const good = {
  corrected: '映画を見ました。',
  errors: [{ pattern: 'particles', wrong: '映画が見ました', right: '映画を見ました', explanation: 'Object takes を.' }],
  chunks: [],
};

test('correction prompt carries language, level, native, explain language, patterns and the no-invention rule', () => {
  const p = buildCorrectionPrompt(ja, jaPatterns, '映画が見ました。');
  for (const s of ['Japanese', 'A2', 'Spanish', 'English', 'travel conversations', 'particles', 'politeness', '映画が見ました。', 'empty list']) {
    assert.ok(p.includes(s), s);
  }
});

test('correction prompt mentions the target and the practice structure', () => {
  const p = buildCorrectionPrompt(ja, jaPatterns, 'x', { target: 'particles', practice: { topic: 'Weekend', structure: '～たり～たりする' } });
  assert.ok(p.includes('～たり～たりする'));
  assert.ok(p.includes('structureUsed'));
  assert.ok(p.includes('particles'));
});

test('parseCorrection maps unknown keys to other and accepts fences', () => {
  const raw = '```json\n' + JSON.stringify({ ...good, errors: [{ ...good.errors[0], pattern: 'tense' }] }) + '\n```';
  assert.equal(parseCorrection(raw, keys).errors[0].pattern, 'other');
  assert.equal(parseCorrection(JSON.stringify(good), keys).errors[0].pattern, 'particles');
});

test('parseCorrection keeps practice verdict fields', () => {
  const r = parseCorrection(JSON.stringify({ ...good, structureUsed: false, structureFeedback: 'Try ～たり' }), keys);
  assert.equal(r.structureUsed, false);
  assert.equal(r.structureFeedback, 'Try ～たり');
});

test('parseCorrection throws without corrected', () => {
  assert.throws(() => parseCorrection('{"errors":[]}', keys));
});

test('correctionSchema is strict and enumerates the keys', () => {
  const s = correctionSchema(keys);
  assert.deepEqual(s.properties.errors.items.properties.pattern.enum, keys);
  assert.equal(s.additionalProperties, false);
  assert.ok(correctionSchema(keys, { practice: true }).required.includes('structureUsed'));
  assert.ok(!s.required.includes('structureUsed'));
});

test('slugify', () => {
  assert.equal(slugify('Particle use!'), 'particle-use');
  assert.equal(slugify('  Verb   Position '), 'verb-position');
});

test('pattern prompt and parsePatterns', () => {
  const p = buildPatternPrompt(ja);
  assert.ok(p.includes('Japanese') && p.includes('A2'));
  const raw = JSON.stringify({ patterns: [
    { key: 'Particle use!', label: 'Particles', description: 'd', grammar: true },
    { key: 'particle-use', label: 'Dup', description: 'd', grammar: true },
    ...Array.from({ length: 15 }, (_, i) => ({ key: `p${i}`, label: `P${i}`, description: '', grammar: false })),
  ] });
  const list = parsePatterns(raw);
  assert.equal(list[0].key, 'particle-use');
  assert.equal(list.filter((x) => x.key === 'particle-use').length, 1);
  assert.equal(list.length, 12);
  assert.equal(list.at(-1).key, 'other');
  assert.equal(list.at(-1).grammar, false);
  assert.ok(patternSchema.properties.patterns);
});

test('default and German pattern lists end with other', () => {
  assert.equal(DEFAULT_PATTERNS.at(-1).key, 'other');
  assert.ok(GERMAN_PATTERNS.some((p) => p.key === 'verb-position' && p.grammar));
  assert.ok(GERMAN_PATTERNS.some((p) => p.key === 'spelling' && !p.grammar));
});

test('topic prompt names pattern, avoids recent topics; parseTopic validates', () => {
  const p = buildTopicPrompt(ja, jaPatterns[0], ['My weekend', 'A trip to Kyoto']);
  for (const s of ['Particles', 'My weekend', 'A trip to Kyoto', 'A2']) assert.ok(p.includes(s), s);
  const t = parseTopic(JSON.stringify({ topic: 'Your favourite café', length: '4–6 sentences', structure: '～で (place of action)', explanation: 'e', example: 'カフェで本を読みます。' }));
  assert.equal(t.topic, 'Your favourite café');
  assert.throws(() => parseTopic(JSON.stringify({ length: 'x' })));
  assert.deepEqual(topicSchema.required.sort(), ['example', 'explanation', 'length', 'structure', 'topic']);
});
