// Superposition N-1 sur la frise d'un jour : horaires réalisés le même jour de
// la semaine de référence, rangés sur la ligne du salarié qui reprend le poste
// (table des correspondances). Lecture seule : rien n'est écrit dans le planning.
import { Employee } from '../../types';
import { clampTime } from '../timeUtils';
import { HistoryDay, HistoryEntry } from './types';
import { Correspondences, canonicalName, resolveSuccessor } from './correspondences';

export interface OverlaySlot {
  /** Bornes ramenées dans la journée affichée, pour placer le bloc */
  start: string;
  end: string;
  /** Horaire réel de l'an passé, « 08:30 - 12:00 » */
  text: string;
}

export interface OverlayEntry {
  /** Prénom N-1 (corrigé par la table) */
  name: string;
  slots: OverlaySlot[];
  /** Repos, Congés, Maladie… ou heures sans horaires connus */
  mention: string | null;
  hours: number;
}

export interface DayOverlay {
  /** Une journée N-1 par salarié du planning */
  byEmployee: Record<number, OverlayEntry>;
  /** Journées travaillées N-1 non superposées (poste non repris, ou deuxième personne sur le poste) */
  others: OverlayEntry[];
  /** Repos et absences N-1 non superposés */
  othersOff: OverlayEntry[];
}

const toSlot = (slot: string | null): OverlaySlot[] => {
  if (!slot) return [];
  const [realStart, realEnd] = slot.split('-');
  const start = clampTime(realStart);
  const end = clampTime(realEnd);
  return start < end ? [{ start, end, text: `${realStart} - ${realEnd}` }] : [];
};

const toOverlayEntry = (entry: HistoryEntry, c: Correspondences): OverlayEntry => {
  const slots = [...toSlot(entry.morning), ...toSlot(entry.afternoon)];
  return {
    name: canonicalName(entry.name, c),
    slots,
    mention: entry.label ?? (slots.length === 0 && entry.hours > 0 ? 'horaires non précisés' : null),
    hours: entry.hours,
  };
};

export function buildDayOverlay(day: HistoryDay, c: Correspondences, employees: Employee[]): DayOverlay {
  const byEmployee: Record<number, OverlayEntry> = {};
  const unplaced: OverlayEntry[] = [];

  day.entries.forEach((raw) => {
    const entry = toOverlayEntry(raw, c);
    if (entry.slots.length === 0 && !entry.mention) return;
    const successor = resolveSuccessor(raw.name, c, employees).employee;
    if (!successor) {
      unplaced.push(entry);
      return;
    }
    // Deux personnes N-1 sur le même poste ce jour-là : on superpose celle qui
    // a fait le plus d'heures (comme « Reprendre les horaires N-1 »), l'autre
    // reste visible sous le planning
    const current = byEmployee[successor.id];
    if (!current) {
      byEmployee[successor.id] = entry;
    } else if (entry.hours > current.hours) {
      byEmployee[successor.id] = entry;
      unplaced.push(current);
    } else {
      unplaced.push(entry);
    }
  });

  const worked = (e: OverlayEntry) => e.slots.length > 0 || e.hours > 0;
  return { byEmployee, others: unplaced.filter(worked), othersOff: unplaced.filter((e) => !worked(e)) };
}
