// Simple spaced repetition (SM-2 style), see docs/specs/2026-12-15-v2-design.md.

export const RATINGS = ['again', 'hard', 'good', 'easy'];
export const NEW_CARD = { interval_days: 0, ease: 2.5, reps: 0 };

const MIN_EASE = 1.3;
const AGAIN_MINUTES = 10;
const FIRST_DAYS = { hard: 1, good: 1, easy: 4 };
const round2 = (n) => Math.round(n * 100) / 100;

export function schedule(card, rating, now = new Date()) {
  if (!RATINGS.includes(rating)) throw new Error(`Unknown rating: ${rating}`);
  const ease0 = card.ease ?? 2.5;
  const reps0 = card.reps ?? 0;
  const ivl0 = card.interval_days ?? 0;

  if (rating === 'again') {
    return {
      due: new Date(now.getTime() + AGAIN_MINUTES * 60000).toISOString(),
      interval_days: 0,
      ease: round2(Math.max(MIN_EASE, ease0 - 0.2)),
      reps: 0,
    };
  }

  let interval;
  let ease = ease0;
  if (reps0 === 0) interval = FIRST_DAYS[rating];
  else if (rating === 'hard') interval = ivl0 * 1.2;
  else if (rating === 'good') interval = reps0 === 1 ? 3 : ivl0 * ease0;
  else {
    interval = ivl0 * ease0 * 1.3;
    ease = ease0 + 0.15;
  }
  if (reps0 === 0 && rating === 'easy') ease = ease0 + 0.15;
  interval = Math.max(1, Math.round(interval));
  return {
    due: new Date(now.getTime() + interval * 86400000).toISOString(),
    interval_days: interval,
    ease: round2(Math.max(MIN_EASE, ease)),
    reps: reps0 + 1,
  };
}
