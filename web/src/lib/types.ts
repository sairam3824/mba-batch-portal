import type {
  ActivityType,
  AnnouncementCategory,
  ClassStatus,
  ClassType,
  DateCategory,
  PlacementEventType,
  Role,
  Visibility,
} from '@shared/constants';

export interface User {
  id: number;
  email: string;
  username: string | null;
  name: string;
  role: Role;
  must_change_password: boolean;
}

export interface ClassItem {
  id: number;
  series_id: number | null;
  course_name: string;
  course_code: string;
  faculty: string;
  date: string;
  start_time: string;
  end_time: string;
  venue: string;
  class_type: ClassType;
  topic: string | null;
  notes: string | null;
  activity_type: ActivityType | null;
  activity_description: string | null;
  status: ClassStatus;
  status_reason: string | null;
  original_date: string | null;
  original_start_time: string | null;
  important_date_id?: number | null;
  updated_at: string;
  version: number;
}

export interface ImportantDate {
  id: number;
  class_id: number | null;
  title: string;
  category: DateCategory;
  date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  course_code: string | null;
  course_name: string | null;
  description: string | null;
  status: 'active' | 'cancelled';
  class_status?: ClassStatus | null;
  class_venue?: string | null;
  updated_at: string;
}

export interface PlacementEvent {
  id: number;
  title: string;
  event_type: PlacementEventType;
  company: string | null;
  /** exact day, or only a week / month window known so far */
  date_precision: 'exact' | 'week' | 'month';
  date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  venue: string | null;
  description: string | null;
  confidential_notes: string | null;
  visibility: Visibility;
  status: ClassStatus;
  status_reason: string | null;
  original_date: string | null;
  original_start_time: string | null;
  updated_at: string;
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  category: AnnouncementCategory;
  audience: Visibility;
  pinned: boolean;
  author_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminUser {
  id: number;
  email: string;
  username: string | null;
  name: string;
  role: Role;
  active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AuditEntry {
  id: number;
  entity_type: string;
  entity_id: number | null;
  action: string;
  summary: string;
  actor_name: string | null;
  actor_email: string | null;
  ip: string | null;
  user_agent: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  created_at: string;
}

export interface Dashboard {
  today: string;
  now: string;
  today_classes: ClassItem[];
  upcoming_classes: ClassItem[];
  activities: ClassItem[];
  important_dates: ImportantDate[];
  placement: PlacementEvent[];
  announcements: Announcement[];
}

export interface ChangeEntry {
  id: number;
  table_name: string;
  row_id: number | null;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  changed_fields: string[] | null;
  actor: string;
  db_role: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  changed_at: string;
}

export interface Course {
  id: number;
  course_code: string;
  course_name: string;
  default_faculty: string | null;
  active: boolean;
}

export interface Classroom {
  id: number;
  room: string;
  building: string | null;
  capacity: number | null;
  active: boolean;
}

export interface SessionSlot {
  id: number;
  label: string;
  start_time: string;
  end_time: string;
}

export interface SetupData {
  courses: Course[];
  classrooms: Classroom[];
  sessions: SessionSlot[];
}
