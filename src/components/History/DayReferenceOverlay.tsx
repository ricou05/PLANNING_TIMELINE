import React from 'react';
import { History } from 'lucide-react';
import { OverlayEntry } from '../../utils/history/dayOverlay';
import { formatHours } from '../../utils/timeUtils';

/** Hauteur d'une ligne de la frise quand le N-1 est affiché : une bande de
 *  texte s'ajoute sous les créneaux pour que les deux horaires restent lisibles */
export const N1_ROW_HEIGHT = 48;

interface DayReferenceToggleProps {
  active: boolean;
  onToggle: () => void;
  /** Jour N-1 superposé, ex. « sam. 27 déc. 2025 » */
  dateLabel: string;
  /** Semaine de référence, ex. « S52 2025 » */
  weekLabel: string;
}

/** Bouton « N-1 » de la frise du jour */
export const DayReferenceToggle: React.FC<DayReferenceToggleProps> = ({ active, onToggle, dateLabel, weekLabel }) => (
  <button
    onClick={onToggle}
    aria-pressed={active}
    title={
      active
        ? 'Masquer les horaires de l’an passé'
        : `Superposer les horaires de l’an passé (${dateLabel}, ${weekLabel}) sans modifier le planning`
    }
    className={`flex items-center gap-2 px-4 py-2 font-medium rounded-lg border shadow-sm transition-all duration-150 ${
      active
        ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700'
        : 'bg-white border-gray-300 text-indigo-700 hover:bg-indigo-50'
    }`}
  >
    <History className="w-4 h-4" />
    N-1
    <span className="font-normal text-sm">{dateLabel}</span>
  </button>
);

interface DayReferenceOverlayProps {
  entry: OverlayEntry;
  /** Position horizontale d'une heure dans la frise, en pixels */
  positionOf: (time: string) => number;
  /** Prénom N-1 à rappeler (différent de celui du salarié de la ligne) */
  showName: boolean;
}

/**
 * Horaires N-1 en transparence par-dessus la ligne d'un salarié. Ne capte pas
 * la souris : on continue à cliquer, glisser et étirer les créneaux dessous.
 */
export const DayReferenceOverlay: React.FC<DayReferenceOverlayProps> = ({ entry, positionOf, showName }) => {
  const suffix = showName ? ` · ${entry.name}` : '';
  return (
    <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 2 }}>
      {entry.slots.map((slot, i) => {
        const left = positionOf(slot.start);
        const next = entry.slots[i + 1];
        return (
          <React.Fragment key={slot.start}>
            <div
              className="absolute rounded border border-dashed"
              style={{
                left,
                width: positionOf(slot.end) - left,
                top: 1,
                bottom: 1,
                backgroundColor: 'rgba(79, 70, 229, 0.13)',
                borderColor: 'rgba(79, 70, 229, 0.6)',
              }}
            />
            <span
              className="absolute text-[10px] leading-[13px] px-1.5 text-indigo-700 whitespace-nowrap overflow-hidden text-ellipsis"
              style={{ left, bottom: 2, maxWidth: next ? positionOf(next.start) - left : undefined }}
            >
              {slot.text}
              {i === 0 && suffix}
            </span>
          </React.Fragment>
        );
      })}
      {entry.mention && (
        <span
          className="absolute text-[10px] leading-[13px] px-1.5 text-indigo-700 italic whitespace-nowrap"
          style={entry.slots.length > 0 ? { right: 0, bottom: 2 } : { left: 0, bottom: 2 }}
        >
          N-1 : {entry.mention}
          {entry.slots.length === 0 && suffix}
        </span>
      )}
    </div>
  );
};

interface DayReferenceOtherRowsProps {
  others: OverlayEntry[];
  othersOff: OverlayEntry[];
  positionOf: (time: string) => number;
  nameWidth: number;
  timelineWidth: number;
  dailyTotalWidth: number;
  weeklyTotalWidth: number;
}

/** Salariés N-1 non superposés (poste non repris, ou deuxième personne sur un
 *  même poste ce jour-là) : lignes grisées sous les salariés */
export const DayReferenceOtherRows: React.FC<DayReferenceOtherRowsProps> = ({
  others,
  othersOff,
  positionOf,
  nameWidth,
  timelineWidth,
  dailyTotalWidth,
  weeklyTotalWidth,
}) => {
  if (others.length === 0 && othersOff.length === 0) return null;
  return (
    <div className="bg-gray-50 text-gray-500">
      <div className="px-2 py-1 text-[11px] font-semibold text-indigo-700 border-b border-gray-200">
        N-1 : autres salariés présents ce jour-là l'an passé
      </div>
      {others.map((entry, i) => (
        <div key={`${entry.name}-${i}`} className="flex border-b border-gray-200 h-7">
          <div
            className="flex-shrink-0 border-r border-gray-200 px-2 flex items-center text-xs italic truncate"
            style={{ width: nameWidth }}
          >
            {entry.name}
          </div>
          <div className="relative flex-shrink-0" style={{ width: timelineWidth }}>
            {entry.slots.map((slot) => (
              <div
                key={slot.start}
                className="absolute top-1 bottom-1 rounded border border-dashed border-gray-400 bg-gray-200/60 px-1.5 text-[10px] leading-[18px] whitespace-nowrap overflow-hidden"
                style={{ left: positionOf(slot.start), width: positionOf(slot.end) - positionOf(slot.start) }}
                title={slot.text}
              >
                {slot.text}
              </div>
            ))}
            {entry.mention && (
              <span
                className={`absolute top-0 text-[10px] leading-7 px-1.5 italic ${entry.slots.length > 0 ? 'right-0' : 'left-0'}`}
              >
                {entry.mention}
              </span>
            )}
          </div>
          <div
            className="flex-shrink-0 border-l border-gray-200 flex items-center justify-center text-xs"
            style={{ width: dailyTotalWidth }}
          >
            {formatHours(entry.hours)}
          </div>
          <div className="flex-shrink-0 border-l border-gray-200" style={{ width: weeklyTotalWidth }} />
        </div>
      ))}
      {othersOff.length > 0 && (
        <div className="px-2 py-1 text-[11px] border-b border-gray-200">
          Repos et absences N-1 : {othersOff.map((e) => `${e.name} (${e.mention})`).join(', ')}
        </div>
      )}
    </div>
  );
};
