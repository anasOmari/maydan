/** T63: delegate task accept guard — single source of truth. */
export const DELEGATE_ACCEPTABLE_STATUS = 'confirmed';
export const DELEGATE_ACCEPTED_STATUS = 'in_progress';
export const DELEGATE_ACCEPT_NOT_FOUND_MESSAGE_AR = 'الحجز غير موجود.';
export const DELEGATE_ACCEPT_FORBIDDEN_MESSAGE_AR =
  'بس المندوب المعيّن بيقدر يقبل هاي المهمة.';
export const DELEGATE_ACCEPT_STATE_MESSAGE_AR =
  'المهمة ما عادت متاحة للقبول.';
export function isDelegateAcceptableStatus(s: string) {
  return s === DELEGATE_ACCEPTABLE_STATUS;
}
