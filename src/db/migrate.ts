import type { Settings, TemplateItem } from './types';

/*
 * v0.1 to v0.2 (schema 1 to 2). Used for the database on the phone and for restoring older backups.
 * v0.1 stamped its 120 s default on every template exercise; clearing it lets them follow the setting.
 */
export function migrateSettingsV2(s: Settings): void {
  if (s.defaultRestS === 120) s.defaultRestS = 180;
}

export function migrateTemplateItemV2(i: TemplateItem): void {
  if (i.restS === 120) i.restS = null;
  if (i.repMax != null) i.doubleProgression = true;
}
