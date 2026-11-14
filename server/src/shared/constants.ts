/**
 * Domain constants shared by the server and the web client.
 * The web app imports this file through the `@shared` alias, so keep it
 * free of Node-specific imports.
 */

export const TIMEZONE = 'Asia/Kolkata';

/** Everyone can read published batch information without signing in; only these accounts sign in. */
export const ROLES = ['super_admin', 'academic_admin', 'placement_admin', 'committee_member'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Admin',
  academic_admin: 'Academic Admin',
  placement_admin: 'Placement Admin',
  committee_member: 'Committee Member',
};

export const CLASS_TYPES = [
  'lecture',
  'tutorial',
  'lab',
  'special',
  'makeup',
  'guest_session',
  'exam',
  'other',
] as const;
export type ClassType = (typeof CLASS_TYPES)[number];

export const CLASS_TYPE_LABELS: Record<ClassType, string> = {
  lecture: 'Lecture',
  tutorial: 'Tutorial',
  lab: 'Lab',
  special: 'Special Class',
  makeup: 'Make-up Class',
  guest_session: 'Guest Session',
  exam: 'Exam',
  other: 'Other',
};

export const CLASS_STATUSES = ['scheduled', 'rescheduled', 'cancelled'] as const;
export type ClassStatus = (typeof CLASS_STATUSES)[number];

export const ACTIVITY_TYPES = [
  'quiz',
  'assignment',
  'case_study',
  'presentation',
  'group_discussion',
  'project_evaluation',
  'guest_lecture',
  'workshop',
  'other',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  quiz: 'Quiz',
  assignment: 'Assignment',
  case_study: 'Case Study',
  presentation: 'Presentation',
  group_discussion: 'Group Discussion',
  project_evaluation: 'Project Evaluation',
  guest_lecture: 'Guest Lecture',
  workshop: 'Workshop',
  other: 'Activity',
};

/** Important Dates categories. Every activity type maps onto one of these. */
export const DATE_CATEGORIES = [
  'quiz',
  'assignment',
  'case_study',
  'presentation',
  'group_discussion',
  'project_evaluation',
  'guest_lecture',
  'workshop',
  'examination',
  'registration',
  'simulation_open',
  'simulation_close',
  'holiday',
  'special_lecture',
  'other',
] as const;
export type DateCategory = (typeof DATE_CATEGORIES)[number];

export const DATE_CATEGORY_LABELS: Record<DateCategory, string> = {
  quiz: 'Quiz',
  assignment: 'Assignment Submission',
  case_study: 'Case Study',
  presentation: 'Presentation',
  group_discussion: 'Group Discussion',
  project_evaluation: 'Project Evaluation',
  guest_lecture: 'Guest Lecture',
  workshop: 'Workshop',
  examination: 'Examination',
  registration: 'Registration Deadline',
  simulation_open: 'Simulation Opens',
  simulation_close: 'Simulation Closes',
  holiday: 'Academic Holiday',
  special_lecture: 'Special Lecture',
  other: 'Other',
};

export const ACTIVITY_TO_CATEGORY: Record<ActivityType, DateCategory> = {
  quiz: 'quiz',
  assignment: 'assignment',
  case_study: 'case_study',
  presentation: 'presentation',
  group_discussion: 'group_discussion',
  project_evaluation: 'project_evaluation',
  guest_lecture: 'guest_lecture',
  workshop: 'workshop',
  other: 'other',
};

export const PLACEMENT_EVENT_TYPES = [
  'committee_meeting',
  'company_session',
  'guidance_session',
  'recruiter_meeting',
  'internal_coordination',
  'deadline',
  'other',
] as const;
export type PlacementEventType = (typeof PLACEMENT_EVENT_TYPES)[number];

export const PLACEMENT_EVENT_LABELS: Record<PlacementEventType, string> = {
  committee_meeting: 'Committee Meeting',
  company_session: 'Company Session',
  guidance_session: 'Placement Guidance',
  recruiter_meeting: 'Recruiter Meeting',
  internal_coordination: 'Internal Coordination',
  deadline: 'Placement Deadline',
  other: 'Other',
};

/** How precisely a placement event's date is known. */
export const DATE_PRECISIONS = ['exact', 'week', 'month'] as const;
export type DatePrecision = (typeof DATE_PRECISIONS)[number];

/** `batch` = published to every student; `committee` = committee members only. */
export const VISIBILITIES = ['batch', 'committee'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const ANNOUNCEMENT_CATEGORIES = ['academic', 'placement', 'general'] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];

export const ANNOUNCEMENT_CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  academic: 'Academic',
  placement: 'Placement',
  general: 'General',
};

/** Live-update topics broadcast over SSE. Payloads never contain record data. */
export const TOPICS = ['classes', 'dates', 'placement', 'announcements', 'users', 'setup'] as const;

/** Supabase Realtime broadcast channel the server publishes change topics on. */
export const REALTIME_CHANNEL = 'portal-changes';
export type Topic = (typeof TOPICS)[number];
