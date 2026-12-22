import { CAMPAIGN_PATH, CORE_RULES_PATH, MISSIONS_PATH, SETTINGS_PATH } from './docs';

/**
 * Who may delete a shared document, as firestore.rules has it. A force: its player. Everything else: the GM, or whoever
 * added it. Things added before that was noted have no owner, so only the GM may delete those.
 */
export function mayDeleteDoc(path: string, owner: string | undefined, me: string, isGm: boolean): boolean {
  if (path.startsWith('forces/')) return owner === me;
  if (isGm) return true;
  if ([CAMPAIGN_PATH, SETTINGS_PATH, CORE_RULES_PATH, MISSIONS_PATH].includes(path)) return false;
  return owner === me;
}
