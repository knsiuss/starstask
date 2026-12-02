import { z } from "zod";

import { ApiError, notFound, serviceUnavailable } from "@/lib/api/errors";
import {
  apiSuccess,
  fileDownload,
  handleRouteError,
} from "@/lib/api/responses";
import { createExportJob } from "@/lib/db/export-jobs";
import { EXPORT_KIND_ATTENDANCE_CHECKLIST } from "@/lib/queue/export-runner";
import {
  enqueueExport,
  isAsyncExportConfigured,
} from "@/lib/queue/export-queue";
import {
  getClassAttendanceRecap,
  getClassAttendanceSubject,
} from "@/lib/db/attendance-meetings";
import { isSupabaseConfigured } from "@/lib/env/public";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import {
  buildChecklistWorkbook,
  type AttendanceExportContext,
} from "@/features/attendance-meetings/excel";
import { buildChecklistFilename } from "@/features/attendance-meetings/filenames";
import { logAttendanceExport } from "@/features/attendance-meetings/meeting-service";
import { requireClassManager } from "@/features/classes/class-access";

// Building the workbook or PDF in memory must not be cut off mid-render at
// the platform default, which is shorter than a large class export needs.
export const maxDuration = 60;

export const dynamic = "force-dynamic";

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const subjectIdSchema = z.uuid();

/** Blank manual checklist, clearly separate from the official report. */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  try {
    if (!isSupabaseConfigured()) {
      throw serviceUnavailable();
    }

    const { slug } = await context.params;
    const { session, class: found } = await requireClassManager(slug);

    await enforceRateLimit({
      action: "attendance:exports:checklist",
      identifier: session.user.id,
      limit: 60,
      windowSeconds: 3_600,
    });

    const subjectId = new URL(request.url).searchParams.get("subjectId");
    const parsed = subjectIdSchema.safeParse(subjectId);

    if (!parsed.success) {
      throw new ApiError(400, "invalid_input", "Choose a subject to export.");
    }

    const subject = await getClassAttendanceSubject(found.id, parsed.data);

    if (!subject) {
      throw notFound();
    }

    const wantsAsync = new URL(request.url).searchParams.get("async") === "1";

    if (wantsAsync && isAsyncExportConfigured()) {
      const job = await createExportJob({
        userId: session.user.id,
        kind: EXPORT_KIND_ATTENDANCE_CHECKLIST,
        params: { classId: found.id, subjectId: subject.id },
      });

      await enqueueExport(job.id);

      return apiSuccess({ jobId: job.id, status: "pending" }, 202);
    }

    const recap = await getClassAttendanceRecap(found.id, subject.id);
    const generatedAt = new Date();
    const exportContext: AttendanceExportContext = {
      classInfo: found,
      subject: {
        ...subject,
        semester: found.semester,
        academicYear: found.academic_year,
      },
      generatedAt,
    };

    const bytes = await buildChecklistWorkbook(recap, exportContext);
    const filename = buildChecklistFilename({
      classCode: found.class_code,
      className: found.name,
      subjectCode: subject.code,
      subjectName: subject.name,
    });

    await logAttendanceExport({
      classId: found.id,
      subjectId: subject.id,
      sessionId: null,
      kind: "template",
    });

    return fileDownload(bytes, filename, XLSX_MIME);
  } catch (error) {
    return handleRouteError(error);
  }
}
