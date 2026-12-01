import { DocStatus } from '../types';
import { colors } from '../theme';

export const STATUS_META: Record<
  DocStatus,
  {
    id: number | null;
    name: string;
    color: string;
    bg: string;
    icon: 'checkmark-circle' | 'time' | 'create' | 'close-circle' | 'people';
  }
> = {
  DRAFT: { id: null, name: 'Черновик', color: colors.warn, bg: colors.warnBg, icon: 'create' },
  READY: { id: 17010, name: 'Готов к подписанию', color: colors.warn, bg: colors.warnBg, icon: 'time' },
  SECOND_SIGN: { id: 17015, name: 'Ожидает вторую подпись', color: colors.warn, bg: colors.warnBg, icon: 'people' },
  ACCEPTED: { id: 17020, name: 'Принят банком', color: colors.info, bg: colors.infoBg, icon: 'time' },
  EXECUTED: { id: 17041, name: 'Исполнен', color: colors.success, bg: colors.successBg, icon: 'checkmark-circle' },
  REJECTED: { id: null, name: 'Отклонён', color: colors.danger, bg: colors.dangerBg, icon: 'close-circle' },
};
