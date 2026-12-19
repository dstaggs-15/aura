// Highest threshold first. Shared by profiles, badges, help, and Aura Square.
export const AURA_RANKS = [
  { minimum: 5000, label: 'Divine Aura', icon: '🌌', scale: 1.25, glow: '#818cf8' },
  { minimum: 4000, label: 'Immortal Aura', icon: '🔱', scale: 1.22, glow: '#38bdf8' },
  { minimum: 3000, label: 'Emperor Aura', icon: '⚜️', scale: 1.19, glow: '#f5c542' },
  { minimum: 2000, label: 'godfather Aura', icon: '🎩', scale: 1.15, glow: '#d4af37' },
  { minimum: 1000, label: 'King Aura', icon: '👑', scale: 1.1, glow: '#eab308' },
  { minimum: 500, label: 'lord Aura', icon: '🏰', scale: 1.06, glow: '#8b5cf6' },
] as const

export const getAuraRank = (aura: number) => AURA_RANKS.find(rank => aura >= rank.minimum)

// Keep previously selected badges intact after capitalisation changes.
export const normalizeShowcasedBadges = (badges?: string[] | null) =>
  [...new Set((badges ?? []).map(badge => badge === '🏰 Lord Aura' ? '🏰 lord Aura' : badge))]
