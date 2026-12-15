// Prompt for the German correction and parsing of the model's answer.

export const PATTERNS = [
  'verb-position',
  'adjective-ending',
  'gender',
  'case-preposition',
  'separable-verb',
  'konjunktiv',
  'word-choice',
  'spelling',
  'other',
];

export const MAX_CHUNKS = 3;

const str = { type: 'string' };

// Strict JSON Schema (all properties required, no extras) so it works as a
// structured-output schema for `codex exec --output-schema`.
export const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['corrected', 'errors', 'chunks'],
  properties: {
    corrected: str,
    errors: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['pattern', 'wrong', 'right', 'explanation'],
        properties: { pattern: { type: 'string', enum: PATTERNS }, wrong: str, right: str, explanation: str },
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
  },
};

export function buildPrompt(text, target = null) {
  const focus = target
    ? `The learner is currently drilling the pattern "${target}". Be especially careful to catch it.\n`
    : '';
  return `You are a precise German teacher. The learner is at B1/B2 level, a native Spanish speaker working in IT at a German insurance/finance company.

Correct the German text below. Change only what is wrong or clearly unidiomatic; keep the learner's meaning and tone.
${focus}
Return ONLY a JSON object, no prose, with this shape:
{
  "corrected": "the full corrected text",
  "errors": [ { "pattern": "<label>", "wrong": "the wrong snippet as written", "right": "the corrected snippet", "explanation": "one short line in English" } ],
  "chunks": [ { "phrase": "a natural German phrase or noun-verb pair that fits this text", "meaning": "English meaning", "example": "one German example sentence" } ]
}

Rules:
- "pattern" must be exactly one of: ${PATTERNS.join(', ')}.
- One entry per distinct error. Never invent errors: if the text is correct, return an empty list for "errors".
- "wrong" and "right" are short snippets (a few words), not whole paragraphs.
- Give at most ${MAX_CHUNKS} chunks: useful B2/C1 phrases (Nomen-Verb-Verbindungen, precise verbs, meeting phrases) related to the text.

Text:
"""
${text}
"""`;
}

function asText(v, field) {
  if (typeof v !== 'string') throw new Error(`Invalid answer: "${field}" must be text`);
  return v.trim();
}

export function parseResult(raw) {
  const s = String(raw ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('Invalid answer: no JSON object found');
  let obj;
  try {
    obj = JSON.parse(s.slice(start, end + 1));
  } catch (e) {
    throw new Error(`Invalid answer: ${e.message}`);
  }
  const corrected = asText(obj.corrected, 'corrected');
  const errors = (Array.isArray(obj.errors) ? obj.errors : []).map((e) => ({
    pattern: PATTERNS.includes(e?.pattern) ? e.pattern : 'other',
    wrong: asText(e?.wrong ?? '', 'wrong'),
    right: asText(e?.right ?? '', 'right'),
    explanation: asText(e?.explanation ?? '', 'explanation'),
  }));
  const chunks = (Array.isArray(obj.chunks) ? obj.chunks : []).slice(0, MAX_CHUNKS).map((c) => ({
    phrase: asText(c?.phrase ?? '', 'phrase'),
    meaning: asText(c?.meaning ?? '', 'meaning'),
    example: asText(c?.example ?? '', 'example'),
  }));
  return { corrected, errors, chunks };
}
