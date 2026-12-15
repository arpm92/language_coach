// Prompts and answer parsing for any language.
// lang = { name, level, native, explain, goal }; patterns = [{ key, label, description }].

export const MAX_CHUNKS = 3;
export const MAX_PATTERNS = 12;

const OTHER = { key: 'other', label: 'Other', description: 'Anything that fits no other pattern', grammar: false };

export const DEFAULT_PATTERNS = [
  { key: 'word-order', label: 'Word order', description: 'Position of verbs, subjects and other parts of the sentence', grammar: true },
  { key: 'verb-forms', label: 'Verb forms', description: 'Tense, conjugation, mood', grammar: true },
  { key: 'agreement', label: 'Agreement', description: 'Gender, number, case or other endings that must match', grammar: true },
  { key: 'prepositions-particles', label: 'Prepositions / particles', description: 'Choice of preposition, postposition or particle', grammar: true },
  { key: 'word-choice', label: 'Word choice', description: 'Wrong or unidiomatic word or collocation', grammar: false },
  { key: 'spelling', label: 'Spelling / script', description: 'Spelling, accents, characters', grammar: false },
  { key: 'register', label: 'Register', description: 'Too formal or too casual for the situation', grammar: false },
  OTHER,
];

export const GERMAN_PATTERNS = [
  { key: 'verb-position', label: 'Verb position', description: 'Verb second in main clauses, verb last after weil/dass/wenn', grammar: true },
  { key: 'adjective-ending', label: 'Adjective ending', description: 'Adjective endings after articles', grammar: true },
  { key: 'gender', label: 'Gender (der/die/das)', description: 'Noun gender and article', grammar: true },
  { key: 'case-preposition', label: 'Case after preposition', description: 'Accusative/dative after prepositions', grammar: true },
  { key: 'separable-verb', label: 'Separable verb', description: 'Prefix at the end of the clause', grammar: true },
  { key: 'konjunktiv', label: 'Konjunktiv II', description: 'Polite and hypothetical forms', grammar: true },
  { key: 'word-choice', label: 'Word choice', description: 'Wrong or unidiomatic word or collocation', grammar: false },
  { key: 'spelling', label: 'Spelling', description: 'Spelling, capitalisation, umlauts', grammar: false },
  OTHER,
];

export function slugify(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

const str = { type: 'string' };

export function correctionSchema(keys, { practice = false } = {}) {
  const props = {
    corrected: str,
    errors: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['pattern', 'wrong', 'right', 'explanation'],
        properties: { pattern: { type: 'string', enum: keys }, wrong: str, right: str, explanation: str },
      },
    },
    chunks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['phrase', 'meaning', 'example'],
        properties: { phrase: str, meaning: str, example: str },
      },
    },
  };
  const required = ['corrected', 'errors', 'chunks'];
  if (practice) {
    props.structureUsed = { type: 'boolean' };
    props.structureFeedback = str;
    required.push('structureUsed', 'structureFeedback');
  }
  return { type: 'object', additionalProperties: false, required, properties: props };
}

export const patternSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['patterns'],
  properties: {
    patterns: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'label', 'description', 'grammar'],
        properties: { key: str, label: str, description: str, grammar: { type: 'boolean' } },
      },
    },
  },
};

export const topicSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['topic', 'length', 'structure', 'explanation', 'example'],
  properties: { topic: str, length: str, structure: str, explanation: str, example: str },
};

const learner = (lang) =>
  `The learner studies ${lang.name} at level ${lang.level}. Their native language is ${lang.native}. Their goal: ${lang.goal || 'general fluency'}.`;

export function buildCorrectionPrompt(lang, patterns, text, { target = null, practice = null } = {}) {
  const list = patterns.map((p) => `- ${p.key}: ${p.label}${p.description ? ` (${p.description})` : ''}`).join('\n');
  const focus = target ? `\nThe learner is drilling the pattern "${target}". Be especially careful to catch it.\n` : '';
  const practiceBlock = practice
    ? `
This text is a practice exercise. Topic: "${practice.topic}". The learner was asked to use this structure: "${practice.structure}".
Also return "structureUsed" (true if they used the structure correctly at least once) and "structureFeedback" (one short line in ${lang.explain}: praise if used, otherwise rewrite one of their sentences with the structure).
`
    : '';
  const extra = practice ? ',\n  "structureUsed": true,\n  "structureFeedback": "..."' : '';
  return `You are a precise ${lang.name} teacher. ${learner(lang)}

Correct the ${lang.name} text below. Change only what is wrong or clearly unidiomatic for the level; keep the learner's meaning and tone.
${focus}${practiceBlock}
Return ONLY a JSON object, no prose, with this shape:
{
  "corrected": "the full corrected text",
  "errors": [ { "pattern": "<key>", "wrong": "the wrong snippet as written", "right": "the corrected snippet", "explanation": "one short line in ${lang.explain}" } ],
  "chunks": [ { "phrase": "a natural ${lang.name} phrase that fits this text", "meaning": "meaning in ${lang.explain}", "example": "one ${lang.name} example sentence" } ]${extra}
}

Rules:
- "pattern" must be exactly one of these keys:
${list}
- One entry per distinct error. Never invent errors: if the text is correct, return an empty list for "errors".
- "wrong" and "right" are short snippets, not whole paragraphs.
- Give at most ${MAX_CHUNKS} chunks: useful phrases one level above the learner, related to the text and their goal.

Text:
"""
${text}
"""`;
}

function asText(v, field) {
  if (typeof v !== 'string') throw new Error(`Invalid answer: "${field}" must be text`);
  return v.trim();
}

export function extractJson(raw) {
  const s = String(raw ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('Invalid answer: no JSON object found');
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch (e) {
    throw new Error(`Invalid answer: ${e.message}`);
  }
}

export function parseCorrection(raw, keys) {
  const obj = extractJson(raw);
  const corrected = asText(obj.corrected, 'corrected');
  const errors = (Array.isArray(obj.errors) ? obj.errors : []).map((e) => ({
    pattern: keys.includes(e?.pattern) ? e.pattern : 'other',
    wrong: asText(e?.wrong ?? '', 'wrong'),
    right: asText(e?.right ?? '', 'right'),
    explanation: asText(e?.explanation ?? '', 'explanation'),
  }));
  const chunks = (Array.isArray(obj.chunks) ? obj.chunks : []).slice(0, MAX_CHUNKS).map((c) => ({
    phrase: asText(c?.phrase ?? '', 'phrase'),
    meaning: asText(c?.meaning ?? '', 'meaning'),
    example: asText(c?.example ?? '', 'example'),
  }));
  const out = { corrected, errors, chunks };
  if (typeof obj.structureUsed === 'boolean') out.structureUsed = obj.structureUsed;
  if (typeof obj.structureFeedback === 'string') out.structureFeedback = obj.structureFeedback.trim();
  return out;
}

export function buildPatternPrompt(lang) {
  return `You design error categories for a language-learning app. ${learner(lang)}

Propose about 8 error patterns that a ${lang.native} speaker at level ${lang.level} typically gets wrong in ${lang.name}. They are used to label every correction and to pick a grammar target to practise, so they must be distinct, stable and not overlapping.

Return ONLY a JSON object: { "patterns": [ { "key": "kebab-case-key", "label": "short label in ${lang.explain}", "description": "one line in ${lang.explain}", "grammar": true } ] }
- "grammar": true for a grammar structure the learner can practise on purpose (word order, particles, verb forms, cases...); false for spelling, word choice, register and similar.
- Include a final pattern with key "other".`;
}

export function parsePatterns(raw) {
  const obj = extractJson(raw);
  const seen = new Set();
  const list = [];
  for (const p of Array.isArray(obj.patterns) ? obj.patterns : []) {
    const key = slugify(p?.key || p?.label);
    if (!key || key === 'other' || seen.has(key)) continue;
    seen.add(key);
    list.push({ key, label: String(p.label || key).trim(), description: String(p.description || '').trim(), grammar: !!p.grammar });
  }
  return [...list.slice(0, MAX_PATTERNS - 1), { ...OTHER }];
}

export function buildTopicPrompt(lang, pattern, recentTopics = []) {
  const avoid = recentTopics.length ? `\nDo not repeat these recent topics:\n${recentTopics.map((t) => `- ${t}`).join('\n')}\n` : '';
  return `You create short writing exercises for a language learner. ${learner(lang)}

Create ONE writing task in ${lang.name} practice that makes the learner use a concrete structure from this grammar pattern: "${pattern.label}"${pattern.description ? ` (${pattern.description})` : ''}.
Pick a specific structure within that pattern (vary it between exercises), and a topic from everyday life or from their goal that naturally needs it.
${avoid}
Return ONLY a JSON object:
{ "topic": "the task in ${lang.explain}, one or two sentences", "length": "e.g. 4–6 sentences", "structure": "the structure to use, written in ${lang.name}", "explanation": "one line in ${lang.explain} on how the structure works", "example": "one ${lang.name} example sentence using it" }
Keep it short and doable in 5 minutes at level ${lang.level}.`;
}

export function parseTopic(raw) {
  const obj = extractJson(raw);
  return {
    topic: asText(obj.topic, 'topic'),
    length: asText(obj.length ?? '', 'length'),
    structure: asText(obj.structure, 'structure'),
    explanation: asText(obj.explanation ?? '', 'explanation'),
    example: asText(obj.example ?? '', 'example'),
  };
}
