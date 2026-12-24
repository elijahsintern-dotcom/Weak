import { db, getSettings, updateSettings, type WeakDB } from '../db/db';
import type { Dims, VariantMerge } from '../db/types';
import { cleanDims, dimsDiffCount, resolveVariant } from '../db/variants';

export const sameDims = (a: Dims, b: Dims) => dimsDiffCount(a, b) === 0;

/** Where these variations are filed after every merge so far. */
export function mergedDims(exerciseId: string, dims: Dims, merges: VariantMerge[]): Dims {
  return merges.reduce((cur, m) => (m.exerciseId === exerciseId && sameDims(cur, m.from) ? m.to : cur), dims);
}

/**
 * Files everything logged under one set of variations under another, at every gym.
 * Each workout keeps its own gym. Templates using the old variations are updated too.
 */
export async function mergeVariants(
  opts: VariantMerge,
  d: WeakDB = db,
): Promise<{ workouts: number; templates: number }> {
  if (sameDims(opts.from, opts.to)) return { workouts: 0, templates: 0 };
  return d.transaction('rw', [d.exercises, d.variants, d.sessionExercises, d.sets, d.templateItems, d.settings], async () => {
    const ex = await d.exercises.get(opts.exerciseId);
    if (!ex) return { workouts: 0, templates: 0 };
    const to = cleanDims(opts.to, ex.dims);
    const sessions = new Set<string>();
    const old = (await d.variants.where('exerciseId').equals(ex.id).toArray()).filter((v) => sameDims(v.dims, opts.from));
    for (const v of old) {
      const target = await resolveVariant(ex, v.gymId, to, d);
      if (target.id === v.id) continue;
      (await d.sessionExercises.where('variantId').equals(v.id).toArray()).forEach((s) => sessions.add(s.sessionId));
      await d.sessionExercises.where('variantId').equals(v.id).modify({ variantId: target.id });
      await d.sets.where('variantId').equals(v.id).modify({ variantId: target.id });
      await d.variants.delete(v.id);
    }
    const items = (await d.templateItems.toArray()).filter((i) => i.exerciseId === ex.id && sameDims(i.dims, opts.from));
    for (const i of items) await d.templateItems.update(i.id, { dims: to });
    const { merges = [] } = await getSettings(d);
    await updateSettings({ merges: [...merges, { exerciseId: ex.id, from: opts.from, to }] }, d);
    return { workouts: sessions.size, templates: new Set(items.map((i) => i.templateId)).size };
  });
}
