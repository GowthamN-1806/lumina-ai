export type AssessmentType =
  | "daily_quiz"
  | "topic_assessment"
  | "mock_test"
  | "skill_assessment";

export type AssessmentDifficulty = "Beginner" | "Intermediate" | "Advanced";

export type QuestionType = "mcq" | "true_false";

export type QuestionSource = "curated" | "gemini" | "mixed";

export interface AssessmentQuestionPublic {
  id: string;
  subject: string;
  topic: string;
  difficulty: AssessmentDifficulty;
  questionType: QuestionType;
  questionText: string;
  options: string[];
  marks: number;
}

export interface AssessmentQuestionFull extends AssessmentQuestionPublic {
  correctAnswer: string;
  explanation: string;
  source: "curated" | "gemini";
  isActive: boolean;
}

export interface CreateAssessmentConfig {
  assessmentType: AssessmentType;
  subject: string;
  topic?: string;
  difficulty: AssessmentDifficulty;
  questionCount: number;
  durationMinutes?: number;
  preferredSource?: QuestionSource;
  userId?: string;
  excludeQuestionHashes?: string[];
  excludeQuestionTexts?: string[];
}

export interface AssessmentSession {
  assessmentId: string;
  assessmentType: AssessmentType;
  subject: string;
  topic: string;
  difficulty: AssessmentDifficulty;
  questionSource: QuestionSource;
  durationMinutes: number | null;
  totalMarks: number;
  questions: AssessmentQuestionPublic[];
  createdAt: string;
  serverManaged: boolean;
}

export interface QuestionReviewItem {
  questionId: string;
  questionText: string;
  questionType: QuestionType;
  options: string[];
  selectedAnswer: string | null;
  correctAnswer: string;
  isCorrect: boolean;
  marks: number;
  earnedMarks: number;
  explanation: string;
}

export interface AssessmentSubmissionResult {
  attemptId: string;
  assessmentId: string;
  assessmentType: AssessmentType;
  subject: string;
  topic: string;
  difficulty: AssessmentDifficulty;
  questionSource: QuestionSource;
  totalQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  unansweredCount: number;
  score: number;
  maxMarks: number;
  percentage: number;
  timeTakenSeconds: number;
  review: QuestionReviewItem[];
  persisted: boolean;
  persistenceError: string | null;
  persistenceWarnings?: string[];
  submittedAt: string;
}

export interface AssessmentHistoryItem {
  id: string;
  topic: string;
  difficulty: string | null;
  score: number | null;
  totalQuestions: number | null;
  percentage: number | null;
  createdAt: string | null;
}

export interface AssessmentSummary {
  totalAttempts: number;
  averagePercentage: number | null;
  bestPercentage: number | null;
  topicsAssessed: number;
}
