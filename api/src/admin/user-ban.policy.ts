export const USER_BAN_STATUS = {
  active: 'active',
  banned: 'banned',
} as const;

export type UserBanStatus =
  (typeof USER_BAN_STATUS)[keyof typeof USER_BAN_STATUS];

export const USER_BAN_ACTIONS = {
  ban: 'user.ban',
  reinstate: 'user.reinstate',
} as const;

export const BANNED_USER_MESSAGE_AR =
  'تم حظر هذا الحساب لمخالفة سياسات المنصة.';

export function userBanStatusFromActive(isActive: boolean): UserBanStatus {
  return isActive ? USER_BAN_STATUS.active : USER_BAN_STATUS.banned;
}
