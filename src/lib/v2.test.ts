import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { updateSettings, WeakDB } from '../db/db';
import type { Exercise, SetRow, TemplateItem } from '../db/types';
import { resolveVariant, siblingWithHistory } from '../db/variants';
import { buildFullExport, restoreExport, type FullExport } from './exportData';
import { mergeVariants } from './mergeVariants';
import { computePRs, weeksBefore } from './metrics';
import { applyTemplateChanges, diffTemplate, type DoneExercise } from './templateDiff';

const ex: Exercise = { id: 'bench', name: 'Bench', category: 'compound', equipment: 'barbell', primary: ['chest'], secondary: [], dims: ['benchAngle'], loadType: 'external', isCustom: false, createdAt: '' };
const set = (p: Partial<SetRow>): SetRow => ({
  id: '', sessionId: '', sessionExerciseId: '', variantId: '', setIndex: 0, setType: 'working', parentSetId: null, loadKg: 50, reps: 8,
  repsLeft: null, repsRight: null, rir: null, restS: null, completedAt: null, done: true, notes: '', ...p,
});
const item = (id: string, order: number, p: Partial<TemplateItem> = {}): TemplateItem => ({
  id, templateId: 't', exerciseId: id, dims: {}, order, supersetGroup: null, targetSets: 3, repMin: 8, repMax: 12, targetRir: null, restS: null, doubleProgression: true, logLR: false, ...p,
});

let n = 0;
let d: WeakDB;
beforeEach(() => {
  d = new WeakDB(`test-${n++}`);
});

async function log(id: string, gymId: string, dims: object) {
  const v = await resolveVariant(ex, gymId, dims, d);
  await d.sessions.add({ id, templateId: null, name: '', gymId, startedAt: `2026-01-${id}T10:00:00+08:00`, endedAt: `2026-01-${id}T11:00:00+08:00`, bodyweightKg: null, notes: '', source: 'app' });
  await d.sessionExercises.add({ id: `se${id}`, sessionId: id, variantId: v.id, order: 0, supersetGroup: null, notes: '', restS: null, logLR: false, templateItemId: null });
  await d.sets.add(set({ id: `s${id}`, sessionId: id, sessionExerciseId: `se${id}`, variantId: v.id }));
  return v;
}

describe('mergeVariants', () => {
  it('moves sets at every gym, keeps gyms apart, updates templates and drops the old variants', async () => {
    await d.exercises.add(ex);
    const flatA = await log('01', 'A', { benchAngle: 'Flat' });
    await log('02', 'A', {});
    await log('03', 'B', {});
    const incline = await log('04', 'A', { benchAngle: 'Incline' });
    await d.templateItems.add(item('bench', 0));
    expect(await mergeVariants({ exerciseId: 'bench', from: {}, to: { benchAngle: 'Flat' } }, d)).toEqual({ workouts: 2, templates: 1 });
    expect((await d.sets.get('s02'))!.variantId).toBe(flatA.id);
    expect((await d.sessionExercises.get('se02'))!.variantId).toBe(flatA.id);
    const b = await d.variants.get((await d.sets.get('s03'))!.variantId);
    expect([b!.gymId, b!.dims]).toEqual(['B', { benchAngle: 'Flat' }]);
    expect((await d.sets.get('s04'))!.variantId).toBe(incline.id);
    expect(await d.sets.count()).toBe(4);
    expect(await d.variants.count()).toBe(3);
    expect((await d.templateItems.get('bench'))!.dims).toEqual({ benchAngle: 'Flat' });
  });
});

describe('siblingWithHistory', () => {
  it('offers the most trained variant at the same gym', async () => {
    await d.exercises.add(ex);
    await log('01', 'A', { benchAngle: 'Flat' });
    await log('02', 'A', { benchAngle: 'Flat' });
    await log('03', 'A', { benchAngle: 'Incline' });
    const here = await resolveVariant(ex, 'A', {}, d);
    expect(await siblingWithHistory(here, d)).toMatchObject({ variant: { dims: { benchAngle: 'Flat' } }, workouts: 2 });
    expect(await siblingWithHistory(await resolveVariant(ex, 'B', {}, d), d)).toBeNull();
  });
});

describe('merging an older backup', () => {
  it('takes its gym corrections without undoing variant merges, settings or newer templates', async () => {
    await d.exercises.add(ex);
    await log('01', 'A', { benchAngle: 'Flat' });
    await log('02', 'A', {});
    const tpl = { id: 't', folderId: null, name: 'Push', notes: '', order: 0, archived: false, createdAt: '', updatedAt: '2026-01-01T00:00:00+08:00' };
    await d.templates.add(tpl);
    await d.templateItems.add(item('bench', 0));
    const backup = await buildFullExport(d);
    // The corrected backup: workout 02 was really at gym B.
    const other = new WeakDB(`other-${n}`);
    await restoreExport(backup, 'replace', other);
    const b = await resolveVariant(ex, 'B', {}, other);
    await other.sessions.update('02', { gymId: 'B' });
    await other.sets.update('s02', { variantId: b.id });
    await other.sessionExercises.update('se02', { variantId: b.id });
    const corrected = await buildFullExport(other);

    await mergeVariants({ exerciseId: 'bench', from: {}, to: { benchAngle: 'Flat' } }, d);
    await updateSettings({ defaultRestS: 200 }, d);
    const phoneB = await log('03', 'B', { benchAngle: 'Flat' }); // same variant, different id
    await restoreExport(corrected, 'merge', d);

    expect((await d.sessions.get('02'))!.gymId).toBe('B');
    expect((await d.sets.get('s02'))!.variantId).toBe(phoneB.id);
    expect((await d.sessionExercises.get('se02'))!.variantId).toBe(phoneB.id);
    expect((await d.variants.toArray()).every((v) => v.dims.benchAngle === 'Flat')).toBe(true);
    expect((await d.templateItems.get('bench'))!.dims).toEqual({ benchAngle: 'Flat' });
    expect((await d.settings.get('settings'))!.defaultRestS).toBe(200);
    expect(await d.sessions.count()).toBe(3);
  });
});

describe('v0.1 data', () => {
  const settings = { id: 'settings', defaultRestS: 120, exportReminderDays: 7, lastExportAt: null, lastGymId: null };
  const old = [item('a', 0, { restS: 120, doubleProgression: false }), item('b', 1, { restS: 90, doubleProgression: false, repMax: null })];
  const check = async (x: WeakDB) => {
    expect((await x.settings.get('settings'))!.defaultRestS).toBe(180);
    expect(await x.templateItems.get('a')).toMatchObject({ restS: null, doubleProgression: true });
    expect(await x.templateItems.get('b')).toMatchObject({ restS: 90, doubleProgression: false });
  };
  it('is upgraded in place', async () => {
    const v1 = new Dexie(d.name);
    v1.version(1).stores({ settings: 'id', templateItems: 'id, templateId' });
    await v1.table('settings').add(settings);
    await v1.table('templateItems').bulkAdd(old);
    v1.close();
    await check(d);
  });
  it('is upgraded when an old backup is restored', async () => {
    await restoreExport({ schema_version: 1, app_version: '0.1.0', exported_at: '', tables: { settings: [settings], templateItems: old } } as unknown as FullExport, 'replace', d);
    await check(d);
  });
});

describe('template changes', () => {
  const done = (id: string, p: Partial<DoneExercise> = {}): DoneExercise => ({ id: `se-${id}`, exerciseId: id, name: id, dims: {}, sets: 3, supersetGroup: null, restS: null, logLR: false, templateItemId: id, ...p });
  const tpl = [item('a', 0), item('b', 1), item('c', 2)];
  const apply = (dn: DoneExercise[], pick?: string[]) => {
    const picked = new Set(pick ?? diffTemplate(tpl, dn, (x) => x).filter((c) => c.on).map((c) => c.id));
    return applyTemplateChanges(tpl, dn, picked, 't', () => 'new');
  };
  it('finds nothing when the workout followed the template', () => {
    expect(diffTemplate(tpl, [done('a'), done('b'), done('c')], (x) => x)).toEqual([]);
  });
  it('keeps skipped exercises and set counts by default', () => {
    expect(apply([done('a', { sets: 2 }), done('c')])).toEqual(tpl);
    expect(apply([done('a'), done('c')], ['remove:b']).map((i) => i.id)).toEqual(['a', 'c']);
  });
  it('applies a new order with skipped exercises left in place', () => {
    const out = apply([done('c'), done('x', { templateItemId: null }), done('a', { sets: 4 })]);
    expect(out.map((i) => [i.exerciseId, i.order, i.targetSets])).toEqual([['c', 0, 3], ['x', 1, 3], ['a', 2, 4], ['b', 3, 3]]);
  });
  it('saves supersets', () => {
    const out = apply([done('a', { supersetGroup: 'g' }), done('b', { supersetGroup: 'g' }), done('c')]);
    expect(out.map((i) => i.supersetGroup)).toEqual(['g', 'g', null]);
  });
});

describe('progress', () => {
  it('counts blank pull-up weight as bodyweight for rep PRs', () => {
    const s = (id: string, reps: number, loadKg: number | null) => ({ sessionId: id, date: id, sets: [set({ reps, loadKg })] });
    expect(computePRs([s('1', 8, 0), s('2', 9, null)], 'v', 'bodyweight', new Map()).map((p) => p.detail)).toEqual(['Rep PR: BW × 9']);
  });
  it('includes weeks off, but not weeks before training began', () => {
    expect(weeksBefore('2026-11-30', '2026-02-02')).toEqual(['2026-11-23', '2026-11-16', '2026-11-09', '2026-11-02']);
    expect(weeksBefore('2026-02-16', '2026-02-02')).toEqual(['2026-02-09', '2026-02-02']);
  });
});
