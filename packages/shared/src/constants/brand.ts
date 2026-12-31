/**
 * Core brand & design tokens shared across web and future clients.
 * Light theme ONLY — dark theme is explicitly disallowed by product spec.
 */
export const BRAND = {
  name: 'Milon Hobe',
  tagline: 'Meet Beyond Boundaries.',
  matchHeadline: "It's a Match!",
  matchSublineBn: 'দুজন অচেনা, একটি নতুন গল্প।',
  minimumAge: 18,
} as const;

export const LIGHT_THEME_COLORS = {
  backgroundPrimary: '#FFFFFF',
  backgroundSecondary: '#F8F8FC',
  accentViolet: '#8064D8',
  accentPink: '#F3A9CB',
  textPrimary: '#242333',
  textSecondary: '#777789',
  border: '#ECECF2',
} as const;

/**
 * Planned platform modules for progressive delivery.
 */
export const PLATFORM_MODULES = [
  'auth',
  'survey',
  'profiles',
  'matching',
  'personality',
  'chat',
  'exclusive-connections',
  'moderation',
  'verification',
  'meeting-requests',
  'admin',
] as const;

export type PlatformModule = (typeof PLATFORM_MODULES)[number];
