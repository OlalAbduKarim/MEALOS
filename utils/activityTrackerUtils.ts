import { MealActivity, MealActivityPriority, MealActivityStatus } from '../types';

export interface ActivityFilterOptions {
  projectId?: string;
  status?: 'all' | MealActivityStatus;
  priority?: 'all' | MealActivityPriority;
  viewFilter?: 'all' | 'overdue' | 'upcoming';
  searchTerm?: string;
  referenceDateIso?: string;
}

export function getTodayIsoDate(): string {
  return new Date().toISOString().split('T')[0];
}

export function isActivityOverdue(activity: MealActivity, referenceDateIso: string = getTodayIsoDate()): boolean {
  if (!activity.dueDate) return false;
  if (activity.status === 'Completed' || activity.status === 'Cancelled') return false;
  return activity.dueDate < referenceDateIso;
}

export function isActivityUpcoming(
  activity: MealActivity,
  referenceDateIso: string = getTodayIsoDate(),
  windowDays: number = 14
): boolean {
  if (!activity.dueDate) return false;
  if (activity.status === 'Completed' || activity.status === 'Cancelled') return false;
  if (activity.dueDate < referenceDateIso) return false;
  const refTime = new Date(`${referenceDateIso}T00:00:00Z`).getTime();
  const dueTime = new Date(`${activity.dueDate}T00:00:00Z`).getTime();
  const diffDays = (dueTime - refTime) / 86400000;
  return diffDays >= 0 && diffDays <= windowDays;
}

export function filterMealActivities(
  activities: MealActivity[],
  options: ActivityFilterOptions
): MealActivity[] {
  const refDate = options.referenceDateIso || getTodayIsoDate();
  const query = (options.searchTerm || '').trim().toLowerCase();

  return activities.filter(act => {
    if (options.projectId && options.projectId !== 'all' && act.projectId !== options.projectId) {
      return false;
    }
    if (options.status && options.status !== 'all' && act.status !== options.status) {
      return false;
    }
    if (options.priority && options.priority !== 'all' && act.priority !== options.priority) {
      return false;
    }
    if (options.viewFilter === 'overdue' && !isActivityOverdue(act, refDate)) {
      return false;
    }
    if (options.viewFilter === 'upcoming' && !isActivityUpcoming(act, refDate, 14)) {
      return false;
    }
    if (query) {
      const hay = `${act.title} ${act.description} ${act.assignedToName} ${act.activityType}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export interface CalendarDayCell {
  dateIso: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  activities: MealActivity[];
}

export function buildCalendarMonthGrid(
  year: number,
  monthIndex: number,
  activities: MealActivity[]
): CalendarDayCell[] {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex, 1));
  const startDayOfWeek = firstOfMonth.getUTCDay(); // 0 = Sunday
  const gridStart = new Date(Date.UTC(year, monthIndex, 1 - startDayOfWeek));

  const byDate = new Map<string, MealActivity[]>();
  for (const act of activities) {
    if (!act.dueDate) continue;
    const key = act.dueDate.slice(0, 10);
    const arr = byDate.get(key) || [];
    arr.push(act);
    byDate.set(key, arr);
  }

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(gridStart.getTime() + i * 86400000);
    const dateIso = cellDate.toISOString().split('T')[0];
    cells.push({
      dateIso,
      dayNumber: cellDate.getUTCDate(),
      inCurrentMonth: cellDate.getUTCMonth() === monthIndex,
      activities: byDate.get(dateIso) || []
    });
  }
  return cells;
}
