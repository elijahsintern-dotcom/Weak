import type { Dims, TemplateItem } from '../db/types';
import { dimsDiffCount, dimsLabel } from '../db/variants';

/** One exercise as it was actually done, in workout order. */
export interface DoneExercise {
  id: string;
  exerciseId: string;
  name: string;
  dims: Dims;
  sets: number;
  supersetGroup: string | null;
  restS: number | null;
  logLR: boolean;
  templateItemId: string | null;
}

export interface TemplateChange {
  id: string;
  label: string;
  /** Ticked by default. Cutting a workout short shouldn't shrink the template, so those start unticked. */
  on: boolean;
}

/** Done exercises paired with their template item. Each item is used at most once. */
function matchItems(items: TemplateItem[], done: DoneExercise[]) {
  const byItem = new Map<string, DoneExercise>();
  const added: DoneExercise[] = [];
  for (const x of done) {
    if (x.templateItemId && items.some((i) => i.id === x.templateItemId) && !byItem.has(x.templateItemId)) byItem.set(x.templateItemId, x);
    else added.push(x);
  }
  return { byItem, added };
}

export function diffTemplate(items: TemplateItem[], done: DoneExercise[], nameOf: (exerciseId: string) => string): TemplateChange[] {
  const tpl = [...items].sort((a, b) => a.order - b.order);
  const { byItem, added } = matchItems(tpl, done);
  const out: TemplateChange[] = [];
  for (const x of added) out.push({ id: `add:${x.id}`, label: `Add ${x.name} (${dimsLabel(x.dims)})`, on: true });
  for (const it of tpl) {
    const x = byItem.get(it.id);
    if (!x) {
      out.push({ id: `remove:${it.id}`, label: `Remove ${nameOf(it.exerciseId)} (skipped)`, on: false });
      continue;
    }
    if (dimsDiffCount(it.dims, x.dims)) out.push({ id: `variant:${it.id}`, label: `${x.name}: ${dimsLabel(it.dims)} → ${dimsLabel(x.dims)}`, on: true });
    if (x.sets && x.sets !== it.targetSets) out.push({ id: `sets:${it.id}`, label: `${x.name}: ${it.targetSets} → ${x.sets} sets`, on: x.sets > it.targetSets });
    if (x.restS !== it.restS) out.push({ id: `rest:${it.id}`, label: `${x.name}: rest ${x.restS == null ? 'default' : `${x.restS} s`}`, on: true });
    if (x.logLR !== it.logLR) out.push({ id: `lr:${it.id}`, label: `${x.name}: ${x.logLR ? 'log left and right separately' : 'log reps together'}`, on: true });
  }
  const tplOrder = tpl.filter((i) => byItem.has(i.id)).map((i) => i.id);
  const doneOrder = done.filter((x) => byItem.get(x.templateItemId ?? '') === x).map((x) => x.templateItemId);
  if (tplOrder.join() !== doneOrder.join()) out.push({ id: 'order', label: 'Use the new exercise order', on: true });

  const mates = <T extends { supersetGroup: string | null }>(list: T[], x: T, key: (t: T) => string) =>
    x.supersetGroup ? list.filter((y) => y !== x && y.supersetGroup === x.supersetGroup).map(key).sort().join() : '';
  const used = tpl.filter((i) => byItem.has(i.id));
  if (used.some((i) => mates(used, i, (y) => y.id) !== mates(done, byItem.get(i.id)!, (y) => (byItem.get(y.templateItemId ?? '') === y ? y.templateItemId! : y.id)))) {
    out.push({ id: 'superset', label: 'Use the new supersets', on: true });
  }
  return out;
}

/** The template's items after applying the ticked changes. */
export function applyTemplateChanges(items: TemplateItem[], done: DoneExercise[], picked: Set<string>, templateId: string, newId: () => string): TemplateItem[] {
  const tpl = [...items].sort((a, b) => a.order - b.order);
  const { byItem, added } = matchItems(tpl, done);
  const itemOf = new Map<string, TemplateItem>();
  for (const it of tpl) {
    if (picked.has(`remove:${it.id}`)) continue;
    const x = byItem.get(it.id);
    const next = { ...it };
    if (x && picked.has(`variant:${it.id}`)) next.dims = x.dims;
    if (x && picked.has(`sets:${it.id}`)) next.targetSets = x.sets;
    if (x && picked.has(`rest:${it.id}`)) next.restS = x.restS;
    if (x && picked.has(`lr:${it.id}`)) next.logLR = x.logLR;
    if (x && picked.has('superset')) next.supersetGroup = x.supersetGroup;
    itemOf.set(it.id, next);
  }
  const keep = tpl.flatMap((i) => itemOf.get(i.id) ?? []);
  const news = new Map(added.filter((x) => picked.has(`add:${x.id}`)).map((x) => [x.id, itemFromDone(x, templateId, newId())]));

  let list: TemplateItem[];
  if (picked.has('order')) {
    list = done.flatMap((x) => (byItem.get(x.templateItemId ?? '') === x ? itemOf.get(x.templateItemId!) : news.get(x.id)) ?? []);
    // Skipped exercises stay next to the exercise they followed.
    keep.forEach((it, i) => {
      if (list.includes(it)) return;
      const at = i ? list.indexOf(keep[i - 1]) + 1 : 0;
      list.splice(at, 0, it);
    });
  } else list = [...keep, ...news.values()];

  const size = new Map<string, number>();
  for (const i of list) if (i.supersetGroup) size.set(i.supersetGroup, (size.get(i.supersetGroup) ?? 0) + 1);
  return list.map((i, order) => ({ ...i, order, supersetGroup: i.supersetGroup && size.get(i.supersetGroup)! > 1 ? i.supersetGroup : null }));
}

export function itemFromDone(x: DoneExercise, templateId: string, id: string): TemplateItem {
  return {
    id,
    templateId,
    exerciseId: x.exerciseId,
    dims: x.dims,
    order: 0,
    supersetGroup: x.supersetGroup,
    targetSets: x.sets || 3,
    repMin: 8,
    repMax: 12,
    targetRir: null,
    restS: x.restS,
    doubleProgression: true,
    logLR: x.logLR,
  };
}
