export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
}

export interface AuthResponse {
  token: string;
  refreshToken: string;
  user: User;
}

export type LoginResponse = AuthResponse;
export type SignupResponse = AuthResponse;
export type GoogleSignInResponse = AuthResponse;

export interface VerificationStatusResponse {
  emailVerified: boolean;
  canResendAt: string;
  remainingAttempts: number;
  windowMaxAttempts: number;
}

export interface ResendVerificationResponse {
  message: string;
  canResendAt: string;
  remainingAttempts: number;
  windowMaxAttempts: number;
}

export type ReadingModeId = 'introduction' | 'teaching' | 'deep_learning';

export interface ReadingModeSettings {
  id: ReadingModeId;
  enabled: boolean;
  displayName: string;
  order: number;
  unknownWordEffectTypeId?: string;
  unknownWordRepetitions?: number;
  playbackOrder?: 'word_practice_first' | 'sentence_first';
  repeatSentenceAfterWordPractice?: boolean;
  repeatSentenceWhenUnknownCountAtLeast?: number;
  sentenceRepetitions?: number;
}

export interface AppSettings {
  mainTextFontId?: string | null;
  translationFontId?: string | null;
  mainTextLineHeight?: number;
  translationLineHeight?: number;
  translationGap?: number;
  readingRowGap?: number;
  readerFonts?: { mainText: ReaderFont | null; translation: ReaderFont | null };
  id: string;
  readingModes: ReadingModeSettings[];
  mainTextFontFamily: string;
  mainTextFontSize: number;
  translationFontFamily: string;
  translationFontSize: number;
  translationFontMinSize: number;
  translationFontMaxSize: number;
  translationLetterSpacingMin: number;
  translationLetterSpacingMax: number;
  wordRepetitionPauseMs: number;
  libraryRevealDelayMs?: number;
  libraryFadeDurationMs?: number;
  libraryPlaySentenceAfterMiss?: boolean;
  libraryPlaySentenceOnLongPress?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReaderFont {
  id: string; label: string; format: string; sha256: string; byteLength: number;
  supportsEnglish: boolean; supportsArmenian: boolean; available: boolean;
}

export type AppPlatform = 'android' | 'ios';

export interface AppVersionPolicy {
  platform: AppPlatform;
  enabled: boolean;
  latestBuildNumber: number;
  minSupportedBuildNumber: number;
  storeUrl: string;
  message: string;
}

export interface AppVersionResponse {
  currentBuildNumber: number;
  policy: AppVersionPolicy;
  update: {
    available: boolean;
    required: boolean;
  };
}
