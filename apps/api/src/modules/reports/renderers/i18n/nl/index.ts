import { COMMON } from './common';
import { SHARED } from './shared';
import { VERDICTS } from './verdicts';
import { CHARTS } from './charts';
import { TABLES } from './tables';

/**
 * Dutch report dictionary, keyed by the exact English text passed to `t()`.
 * Split per renderer group so edits do not collide; merged here. The same English
 * key in two files must carry the same Dutch value (i18n.spec.ts checks it).
 */
export const NL_PARTS: Record<string, Record<string, string>> = { COMMON, SHARED, VERDICTS, CHARTS, TABLES };
export const NL: Record<string, string> = Object.assign({}, ...Object.values(NL_PARTS));
