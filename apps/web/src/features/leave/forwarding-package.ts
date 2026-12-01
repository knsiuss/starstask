import "server-only";

import type { LeaveReportFormat } from "@starstask/contracts";

import { listEvidenceForRequests, type LeaveReportRow } from "@/lib/db/leave";
import { downloadEvidenceBytes } from "@/features/leave/evidence-service";
import {
  buildCompletePdf,
  buildSummaryPdf,
  reportFilename,
  type EvidenceSource,
  type MissingAttachment,
  type ReportClassInfo,
  type ReportInput,
} from "@/features/leave/reports/pdf";

export type BuiltPackage = {
  bytes: Uint8Array;
  missing: MissingAttachment[];
  filename: string;
};

/**
 * Renders one forwarding package.
 *
 * Pure with respect to the workflow: it reads evidence and returns bytes, and it
 * commits nothing. The caller decides when a rendered package is committed, so a
 * failed render can never leave the requests marked `forwarded`.
 */
export async function buildPackage(options: {
  classInfo: ReportClassInfo;
  rows: LeaveReportRow[];
  reportFormat: LeaveReportFormat;
  generatedBy: string;
}): Promise<BuiltPackage> {
  const reportInput: ReportInput = {
    classInfo: options.classInfo,
    from: null,
    to: null,
    rows: options.rows,
    generatedAt: new Date(),
    generatedBy: options.generatedBy,
  };

  const filename = reportFilename(
    options.classInfo.slug,
    options.reportFormat,
    null,
    null,
  );

  if (options.reportFormat === "complete") {
    const evidenceByRequest = await loadEvidence(options.rows);
    const built = await buildCompletePdf(reportInput, evidenceByRequest, {
      load: downloadEvidenceBytes,
    });

    return { bytes: built.bytes, missing: built.missing, filename };
  }

  return { bytes: await buildSummaryPdf(reportInput), missing: [], filename };
}

async function loadEvidence(
  rows: LeaveReportRow[],
): Promise<Map<string, EvidenceSource[]>> {
  const grouped = await listEvidenceForRequests(rows.map((row) => row.id));
  const mapped = new Map<string, EvidenceSource[]>();

  for (const [requestId, items] of grouped) {
    mapped.set(
      requestId,
      items.map((item) => ({
        requestId: item.requestId,
        storagePath: item.storagePath,
        originalFilename: item.originalFilename,
        mimeType: item.mimeType,
      })),
    );
  }

  return mapped;
}
