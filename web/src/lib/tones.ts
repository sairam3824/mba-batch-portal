import {
  ACTIVITY_LABELS,
  DATE_CATEGORY_LABELS,
  PLACEMENT_EVENT_LABELS,
  type ActivityType,
  type DateCategory,
  type PlacementEventType,
} from '@shared/constants';

/** Short upper-case badge text shown directly on timetable cards. */
export const ACTIVITY_BADGE: Record<ActivityType, string> = {
  quiz: 'QUIZ',
  assignment: 'ASSIGNMENT',
  case_study: 'CASE STUDY',
  presentation: 'PRESENTATION',
  group_discussion: 'GROUP DISCUSSION',
  project_evaluation: 'PROJECT EVAL',
  guest_lecture: 'GUEST LECTURE',
  workshop: 'WORKSHOP',
  other: 'ACTIVITY',
};

/** CSS tone class names; see styles.css `.tone-*`. */
export const toneFor = (category: DateCategory | ActivityType | null | undefined) => (category ? `tone-${category}` : 'tone-none');

export const placementTone = (t: PlacementEventType) => `ptone-${t}`;

export const labelForCategory = (c: DateCategory) => DATE_CATEGORY_LABELS[c];
export const labelForActivity = (a: ActivityType) => ACTIVITY_LABELS[a];
export const labelForPlacement = (t: PlacementEventType) => PLACEMENT_EVENT_LABELS[t];
