import "server-only";

import {
  getWorkspaceScope,
  listManagedRequests,
} from "@/lib/db/assignment-workspace";
import { listClassAttendanceMeetings } from "@/lib/db/attendance-meetings";
import { getClassActionCenter } from "@/lib/db/class-actions";
import { listClassMembers, listClassSubjects } from "@/lib/db/classes";
import {
  countRevisionLeaveRequests,
  listManagedLeaveRequests,
} from "@/lib/db/leave";

const ACTION_TAB_VALUES = [
  "overview",
  "assignments",
  "absences",
  "attendance",
] as const;

export type ActionTab = (typeof ACTION_TAB_VALUES)[number];

export type AbsenceFilterValues = {
  q: string | undefined;
  class: string | undefined;
  course: string | undefined;
  status: string | undefined;
  from: string | undefined;
  to: string | undefined;
  sort: string;
};

export type AssignmentFilterValues = {
  q: string | undefined;
  class: string | undefined;
  course: string | undefined;
  status: string;
};

export type ActionCenterFilters = {
  tab: ActionTab;
  classParam: string | undefined;
  requestParam: string | undefined;
  absencePage: number;
  absence: AbsenceFilterValues;
  assignment: AssignmentFilterValues;
};

type SearchParams = Record<string, string | string[] | undefined>;

function getParam(params: SearchParams, key: string): string | undefined {
  const value = params[key];

  return Array.isArray(value) ? value[0] : value;
}

export function parseActionCenterFilters(
  params: SearchParams,
): ActionCenterFilters {
  const tabParam = getParam(params, "tab");
  const tab: ActionTab = (ACTION_TAB_VALUES as readonly string[]).includes(
    tabParam ?? "",
  )
    ? (tabParam as ActionTab)
    : "overview";

  return {
    tab,
    classParam: getParam(params, "class"),
    requestParam: getParam(params, "request"),
    absencePage: Math.max(
      1,
      Number.parseInt(getParam(params, "page") ?? "1", 10) || 1,
    ),
    absence: {
      q: getParam(params, "q"),
      class: getParam(params, "class"),
      course: getParam(params, "course"),
      status: getParam(params, "status"),
      from: getParam(params, "from"),
      to: getParam(params, "to"),
      sort: getParam(params, "sort") ?? "newest",
    },
    assignment: {
      q: getParam(params, "aq"),
      class: getParam(params, "aclass"),
      course: getParam(params, "acourse"),
      status: getParam(params, "astatus") ?? "all",
    },
  };
}

function absenceStatusFilter(status: string | undefined) {
  return (
    (status as
      | "submitted"
      | "approved"
      | "rejected"
      | "revision_requested"
      | "forwarded"
      | "cancelled"
      | "all"
      | undefined) ?? "all"
  );
}

function absenceSort(sort: string) {
  return sort === "oldest" || sort === "upcoming" ? sort : "newest";
}

/**
 * Loads everything the Action Center renders, in three dependent stages:
 * session scope, then the class counts plus the workspace scope together, then
 * one parallel batch for every tab's own data.
 *
 * Only genuinely dependent reads stay sequential: the tab queries need the
 * managed class ids from the scope, and the class queries need the selection
 * derived from the counts.
 */
export async function loadActionCenterData<TExtra = null>(
  userId: string,
  filters: ActionCenterFilters,
  loadExtra?: (managedClassIds: string[]) => Promise<TExtra>,
) {
  const [center, scope] = await Promise.all([
    getClassActionCenter(userId).catch(() => null),
    getWorkspaceScope(userId).catch(() => null),
  ]);

  const managedClassIds = scope?.managedClassIds ?? [];
  const scopeById = new Map(
    (scope?.classes ?? []).map((item) => [item.id, item]),
  );

  const managedOptions = (center?.rows ?? []).map((row) => ({
    id: row.classId,
    slug: row.classSlug,
    name: row.className,
    code: scopeById.get(row.classId)?.class_code ?? null,
    semester: row.semester,
    academicYear: row.academicYear,
  }));
  const selectedClass =
    managedOptions.find((item) => item.id === filters.classParam) ??
    managedOptions[0] ??
    null;
  const sidebarRow = selectedClass
    ? (center?.rows.find((row) => row.classId === selectedClass.id) ?? null)
    : null;

  const wantsClassSidebar =
    selectedClass !== null &&
    (filters.tab === "overview" || filters.tab === "attendance");
  const absenceValues = filters.absence;

  const [
    managedRequests,
    revisionLeaveCount,
    sidebarMembers,
    sidebarMeetings,
    absences,
    recentAbsences,
    attendanceSubjects,
    extra,
  ] = await Promise.all([
    scope ? listManagedRequests(scope).catch(() => []) : Promise.resolve([]),
    countRevisionLeaveRequests(managedClassIds).catch(() => 0),
    wantsClassSidebar && selectedClass
      ? listClassMembers(selectedClass.id).catch(() => [])
      : Promise.resolve([]),
    wantsClassSidebar && selectedClass
      ? listClassAttendanceMeetings(selectedClass.id).catch(() => [])
      : Promise.resolve([]),
    filters.tab === "absences" && !filters.requestParam
      ? listManagedLeaveRequests(managedClassIds, {
          classId:
            absenceValues.class && absenceValues.class !== "all"
              ? absenceValues.class
              : undefined,
          subjectId:
            absenceValues.course && absenceValues.course !== "all"
              ? absenceValues.course
              : undefined,
          status: absenceStatusFilter(absenceValues.status),
          from: absenceValues.from,
          to: absenceValues.to,
          search: absenceValues.q,
          sort: absenceSort(absenceValues.sort),
          page: filters.absencePage,
          pageSize: 20,
        }).catch(() => null)
      : Promise.resolve(null),
    filters.tab === "overview"
      ? listManagedLeaveRequests(managedClassIds, {
          sort: "newest" as const,
          page: 1,
          pageSize: 20,
        }).catch(() => null)
      : Promise.resolve(null),
    selectedClass
      ? listClassSubjects(selectedClass.id).catch(() => [])
      : Promise.resolve([]),
    // Anything the caller can only resolve once the scope is known joins this
    // same batch instead of waiting for it to finish.
    loadExtra ? loadExtra(managedClassIds) : Promise.resolve(null),
  ]);

  const classOptions = (scope?.classes ?? [])
    .filter((item) => item.is_admin)
    .map((item) => ({ id: item.id, name: item.name, code: item.class_code }));

  const coursesFor = (classId: string | undefined) =>
    classId && classId !== "all"
      ? (scopeById.get(classId)?.subjects ?? [])
      : [];

  const attendanceCourses = attendanceSubjects.map((subject) => ({
    id: subject.id,
    name: subject.name,
    code: subject.code,
    lecturerName: subject.lecturer_name,
    meetings: sidebarMeetings.filter(
      (meeting) => meeting.subjectId === subject.id,
    ),
  }));

  return {
    extra: extra as TExtra | null,
    center,
    scope,
    managedClassIds,
    managedRequests,
    revisionLeaveCount,
    managedOptions,
    selectedClass,
    sidebarRow,
    sidebarMembers,
    sidebarMeetings,
    absences,
    recentAbsences,
    attendanceCourses,
    classOptions,
    absenceCourses: coursesFor(absenceValues.class),
    assignmentCourses: coursesFor(filters.assignment.class),
  };
}
