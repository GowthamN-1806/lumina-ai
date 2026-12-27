import crypto from "crypto";
import type { AssessmentDifficulty } from "../../src/types/assessment.js";

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "of", "to", "in", "for", "on", "with", "at", "by", "from", "as", "into",
  "that", "this", "these", "those", "it", "its", "or", "and", "but", "if",
  "while", "when", "where", "which", "what", "who", "whom", "whose", "why",
  "how", "does", "do", "did", "can", "could", "will", "would", "should",
  "following", "statement", "true", "false", "correct", "used", "about",
  "given", "consider", "below", "between", "within", "using", "used", "most",
]);

export const DEFAULT_SIMILARITY_THRESHOLD = 0.72;

export const DIFFICULTY_RUBRICS: Record<AssessmentDifficulty, string> = {
  Beginner: [
    "Fundamentals, core vocabulary, and basic syntax.",
    "Simple conceptual understanding and direct factual checks.",
    "Basic, single-step code-output questions.",
    "Straightforward programming tasks without tricky edge cases.",
    "DO NOT ask about internals, concurrency locks, memory allocators, compiler optimizations, or architecture trade-offs.",
  ].join(" "),
  Intermediate: [
    "Practical application, common patterns, and standard library usage.",
    "Problem-solving, debugging subtle bugs, and multi-step reasoning.",
    "Data structures, APIs, error handling, state management, and query design.",
    "DO NOT ask trivial Beginner syntax-definition questions (e.g. 'which keyword defines a function').",
  ].join(" "),
  Advanced: [
    "Complex multi-step problem-solving and deep technical reasoning.",
    "Advanced language/runtime internals, concurrency, memory, and edge cases.",
    "Performance, asymptotic/space optimization, scalability, and architecture trade-offs.",
    "DO NOT ask Beginner syntax recall or basic definition questions.",
  ].join(" "),
};

/**
 * Normalizes question text for deterministic exact-match comparison and hashing.
 */
export function normalizeQuestionText(text: string): string {
  return text
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, (block) => ` ${block.replace(/```/g, " ")} `)
    .replace(/[`'".,?!;:()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * SHA-256 hex digest of normalized question text.
 */
export function hashQuestionText(text: string): string {
  const normalized = normalizeQuestionText(text);
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex");
}

function lightStem(token: string): string {
  if (token.length > 5 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith("ies")) return token.slice(0, -3) + "y";
  if (token.length > 4 && token.endsWith("es")) return token.slice(0, -1); // defines -> define
  if (token.length > 3 && token.endsWith("ed")) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

function tokenizeSignificant(normalized: string): string[] {
  return normalized
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    .map(lightStem);
}

function buildBigrams(tokens: string[]): Set<string> {
  const bigrams = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.add(`${tokens[i]} ${tokens[i + 1]}`);
  }
  return bigrams;
}

/**
 * Computes lexical similarity between two question texts in [0, 1].
 * Uses max(token Jaccard, token-bigram Dice) to catch paraphrased questions.
 */
export function computeQuestionSimilarity(a: string, b: string): number {
  const normA = normalizeQuestionText(a);
  const normB = normalizeQuestionText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = tokenizeSignificant(normA);
  const tokensB = tokenizeSignificant(normB);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap += 1;
  }
  const union = setA.size + setB.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;

  const bigramsA = buildBigrams(tokensA);
  const bigramsB = buildBigrams(tokensB);
  let bigramOverlap = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) bigramOverlap += 1;
  }
  const bigramTotal = bigramsA.size + bigramsB.size;
  const dice = bigramTotal > 0 ? (2 * bigramOverlap) / bigramTotal : 0;

  return Math.max(jaccard, dice);
}

export interface DuplicateCheckResult {
  duplicate: boolean;
  reason?: "exact" | "paraphrase";
  similarity: number;
}

export function isDuplicateQuestion(
  candidateText: string,
  seenHashes: Set<string>,
  seenTexts: string[],
  threshold = DEFAULT_SIMILARITY_THRESHOLD
): DuplicateCheckResult {
  const hash = hashQuestionText(candidateText);
  if (seenHashes.has(hash)) {
    return { duplicate: true, reason: "exact", similarity: 1 };
  }

  let maxSim = 0;
  for (const existing of seenTexts) {
    const sim = computeQuestionSimilarity(candidateText, existing);
    if (sim > maxSim) maxSim = sim;
    if (sim >= threshold) {
      return { duplicate: true, reason: "paraphrase", similarity: sim };
    }
  }

  return { duplicate: false, similarity: maxSim };
}

/**
 * Ensures all MCQ options are unique (case-insensitive trimmed).
 */
export function hasUniqueOptions(options: string[]): boolean {
  const seen = new Set<string>();
  for (const opt of options) {
    const key = opt.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

const TRIVIAL_BEGINNER_PATTERNS: RegExp[] = [
  /^which keyword is used to (define|create|declare)/i,
  /^what does (html|css|sql|cpu|ram|http|api|url|json) stand for/i,
  /^which operator (performs|checks|is used for) (addition|subtraction|floor|equality|multiplication)/i,
  /^what is the output of len\s*\(\s*\[[\d,\s]+\]\s*\)/i,
  /^python uses indentation to define/i,
  /^which html tag is used (for|to create) (a )?(paragraph|heading|link|image|line break)/i,
];

/**
 * Validates that a candidate question is not trivially misclassified as a
 * higher difficulty (e.g. a Beginner syntax-recall question labeled Advanced).
 */
export function validateDifficultyAlignment(
  questionText: string,
  difficulty: AssessmentDifficulty
): { valid: boolean; reason?: string } {
  const trimmed = questionText.trim();
  if (trimmed.length < 15) {
    return { valid: false, reason: "Question text is too short to be meaningful." };
  }

  if (difficulty === "Intermediate" || difficulty === "Advanced") {
    for (const pattern of TRIVIAL_BEGINNER_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          valid: false,
          reason: `Question matches a trivial Beginner recall pattern and cannot be classified as ${difficulty}.`,
        };
      }
    }
  }

  if (difficulty === "Advanced") {
    const words = trimmed.split(/\s+/).length;
    if (words < 7) {
      return {
        valid: false,
        reason: "Advanced question is too brief to require deep technical reasoning.",
      };
    }
  }

  return { valid: true };
}
