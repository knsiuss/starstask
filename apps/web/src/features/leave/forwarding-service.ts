import "server-only";

import type { LeaveReportFormat } from "@starstask/contracts";

import { ApiError, forbidden, notFound } from "@/lib/api/errors";
import { getSessionUser } from "@/lib/auth/session";
import { getClassBySlug, getClassRole } from "@/lib/db/classes";
import { listLeaveReportRowsByIds } from "@/lib/db/leave";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { toLeaveApiError } from "@/features/leave/errors";
import { buildPackage } from "@/features/leave/forwarding-package";
import type {
  MissingAttachment,
  ReportClassInfo,
} from "@/features/leave/reports/pdf";

export type ForwardingResult = {
  forwardingId: string;
  forwardingReference: string;
  requestCount: number;
  filename: string;
  bytes: Uint8Array;
  missing: MissingAttachment[];
};

type RecordedForwarding = {
  id: string;
  reference: string;
  requestCount: number;
  /** The requests the recorded package was built from. */
  requestIds: string[];
};

/**
 * Builds the package, then commits the forwarding record.
 *
 * The order is the whole point: the PDF is generated first, and the database
 * function is called only once bytes exist. If generation throws, nothing is
 * recorded and no request moves to `forwarded`. If the function throws, the same
 * is true — the caller gets an error and the requests stay `submitted`.
 *
 * A retry carries the same idempotency key as the attempt it repeats. The
 * recorded package is answered from the record itself and no second package is
 * committed; its bytes are rebuilt from the live rows because the artifact is
 * not stored.
 *
 * The response returns the bytes for immediate download. StarsTask does not
 * claim the report was emailed or that the lecturer received it.
 */
export async function forwardLeaveRequests(options: {
  classSlug: string;
  requestIds: string[];
  recipientName: string;
  recipientEmail: string | null;
  reportFormat: LeaveReportFormat;
  idempotencyKey: string;
}): Promise<ForwardingResult> {
  const session = await getSessionUser();

  if (!session) {
    throw new ApiError(401, "unauthorized", "Sign in to continue.");
  }

  const classRecord = await getClassBySlug(options.classSlug);

  if (!classRecord) {
    throw notFound();
  }

  const role = await getClassRole(classRecord.id);

  if (!role.canManage) {
    throw forbidden();
  }

  const classInfo: ReportClassInfo = {
    name: classRecord.name,
    slug: classRecord.slug,
    courseName: classRecord.course_name,
    semester: classRecord.semester,
    academicYear: classRecord.academic_year,
    lecturerName: classRecord.lecturer_name,
  };

  const generatedBy = session.profile?.display_name ?? "A class admin";

  const recorded = await findRecordedForwarding(
    classRecord.id,
    options.idempotencyKey,
  );

  if (recorded) {
    if (!sameSelection(recorded.requestIds, options.requestIds)) {
      throw new ApiError(
        409,
        "conflict",
        "This attempt already produced a different package.",
      );
    }

    const rows = await listLeaveReportRowsByIds({
      classId: classRecord.id,
      requestIds: recorded.requestIds,
    });

    const replayed = await buildPackage({
      classInfo,
      rows,
      reportFormat: options.reportFormat,
      generatedBy,
    });

    return {
      forwardingId: recorded.id,
      forwardingReference: recorded.reference,
      requestCount: recorded.requestCount,
      ...replayed,
    };
  }

  const rows = await listLeaveReportRowsByIds({
    classId: classRecord.id,
    requestIds: options.requestIds,
  });

  if (rows.length !== options.requestIds.length) {
    throw new ApiError(
      409,
      "not_eligible",
      "Every selected request must belong to this class and still exist.",
    );
  }

  const ineligible = rows.filter((row) => row.status !== "submitted");

  if (ineligible.length > 0) {
    throw new ApiError(
      409,
      "not_eligible",
      `These requests are not awaiting forwarding: ${ineligible
        .map((row) => row.reference)
        .join(", ")}.`,
    );
  }

  const built = await buildPackage({
    classInfo,
    rows,
    reportFormat: options.reportFormat,
    generatedBy,
  });

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("complete_leave_forwarding", {
    p_class_id: classRecord.id,
    p_request_ids: options.requestIds,
    p_recipient_name: options.recipientName,
    p_recipient_email: options.recipientEmail,
    p_report_reference: built.filename,
    p_report_format: options.reportFormat,
    p_idempotency_key: options.idempotencyKey,
  });

  if (error) {
    throw toLeaveApiError(error, "Could not record the forwarding.");
  }

  const record = data?.[0];

  if (!record) {
    throw new ApiError(
      500,
      "internal_error",
      "Could not record the forwarding.",
    );
  }

  return {
    forwardingId: record.id,
    forwardingReference: record.reference,
    requestCount: record.request_count,
    ...built,
  };
}

/**
 * A forwarding already recorded for this class and key, with the requests it
 * covered.
 *
 * The lookup is class-scoped: a key that belongs to another class is not a
 * forwarding of this one. The read runs under the caller's own client, so the
 * forwarding policy decides whether it is even visible.
 */
async function findRecordedForwarding(
  classId: string,
  idempotencyKey: string,
): Promise<RecordedForwarding | null> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("leave_request_forwardings")
    .select("id, reference, request_count")
    .eq("class_id", classId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (error) {
    throw new ApiError(
      500,
      "internal_error",
      "Could not check the forwarding record.",
    );
  }

  if (!data) {
    return null;
  }

  const { data: items, error: itemsError } = await supabase
    .from("leave_request_forwarding_items")
    .select("request_id")
    .eq("forwarding_id", data.id);

  if (itemsError) {
    throw new ApiError(
      500,
      "internal_error",
      "Could not check the forwarded requests.",
    );
  }

  return {
    id: data.id,
    reference: data.reference,
    requestCount: data.request_count,
    requestIds: (items ?? []).map((item) => item.request_id),
  };
}

function sameSelection(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  const expected = [...right].sort();

  return [...left].sort().every((value, index) => value === expected[index]);
}
