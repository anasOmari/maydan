/**
 * T59: KYC submission/review guards — single source of truth.
 * Submission is capped by PENDING documents (not lifetime), so a
 * rejected user can always resubmit once the queue drains; review is
 * one-shot per document and the account status is the aggregate of
 * all its documents, never just the last one reviewed.
 */
export const KYC_DOC_TYPES = [
  'national_id',
  'commercial_register',
  'license',
] as const;

/** Bounds the admin review queue one account can flood. */
export const MAX_PENDING_KYC_DOCUMENTS = 5;

export const KYC_DOC_TYPE_INVALID_MESSAGE_AR = 'نوع المستند غير صالح.';
export const KYC_FILE_URL_INVALID_MESSAGE_AR =
  'رابط مستند صالح مطلوب.';
export const KYC_USER_NOT_FOUND_MESSAGE_AR = 'المستخدم غير موجود.';
export const KYC_PENDING_LIMIT_MESSAGE_AR =
  'بلغت الحد الأقصى للمستندات قيد المراجعة، انتظر مراجعة مستنداتك الحالية.';
export const KYC_ADMIN_ONLY_MESSAGE_AR = 'غير مصرح بهذا الإجراء.';
export const KYC_DOCUMENT_NOT_FOUND_MESSAGE_AR = 'المستند غير موجود.';
export const KYC_ALREADY_REVIEWED_MESSAGE_AR = 'تمت مراجعة المستند مسبقًا.';
export const KYC_REVIEW_STATUS_INVALID_MESSAGE_AR =
  'حالة المراجعة غير صالحة.';

export interface KycSubmission {
  docType: string;
  fileUrl: string;
}

export type KycSubmissionParse =
  | { ok: true; value: KycSubmission }
  | { ok: false; message: string };

export function parseKycSubmission(body: any): KycSubmissionParse {
  const docType =
    typeof body?.docType === 'string' ? body.docType.trim() : '';
  if (!(KYC_DOC_TYPES as readonly string[]).includes(docType)) {
    return { ok: false, message: KYC_DOC_TYPE_INVALID_MESSAGE_AR };
  }
  const fileUrl =
    typeof body?.fileUrl === 'string' ? body.fileUrl.trim() : '';
  if (!/^https?:\/\/\S+$/.test(fileUrl) || fileUrl.length > 500) {
    return { ok: false, message: KYC_FILE_URL_INVALID_MESSAGE_AR };
  }
  return { ok: true, value: { docType, fileUrl } };
}

export type KycAggregateStatus = 'verified' | 'pending' | 'rejected';

/**
 * verified if any document is verified, else pending if any is
 * pending, else rejected if any was rejected. No documents keeps the
 * schema default (pending). Rejecting one document can therefore
 * never strip verification earned by another.
 */
export function aggregateKycStatus(
  statuses: readonly string[],
): KycAggregateStatus {
  if (statuses.includes('verified')) return 'verified';
  if (statuses.includes('pending')) return 'pending';
  if (statuses.includes('rejected')) return 'rejected';
  return 'pending';
}
