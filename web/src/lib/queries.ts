import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, qs } from './api';
import type { Announcement, AuditEntry, ClassItem, Dashboard, ImportantDate, PlacementEvent, SetupData } from './types';
import { useToast } from '../components/ui';

export const useDashboard = () =>
  useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard'), refetchInterval: 5 * 60_000 });

export const useClasses = (from: string, to: string, course?: string) =>
  useQuery({
    queryKey: ['classes', from, to, course ?? ''],
    queryFn: () => api<{ classes: ClassItem[] }>(`/classes${qs({ from, to, course })}`).then((r) => r.classes),
    placeholderData: keepPreviousData,
  });

export const useClass = (id: number | null) =>
  useQuery({
    queryKey: ['class', id],
    enabled: id !== null,
    queryFn: () =>
      api<{ class: ClassItem; important_date: { id: number; title: string; date: string; status: string } | null; series: { id: number; start_date: string; end_date: string; days_of_week: string } | null }>(
        `/classes/${id}`,
      ),
  });

export const useCourses = () =>
  useQuery({
    queryKey: ['courses'],
    queryFn: () => api<{ courses: { course_code: string; course_name: string }[] }>('/classes/courses').then((r) => r.courses),
    staleTime: 5 * 60_000,
  });

/** Course catalogue, classrooms and session slots for the class form and the Setup page. */
export const useSetup = () =>
  useQuery({ queryKey: ['setup'], queryFn: () => api<SetupData>('/setup'), staleTime: 5 * 60_000 });

export interface DateFilters {
  from: string;
  to: string;
  category: string[];
  course: string;
  q: string;
}
export const useImportantDates = (f: DateFilters) =>
  useQuery({
    queryKey: ['dates', f.from, f.to, f.category.join(','), f.course, f.q],
    queryFn: () =>
      api<{ dates: ImportantDate[] }>(`/important-dates${qs({ from: f.from, to: f.to, category: f.category.join(','), course: f.course, q: f.q })}`).then(
        (r) => r.dates,
      ),
    placeholderData: keepPreviousData,
  });

export const usePlacement = (from: string, to: string, type: string[]) =>
  useQuery({
    queryKey: ['placement', from, to, type.join(',')],
    queryFn: () => api<{ events: PlacementEvent[] }>(`/placement${qs({ from, to, type: type.join(',') })}`).then((r) => r.events),
    placeholderData: keepPreviousData,
  });

export const useAnnouncements = (category: string, limit: number) =>
  useQuery({
    queryKey: ['announcements', category, limit],
    queryFn: () => api<{ announcements: Announcement[]; has_more: boolean }>(`/announcements${qs({ category, limit })}`),
    placeholderData: keepPreviousData,
  });

export const useAudit = (entity: string, entityId?: number, limit = 50) =>
  useQuery({
    queryKey: ['audit', entity, entityId ?? '', limit],
    queryFn: () => api<{ entries: AuditEntry[]; has_more: boolean }>(`/audit${qs({ entity, entity_id: entityId, limit })}`),
    placeholderData: keepPreviousData,
  });

/**
 * Wraps a mutating API call: shows a toast, surfaces overlap warnings and
 * refreshes the given query families straight away (SSE also does this, but
 * the acting admin should not have to wait for it).
 */
export function useAction<TVars, TRes = unknown>(
  fn: (v: TVars) => Promise<TRes>,
  opts: { invalidate: string[]; success?: string | ((r: TRes) => string); onSuccess?: (r: TRes) => void },
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (res) => {
      const keys = new Set([...opts.invalidate, 'dashboard', 'audit']);
      qc.invalidateQueries({ predicate: (q) => keys.has(String(q.queryKey[0])) });
      const msg = typeof opts.success === 'function' ? opts.success(res) : opts.success;
      if (msg) toast(msg);
      const warnings = (res as { warnings?: { course_code: string; start_time: string; end_time: string }[] } | undefined)?.warnings;
      if (warnings?.length) {
        toast(`Heads up: overlaps with ${warnings.map((w) => `${w.course_code} (${w.start_time}–${w.end_time})`).join(', ')}`, 'warn');
      }
      opts.onSuccess?.(res);
    },
    onError: (e) => {
      if (!(e instanceof ApiError && e.details?.length)) toast(e instanceof Error ? e.message : 'Action failed', 'error');
    },
  });
}
