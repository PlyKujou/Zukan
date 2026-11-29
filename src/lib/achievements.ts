import {
  Clapperboard, Drama, Gauge, Map as MapIcon, PenLine, Star, Target, Trophy, Tv,
  type LucideIcon,
} from "lucide-react";

/**
 * Achievements.
 *
 * Everything is derived from stats we already have — nothing is stored. To add an
 * achievement, add an entry to ACHIEVEMENTS. If it needs a stat that doesn't exist
 * yet, add the field to AchievementStats and compute it in the profile page.
 */

export interface AchievementStats {
  totalEntries: number;
  completed: number;
  reviewCount: number;
  recCount: number;
  avgRating: number | null;
  ratedCount: number;
  statusCount: number;
  genreCount: number;
}

export type AchievementCategory = "watching" | "community" | "taste";

export const CATEGORY_LABELS: Record<AchievementCategory, string> = {
  watching: "Watching",
  community: "Community",
  taste: "Taste",
};

export const CATEGORY_ORDER: AchievementCategory[] = ["watching", "community", "taste"];

interface AchievementDef {
  id: string;
  icon: LucideIcon;
  label: string;
  desc: string;
  category: AchievementCategory;
  target: number;
  /** Current value toward `target`. */
  progress: (s: AchievementStats) => number;
}

export interface Achievement extends Omit<AchievementDef, "progress"> {
  current: number;
  earned: boolean;
}

const ACHIEVEMENTS: AchievementDef[] = [
  // Watching
  { id: "first",   category: "watching", icon: Tv,           label: "First Watch",   desc: "Add your first anime.", target: 1,   progress: (s) => s.totalEntries },
  { id: "binge10", category: "watching", icon: Clapperboard, label: "Binge Watcher", desc: "Complete 10 anime.",    target: 10,  progress: (s) => s.completed },
  { id: "century", category: "watching", icon: Gauge,        label: "Centurion",     desc: "Complete 100 anime.",   target: 100, progress: (s) => s.completed },
  { id: "variety", category: "watching", icon: Drama,        label: "Variety Pack",  desc: "Use 4 different list statuses.", target: 4, progress: (s) => s.statusCount },

  // Community
  { id: "critic",      category: "community", icon: PenLine, label: "Critic",      desc: "Write your first review.",         target: 1,  progress: (s) => s.reviewCount },
  { id: "topcritic",   category: "community", icon: Trophy,  label: "Top Critic",  desc: "Write 10 reviews.",                target: 10, progress: (s) => s.reviewCount },
  { id: "recommender", category: "community", icon: Target,  label: "Recommender", desc: "Write your first recommendation.", target: 1,  progress: (s) => s.recCount },

  // Taste
  {
    id: "picky", category: "taste", icon: Star, label: "High Standards",
    desc: "Keep an average rating of 8+ across at least 5 rated anime.", target: 1,
    progress: (s) => (s.ratedCount >= 5 && (s.avgRating ?? 0) >= 8 ? 1 : 0),
  },
  { id: "explorer", category: "taste", icon: MapIcon, label: "Genre Explorer", desc: "Pick 5 favourite genres.", target: 5, progress: (s) => s.genreCount },
];

export function computeAchievements(stats: AchievementStats): Achievement[] {
  return ACHIEVEMENTS.map(({ progress, ...def }) => {
    const current = Math.min(progress(stats), def.target);
    return { ...def, current, earned: current >= def.target };
  });
}
