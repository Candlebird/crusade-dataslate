import type { AppState, Campaign, Force, RuleText } from './types';
import { isListSave } from '../armyforge/list';
import { normalizeBook } from '../armyforge/book';
import type { CatalogBook } from './types';
import { uid } from './factory';
import { readState, mendForce } from './loadState';
import { localDate } from './date';

const FORCE_KIND = 'opr-crusade-force';
const BACKUP_KIND = 'opr-crusade-backup';
const CAMPAIGN_KIND = 'opr-crusade-campaign';

export const downloadJson = (filename: string, data: unknown) => downloadText(filename, JSON.stringify(data, null, 2));

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'force';

export function exportForce(f: Force) {
  downloadJson(`${slug(f.name)}.force.json`, { kind: FORCE_KIND, version: 1, exportedAt: new Date().toISOString(), force: f });
}

export const backupName = () => `crusade-backup-${localDate()}.json`;
/** A backup file's text, on one line. */
export const exportBackupText = (s: AppState): string => JSON.stringify({ kind: BACKUP_KIND, ...s });

/** The save's own text as a backup file. What can't be read is handed over exactly as it is. */
export function rawBackup(raw: string): string {
  try {
    const { campaignBase: _, ...s } = JSON.parse(raw) as AppState & { campaignBase?: unknown };
    return exportBackupText(s);
  } catch {
    return raw;
  }
}

export function exportBackup(s: AppState) {
  downloadJson(backupName(), { kind: BACKUP_KIND, ...s });
}

export function exportCampaign(c: Campaign) {
  downloadJson('campaign.json', { kind: CAMPAIGN_KIND, version: 1, exportedAt: new Date().toISOString(), campaign: c });
}

export type Imported =
  /** `lost`: what in the file was damaged and is left out. */
  | { kind: 'force'; force: Force; lost?: string[] }
  | { kind: 'backup'; state: AppState; lost?: string[] }
  | { kind: 'book'; book: CatalogBook }
  | { kind: 'campaign'; campaign: Campaign }
  | { kind: 'coreRules'; rules: RuleText[] }
  | { kind: 'armyList'; raw: any };

/** Detect what a dropped JSON file is: a force, a full backup, or a raw Army Forge army book. */
export function interpretJson(data: any): Imported {
  if (data?.kind === FORCE_KIND) {
    const got = Array.isArray(data.force?.units) ? mendForce(data.force) : null;
    if (!got) throw new Error('This force file is damaged or incomplete. Export it again.');
    return { kind: 'force', force: got.force, ...(got.lost.length ? { lost: got.lost } : {}) };
  }
  if (data?.kind === CAMPAIGN_KIND && Array.isArray(data.campaign?.sectors)) return { kind: 'campaign', campaign: data.campaign };
  if (data?.kind === BACKUP_KIND && Array.isArray(data.forces)) {
    const { kind: _k, ...saved } = data;
    const { state, lost } = readState(saved);
    return { kind: 'backup', state: state!, ...(lost.length ? { lost } : {}) };
  }
  if (Array.isArray(data?.units) && Array.isArray(data?.upgradePackages)) return { kind: 'book', book: normalizeBook(data) };
  if (Array.isArray(data?.rules) && Array.isArray(data?.traits) && !data.units) return { kind: 'coreRules', rules: normalizeCoreRules(data) };
  if (isListSave(data)) return { kind: 'armyList', raw: data };
  throw new Error('Unrecognized file. Expected a .force.json, campaign.json, backup, or an Army Forge book, list or core rules file.');
}

/** Army Forge's common rules file (`/api/rules/common/2`). Its official campaign traits are skipped: the house tables cover those. */
export function normalizeCoreRules(data: any): RuleText[] {
  return data.rules
    .filter((r: any) => typeof r?.name === 'string' && typeof r?.description === 'string' && !/REMOVE/.test(r.name))
    .map((r: any) => ({ name: r.name.trim(), desc: r.description.trim() }));
}

export async function readJsonFile(file: File): Promise<Imported> {
  const text = await file.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${file.name} is not valid JSON.`);
  }
  return interpretJson(data);
}

/** Give an imported force fresh ids if one with the same id already exists (keeps both copies). */
export function asCopy(f: Force): Force {
  const ids = new Map(f.units.map((u) => [u.id, uid()]));
  const id = (old: string) => ids.get(old) ?? old;
  const used = f.nexus?.usedUnits;
  return {
    ...f,
    id: uid(),
    owner: undefined,
    name: `${f.name} (copy)`,
    units: f.units.map((u) => ({ ...u, id: id(u.id) })),
    // Battle lists and the units used or busy this round name units by id: point them at the copy's units.
    lists: f.lists?.map((l) => ({
      ...l,
      unitIds: l.unitIds.map(id),
      joins: Object.fromEntries(Object.entries(l.joins).map(([hero, to]) => [id(hero), id(to)])),
    })),
    nexus: f.nexus && {
      ...f.nexus,
      usedUnits: used && { ...used, ids: used.ids.map(id) },
      tasks: f.nexus.tasks && { ...f.nexus.tasks, units: Object.fromEntries(Object.entries(f.nexus.tasks.units).map(([u, t]) => [id(u), t])) },
    },
  };
}

/** The page's own colour, so the clear parts of a picture blend in. */
const pageColour = () => getComputedStyle(document.documentElement).getPropertyValue('--panel').trim() || '#ffffff';

export function readImageAsDataUrl(file: File, maxSize = 512): Promise<string> {
  // Downscale so pictures don't blow the localStorage quota.
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext('2d')!;
      // A JPEG can't be see-through: without this, the clear parts of a picture turn black.
      ctx.fillStyle = pageColour();
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.85));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error('That picture could not be read. Try a JPG or PNG.'));
    img.src = URL.createObjectURL(file);
  });
}
