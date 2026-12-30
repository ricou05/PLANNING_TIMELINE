import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { Calendar, FileSpreadsheet, Download, Plus, ChevronDown, ChevronLeft, ChevronRight, LayoutGrid, Undo2, Redo2, CopyPlus } from 'lucide-react';
import WeeklySchedule from './components/WeeklySchedule';
import WeeklyGridView from './components/WeeklyGridView';
import WeeklyVisualView from './components/WeeklyVisualView';
import TimelineView from './components/TimelineView';
import ExcelView from './components/ExcelView';
import ReferencePanel from './components/History/ReferencePanel';
import ReferenceRows from './components/History/ReferenceRows';
import { useReferenceWeek } from './hooks/useReferenceWeek';
import { useCorrespondences } from './hooks/useCorrespondences';
import CorrespondencesDialog from './components/History/CorrespondencesDialog';
import { referenceHoursByEmployee } from './utils/history/correspondences';
import { prefillFromReference } from './utils/history/prefill';
import { findLatestSaveForWeek } from './utils/firebase/schedules';
import FileMenu from './components/FileMenu/FileMenu';
import DisplaySettingsMenu, { DisplaySettings, DEFAULT_DISPLAY_SETTINGS } from './components/DisplaySettingsMenu';
import CSVImport from './components/CSVImport';
import ColorManagementModal from './components/ColorManagementModal';
import ShiftTemplateModal from './components/ShiftTemplateModal';
import { Employee, Schedule, SavedSchedule, ShiftTemplate, AbsencePeriod } from './types';
import { DayRef, TransferMode } from './utils/planningDrag';
import { getCurrentWeekNumber, getCurrentWeekYear, getWeekDates, getWeeksInYear, formatDate } from './utils/dateUtils';
import { loadEmployeeOrder, saveEmployeeOrder } from './utils/employeeUtils';
import { useManagedColors } from './hooks/useManagedColors';
import { useShiftTemplates } from './hooks/useShiftTemplates';
import { useScheduleAutoSave, loadScheduleAutoSave } from './hooks/useScheduleAutoSave';
import { useUndoRedo } from './hooks/useUndoRedo';
import { useAuth } from './hooks/useAuth';
import { downloadCSV } from './utils/csvExport';

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const WEEK_VIEWS = ['grid', 'weekly', 'visual'] as const;

/** Quantième seul (« 24 ») : le mois est déjà donné par le sélecteur de semaine. */
const dayOfMonth = (date: string): string => date.split('/')[0] ?? date;

const EMPTY_DAY: Schedule = {
  morningStart: '',
  morningEnd: '',
  afternoonStart: '',
  afternoonEnd: '',
};

const weekKeyOf = (year: number, weekNumber: number): string =>
  `${year}-S${String(weekNumber).padStart(2, '0')}`;

const autoSaved = loadScheduleAutoSave();

const CSVExportButton: React.FC<{ onExport: (withColors: boolean) => void }> = ({ onExport }) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 px-4 py-2 bg-teal-600 text-white font-medium rounded-lg hover:bg-teal-700 active:bg-teal-800 shadow-sm transition-all duration-150"
      >
        <Download className="w-5 h-5" />
        <span>Exporter CSV</span>
        <ChevronDown className={`w-4 h-4 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && (
        <div className="absolute right-0 mt-1 w-56 bg-white rounded-lg shadow-lg border border-gray-200 z-50 overflow-hidden">
          <button
            onClick={() => { onExport(false); setIsOpen(false); }}
            className="w-full px-4 py-3 text-left text-sm text-gray-700 hover:bg-gray-50 transition-colors border-b border-gray-100"
          >
            Sans couleurs
          </button>
          <button
            onClick={() => { onExport(true); setIsOpen(false); }}
            className="w-full px-4 py-3 text-left text-sm text-gray-700 hover:bg-gray-50 transition-colors"
          >
            Avec couleurs
          </button>
        </div>
      )}
    </div>
  );
};

function App() {
  const { schedules, setSchedules, resetSchedules, undo, redo, canUndo, canRedo } = useUndoRedo(autoSaved?.schedules || {});
  const [activeTab, setActiveTab] = useState<'grid' | 'weekly' | 'excel' | string>('grid');
  const [weekNumber, setWeekNumber] = useState(autoSaved?.weekNumber || getCurrentWeekNumber());
  const [year, setYear] = useState(autoSaved?.year || getCurrentWeekYear());
  // Plannings des autres semaines (la semaine affichée vit dans `schedules`)
  const weeksRef = useRef<Record<string, Record<string, Schedule>>>(autoSaved?.weeks || {});
  // Liste des salariés de chaque semaine (noms, ordre) : chaque semaine a la
  // sienne, comme ses horaires. La semaine affichée vit dans `employees`.
  const weekEmployeesRef = useRef<Record<string, Employee[]>>(autoSaved?.weekEmployees || {});
  const [employeeCount, setEmployeeCount] = useState(autoSaved?.employees?.length || 10);
  const [employees, setEmployees] = useState<Employee[]>(() => {
    if (autoSaved?.employees?.length) return autoSaved.employees;
    const initialEmployees = Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      name: `Employe ${index + 1}`,
    }));
    return loadEmployeeOrder(initialEmployees);
  });
  const { managedColors, saveColors, autoSaveColors, lastAutoSave } = useManagedColors();
  const [isColorModalOpen, setIsColorModalOpen] = useState(false);
  const [copiedDay, setCopiedDay] = useState<string | null>(null);
  const [copiedDaySchedules, setCopiedDaySchedules] = useState<Record<string, Schedule> | null>(null);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  // Options d'affichage (police, largeur de colonnes) : session uniquement, non persistées
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(DEFAULT_DISPLAY_SETTINGS);
  const { templates, saveTemplates } = useShiftTemplates();
  const weekDates = getWeekDates(weekNumber, year);
  const referenceWeek = useReferenceWeek(weekNumber, year);
  const correspondencesState = useCorrespondences();
  const [showCorrespondences, setShowCorrespondences] = useState(false);
  const weekKey = weekKeyOf(year, weekNumber);

  // Toutes les semaines, y compris celle en cours d'édition (pour l'auto-sauvegarde)
  const allWeeks = useMemo(
    () => ({ ...weeksRef.current, [weekKey]: schedules }),
    [weekKey, schedules]
  );
  // Nombre de fois où la liste propre d'une semaine a été fixée (pour recalculer
  // ce qui part dans l'auto-sauvegarde)
  const [listTick, setListTick] = useState(0);
  // La semaine affichée n'est enregistrée avec sa liste que si cette liste est
  // la sienne (pas une liste provisoire en attente de vérification)
  const allWeekEmployees = useMemo(
    () =>
      weekEmployeesRef.current[weekKey]
        ? { ...weekEmployeesRef.current, [weekKey]: employees }
        : { ...weekEmployeesRef.current },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weekKey, employees, listTick]
  );

  // Semaine sans liste de salariés propre (données d'avant la 1.18.2) pour
  // laquelle une sauvegarde existe : on propose de la recharger
  const [legacyWeek, setLegacyWeek] = useState<{ key: string; save: SavedSchedule } | null>(null);
  const [weekNotice, setWeekNotice] = useState<string | null>(null);


  // Brouillon partagé entre postes : on n'écrit dans le cloud qu'une fois
  // vérifié qu'aucun brouillon plus récent n'attend sur un autre PC, sinon
  // on l'écraserait avant même de l'avoir proposé.
  const { user, isAdmin } = useAuth();
  const [cloudDraftChecked, setCloudDraftChecked] = useState(false);
  const handleCloudDraftChecked = useCallback(() => setCloudDraftChecked(true), []);
  const scheduleAutoSave = useScheduleAutoSave(
    schedules,
    employees,
    weekNumber,
    year,
    allWeeks,
    cloudDraftChecked ? user?.uid ?? null : null,
    allWeekEmployees
  );

  const applyEmployees = useCallback((list: Employee[]) => {
    setEmployees(list);
    setEmployeeCount(list.length);
  }, []);

  // Change de semaine affichée : mémorise la semaine courante (horaires ET
  // salariés) puis charge la nouvelle avec SA liste de salariés
  const switchToWeek = useCallback((newWeek: number, newYear: number) => {
    const oldKey = weekKeyOf(year, weekNumber);
    const newKey = weekKeyOf(newYear, newWeek);
    weeksRef.current = { ...weeksRef.current, [oldKey]: schedules };
    // On ne fige la liste de la semaine quittée que si elle était la sienne
    if (weekEmployeesRef.current[oldKey]) {
      weekEmployeesRef.current = { ...weekEmployeesRef.current, [oldKey]: employees };
    }
    const newSchedules = weeksRef.current[newKey] || {};
    resetSchedules(newSchedules);
    setWeekNumber(newWeek);
    setYear(newYear);
    setLegacyWeek(null);
    setWeekNotice(null);

    // La semaine a sa propre liste : on la reprend. Sinon elle garde
    // provisoirement la liste actuelle (voir l'effet ci-dessous)
    const ownEmployees = weekEmployeesRef.current[newKey];
    if (ownEmployees) applyEmployees(ownEmployees);
  }, [schedules, employees, weekNumber, year, resetSchedules, applyEmployees]);

  // Semaine affichée sans liste de salariés propre (données d'avant la
  // 1.18.2) : si une sauvegarde de cette semaine existe, elle fait foi. Rien
  // en mémoire → on la charge ; sinon on propose de la recharger.
  const schedulesRef = useRef(schedules);
  schedulesRef.current = schedules;
  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  useEffect(() => {
    const key = weekKey;
    if (weekEmployeesRef.current[key]) return;
    let cancelled = false;
    findLatestSaveForWeek(weekNumber, year).then((save) => {
      if (cancelled || weekEmployeesRef.current[key]) return;
      if (!save) {
        // Aucune sauvegarde : la liste actuelle devient celle de la semaine
        weekEmployeesRef.current = { ...weekEmployeesRef.current, [key]: employeesRef.current };
        setListTick((n) => n + 1);
        return;
      }
      if (Object.keys(schedulesRef.current).length === 0) {
        weeksRef.current = { ...weeksRef.current, [key]: save.schedules };
        weekEmployeesRef.current = { ...weekEmployeesRef.current, [key]: save.employees };
        resetSchedules(save.schedules);
        applyEmployees(save.employees);
        setWeekNotice(`Semaine chargée depuis la sauvegarde « ${save.name} ».`);
      } else {
        setLegacyWeek({ key, save });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [weekKey, weekNumber, year, resetSchedules, applyEmployees]);

  // Recharge la semaine affichée depuis sa dernière sauvegarde (horaires + salariés)
  const reloadLegacyWeek = () => {
    if (!legacyWeek || legacyWeek.key !== weekKey) return;
    const { save } = legacyWeek;
    weeksRef.current = { ...weeksRef.current, [weekKey]: save.schedules };
    weekEmployeesRef.current = { ...weekEmployeesRef.current, [weekKey]: save.employees };
    resetSchedules(save.schedules);
    applyEmployees(save.employees);
    setLegacyWeek(null);
    setWeekNotice(`Semaine rechargée depuis la sauvegarde « ${save.name} ».`);
  };

  const keepLegacyWeek = () => {
    weekEmployeesRef.current = { ...weekEmployeesRef.current, [weekKey]: employees };
    setListTick((n) => n + 1);
    setLegacyWeek(null);
  };

  const goToPreviousWeek = () => {
    if (weekNumber > 1) switchToWeek(weekNumber - 1, year);
    else switchToWeek(getWeeksInYear(year - 1), year - 1);
  };

  const goToNextWeek = () => {
    if (weekNumber < getWeeksInYear(year)) switchToWeek(weekNumber + 1, year);
    else switchToWeek(1, year + 1);
  };

  // Copie le planning de la semaine précédente dans la semaine affichée (annulable)
  const duplicatePreviousWeek = () => {
    const prevKey = weekNumber > 1
      ? weekKeyOf(year, weekNumber - 1)
      : weekKeyOf(year - 1, getWeeksInYear(year - 1));
    const prevSchedules = weeksRef.current[prevKey];
    if (!prevSchedules || Object.keys(prevSchedules).length === 0) {
      alert(`Aucune donnée trouvée pour la semaine précédente (${prevKey}).`);
      return;
    }
    if (Object.keys(schedules).length === 0 ||
        window.confirm('Remplacer le planning de cette semaine par celui de la semaine précédente ?')) {
      setSchedules({ ...prevSchedules });
      // Les horaires vont avec les salariés de la semaine copiée
      const prevEmployees = weekEmployeesRef.current[prevKey];
      if (prevEmployees) {
        weekEmployeesRef.current = { ...weekEmployeesRef.current, [weekKey]: prevEmployees };
        applyEmployees(prevEmployees);
      }
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undo, redo]);

  const handleYearChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10);
    if (value >= 1970 && value <= 2100) {
      switchToWeek(Math.min(weekNumber, getWeeksInYear(value)), value);
    }
  };

  const handleWeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10);
    if (value >= 1 && value <= getWeeksInYear(year)) {
      switchToWeek(value, year);
    }
  };

  const handleEmployeeCountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value, 10);
    if (value >= 1 && value <= 100) {
      setEmployeeCount(value);
      setEmployees(prev => {
        if (value <= prev.length) {
          return prev.slice(0, value);
        }
        const maxId = prev.reduce((max, emp) => Math.max(max, emp.id), 0);
        const added = Array.from({ length: value - prev.length }, (_, index) => ({
          id: maxId + index + 1,
          name: `Employe ${maxId + index + 1}`,
        }));
        return [...prev, ...added];
      });
    }
  };

  // Ajoute des salariés nommés (prévus dans la table des correspondances N / N-1)
  const handleAddNamedEmployees = useCallback((names: string[]) => {
    setEmployees(prev => {
      const known = new Set(prev.map(e => e.name.trim().toLowerCase()));
      let maxId = prev.reduce((max, emp) => Math.max(max, emp.id), 0);
      const added = names
        .filter(name => !known.has(name.trim().toLowerCase()))
        .map(name => ({ id: ++maxId, name: name.trim() }));
      if (added.length) setEmployeeCount(prev.length + added.length);
      return [...prev, ...added];
    });
  }, []);

  const handleAddEmployee = () => {
    const maxId = employees.reduce((max, emp) => Math.max(max, emp.id), 0);
    const newEmployee: Employee = {
      id: maxId + 1,
      name: `Employe ${maxId + 1}`,
    };
    setEmployees(prev => [...prev, newEmployee]);
    setEmployeeCount(prev => prev + 1);
  };

  // Applique plusieurs champs d'un coup : une seule entrée dans l'historique undo/redo.
  // Saisir un horaire sur une demi-journée lève l'absence posée sur cette demi-journée.
  const handleSchedulePatch = useCallback((employeeId: number, day: string, patch: Partial<Schedule>) => {
    setSchedules(prev => {
      const merged = { ...prev[`${employeeId}-${day}`], ...patch };
      if ((patch.morningStart || patch.morningEnd) && !('morningAbsence' in patch)) {
        merged.morningAbsence = undefined;
      }
      if ((patch.afternoonStart || patch.afternoonEnd) && !('afternoonAbsence' in patch)) {
        merged.afternoonAbsence = undefined;
      }
      return { ...prev, [`${employeeId}-${day}`]: merged };
    });
  }, [setSchedules]);

  const handleEmployeeNameChange = (id: number, newName: string) => {
    setEmployees(prev => {
      const newEmployees = prev.map(emp =>
        emp.id === id ? { ...emp, name: newName } : emp
      );
      return newEmployees;
    });
  };

  const handleEmployeeReorder = (reorderedEmployees: Employee[]) => {
    setEmployees(reorderedEmployees);
    saveEmployeeOrder(reorderedEmployees);
  };

  const handleEmployeeDelete = (id: number) => {
    if (!window.confirm(`Etes-vous sur de vouloir supprimer cet employe ?`)) {
      return;
    }

    setEmployees(prev => prev.filter(emp => emp.id !== id));

    setSchedules(prev => {
      const newSchedules = { ...prev };
      Object.keys(newSchedules).forEach(key => {
        if (key.startsWith(`${id}-`)) {
          delete newSchedules[key];
        }
      });
      return newSchedules;
    });
  };

  // Import CSV dans la semaine affichée. En mode « remplacer », le fichier
  // devient toute la semaine (salariés et horaires) : aucune case de
  // l'ancien planning ne subsiste. La liste importée devient celle de la semaine.
  const handleCSVImport = (data: { employees: Employee[], schedules: Record<string, Schedule>, replace: boolean }) => {
    applyEmployees(data.employees);
    weekEmployeesRef.current = { ...weekEmployeesRef.current, [weekKey]: data.employees };
    setListTick((n) => n + 1);
    setLegacyWeek(null);
    setSchedules(prev => (data.replace ? { ...data.schedules } : { ...prev, ...data.schedules }));
  };

  const handleToggleRestDay = useCallback((employeeId: number, day: string, isRest: boolean) => {
    setSchedules(prev => {
      const key = `${employeeId}-${day}`;
      if (isRest) {
        return {
          ...prev,
          [key]: {
            morningStart: '',
            morningEnd: '',
            afternoonStart: '',
            afternoonEnd: '',
            morningColor: undefined,
            afternoonColor: undefined,
            isRestDay: true,
          }
        };
      }
      const previous = prev[key];
      return {
        ...prev,
        [key]: {
          morningStart: previous?.morningStart ?? '',
          morningEnd: previous?.morningEnd ?? '',
          afternoonStart: previous?.afternoonStart ?? '',
          afternoonEnd: previous?.afternoonEnd ?? '',
          morningColor: previous?.morningColor,
          afternoonColor: previous?.afternoonColor,
          isRestDay: false,
        }
      };
    });
  }, [setSchedules]);

  // Applique un modèle de créneaux sur une journée (fallbackColor = couleur sélectionnée dans la vue)
  const handleApplyTemplate = useCallback((employeeId: number, day: string, template: ShiftTemplate, fallbackColor: string) => {
    const color = template.color || fallbackColor;
    const hasMorning = template.morningStart && template.morningEnd;
    const hasAfternoon = template.afternoonStart && template.afternoonEnd;
    handleSchedulePatch(employeeId, day, {
      morningStart: template.morningStart,
      morningEnd: template.morningEnd,
      afternoonStart: template.afternoonStart,
      afternoonEnd: template.afternoonEnd,
      morningColor: hasMorning ? color : undefined,
      afternoonColor: hasAfternoon ? color : undefined,
      isRestDay: false,
      absence: undefined,
      morningAbsence: undefined,
      afternoonAbsence: undefined,
    });
  }, [handleSchedulePatch]);

  // Marque (ou retire si label null) une absence sur une journée entière ou une demi-journée
  const handleSetAbsence = useCallback((employeeId: number, day: string, label: string | null, period: AbsencePeriod = 'full') => {
    if (label) {
      if (period === 'morning') {
        handleSchedulePatch(employeeId, day, {
          morningStart: '',
          morningEnd: '',
          morningColor: undefined,
          morningAbsence: label,
          absence: undefined,
          isRestDay: false,
        });
      } else if (period === 'afternoon') {
        handleSchedulePatch(employeeId, day, {
          afternoonStart: '',
          afternoonEnd: '',
          afternoonColor: undefined,
          afternoonAbsence: label,
          absence: undefined,
          isRestDay: false,
        });
      } else {
        handleSchedulePatch(employeeId, day, {
          morningStart: '',
          morningEnd: '',
          afternoonStart: '',
          afternoonEnd: '',
          morningColor: undefined,
          afternoonColor: undefined,
          morningAbsence: undefined,
          afternoonAbsence: undefined,
          isRestDay: false,
          absence: label,
        });
      }
    } else if (period === 'morning') {
      handleSchedulePatch(employeeId, day, { morningAbsence: undefined });
    } else if (period === 'afternoon') {
      handleSchedulePatch(employeeId, day, { afternoonAbsence: undefined });
    } else {
      handleSchedulePatch(employeeId, day, { absence: undefined, morningAbsence: undefined, afternoonAbsence: undefined });
    }
  }, [handleSchedulePatch]);

  // Déplace (ou copie, Ctrl enfoncé) toute une journée d'un salarié vers un autre
  // salarié — ou vers un autre jour. Une seule entrée dans l'historique undo/redo.
  const handleTransferDay = useCallback((source: DayRef, target: DayRef, mode: TransferMode) => {
    setSchedules(prev => {
      const sourceKey = `${source.employeeId}-${source.day}`;
      const targetKey = `${target.employeeId}-${target.day}`;
      if (sourceKey === targetKey) return prev;
      const sourceSchedule = prev[sourceKey];
      if (!sourceSchedule) return prev;

      const next = { ...prev, [targetKey]: { ...sourceSchedule } };
      if (mode === 'move') delete next[sourceKey];
      return next;
    });
  }, [setSchedules]);

  // Déplace (ou copie) une seule demi-journée — utilisé par la vue Timeline, où
  // l'on fait glisser un créneau vers la ligne d'un autre salarié.
  const handleTransferPeriod = useCallback((
    source: DayRef,
    target: DayRef,
    period: 'morning' | 'afternoon',
    values: { start: string; end: string; color?: string },
    mode: TransferMode
  ) => {
    setSchedules(prev => {
      const sourceKey = `${source.employeeId}-${source.day}`;
      const targetKey = `${target.employeeId}-${target.day}`;
      if (sourceKey === targetKey) return prev;

      const periodPatch: Partial<Schedule> = {
        [`${period}Start`]: values.start,
        [`${period}End`]: values.end,
        [`${period}Color`]: values.color,
        [`${period}Absence`]: undefined,
      };
      const next: Record<string, Schedule> = {
        ...prev,
        [targetKey]: {
          ...EMPTY_DAY,
          ...prev[targetKey],
          ...periodPatch,
          // Déposer un créneau lève le repos / l'absence de la journée d'accueil
          isRestDay: false,
          absence: undefined,
        },
      };

      if (mode === 'move' && prev[sourceKey]) {
        next[sourceKey] = {
          ...prev[sourceKey],
          [`${period}Start`]: '',
          [`${period}End`]: '',
          [`${period}Color`]: undefined,
        };
      }
      return next;
    });
  }, [setSchedules]);

  const handleCopyDay = useCallback((day: string) => {
    const daySchedules: Record<string, Schedule> = {};
    employees.forEach(emp => {
      const key = `${emp.id}-${day}`;
      if (schedules[key]) {
        daySchedules[key] = { ...schedules[key] };
      }
    });
    setCopiedDay(day);
    setCopiedDaySchedules(daySchedules);
  }, [employees, schedules]);

  const handlePasteDay = useCallback((targetDay: string) => {
    if (!copiedDay || !copiedDaySchedules) return;
    setSchedules(prev => {
      const updated = { ...prev };
      employees.forEach(emp => {
        const sourceKey = `${emp.id}-${copiedDay}`;
        const targetKey = `${emp.id}-${targetDay}`;
        const source = copiedDaySchedules[sourceKey];
        if (source) {
          updated[targetKey] = { ...source };
        } else {
          delete updated[targetKey];
        }
      });
      return updated;
    });
  }, [copiedDay, copiedDaySchedules, employees, setSchedules]);

  const handleNewSchedule = () => {
    if (window.confirm("Etes-vous sur de vouloir creer un nouveau planning vide ? Toutes les donnees non sauvegardees (toutes semaines confondues) seront perdues.")) {
      weeksRef.current = {};
      const freshEmployees = Array.from({ length: employeeCount }, (_, index) => ({
        id: index + 1,
        name: `Employe ${index + 1}`,
      }));
      weekEmployeesRef.current = {
        [weekKeyOf(getCurrentWeekYear(), getCurrentWeekNumber())]: freshEmployees,
      };
      setListTick((n) => n + 1);
      setLegacyWeek(null);
      resetSchedules({});
      setEmployees(freshEmployees);
      setWeekNumber(getCurrentWeekNumber());
      setYear(getCurrentWeekYear());
    }
  };

  const colorLabelsForSave = managedColors.map(mc => ({ color: mc.id, label: mc.label }));

  const renderContent = () => {
    // Assistant N-1 (semaine de référence de l'an passé) : en-tête au-dessus
    // des vues hebdomadaires, chiffres sous la ligne des totaux
    const { correspondences } = correspondencesState;
    const refWeek = referenceWeek.open ? referenceWeek.refWeek : null;
    const referencePanel = (
      <ReferencePanel
        state={referenceWeek}
        isAdmin={isAdmin}
        employees={employees}
        correspondences={correspondences}
        onOpenCorrespondences={() => setShowCorrespondences(true)}
        onPreviewPrefill={() =>
          refWeek ? prefillFromReference(schedules, refWeek, employees, correspondences) : null
        }
        onApplyPrefill={() => {
          if (!refWeek) return;
          // Annulable par Ctrl+Z (une seule étape d'historique)
          setSchedules((prev) => prefillFromReference(prev, refWeek, employees, correspondences).schedules);
        }}
        onAddEmployees={handleAddNamedEmployees}
      />
    );
    // Heures N-1 du poste de chaque salarié, rappelées sous son total
    const referenceTotals = refWeek ? referenceHoursByEmployee(refWeek, correspondences, employees) : undefined;
    const referenceRows = (labelColSpan: number, borderClass: string) => (
      <ReferenceRows
        state={referenceWeek}
        correspondences={correspondences}
        employees={employees}
        schedules={schedules}
        labelColSpan={labelColSpan}
        borderClass={borderClass}
      />
    );

    if (activeTab === 'grid') {
      return (
        <>
        {referencePanel}
        <WeeklyGridView
          employees={employees}
          days={DAYS}
          dates={weekDates.map(formatDate)}
          schedules={schedules}
          weekNumber={weekNumber}
          year={year}
          managedColors={managedColors}
          onSchedulePatch={handleSchedulePatch}
          onManageColorsClick={() => setIsColorModalOpen(true)}
          onToggleRestDay={handleToggleRestDay}
          copiedDay={copiedDay}
          onCopyDay={handleCopyDay}
          onPasteDay={handlePasteDay}
          shiftTemplates={templates}
          onManageTemplatesClick={() => setIsTemplateModalOpen(true)}
          onApplyTemplate={handleApplyTemplate}
          onSetAbsence={handleSetAbsence}
          onTransferDay={handleTransferDay}
          displaySettings={displaySettings}
          footerRows={referenceRows(1, 'border border-gray-400')}
          referenceTotals={referenceTotals}
        />
        </>
      );
    } else if (activeTab === 'visual') {
      return (
        <>
        {referencePanel}
        <WeeklyVisualView
          employees={employees}
          days={DAYS}
          dates={weekDates.map(formatDate)}
          schedules={schedules}
          weekNumber={weekNumber}
          year={year}
          managedColors={managedColors}
          onSchedulePatch={handleSchedulePatch}
          onManageColorsClick={() => setIsColorModalOpen(true)}
          onToggleRestDay={handleToggleRestDay}
          copiedDay={copiedDay}
          onCopyDay={handleCopyDay}
          onPasteDay={handlePasteDay}
          shiftTemplates={templates}
          onManageTemplatesClick={() => setIsTemplateModalOpen(true)}
          onApplyTemplate={handleApplyTemplate}
          onSetAbsence={handleSetAbsence}
          onTransferDay={handleTransferDay}
          footerRows={referenceRows(1, 'border border-gray-300')}
          referenceTotals={referenceTotals}
        />
        </>
      );
    } else if (activeTab === 'weekly') {
      return (
        <>
        {referencePanel}
        <WeeklySchedule
          employees={employees}
          days={DAYS}
          dates={weekDates.map(formatDate)}
          schedules={schedules}
          weekNumber={weekNumber}
          year={year}
          onSchedulePatch={handleSchedulePatch}
          onEmployeeNameChange={handleEmployeeNameChange}
          onEmployeeReorder={handleEmployeeReorder}
          onEmployeeDelete={handleEmployeeDelete}
          managedColors={managedColors}
          onManageColorsClick={() => setIsColorModalOpen(true)}
          copiedDay={copiedDay}
          onCopyDay={handleCopyDay}
          onPasteDay={handlePasteDay}
          onToggleRestDay={handleToggleRestDay}
          shiftTemplates={templates}
          onManageTemplatesClick={() => setIsTemplateModalOpen(true)}
          onApplyTemplate={handleApplyTemplate}
          onSetAbsence={handleSetAbsence}
          onTransferDay={handleTransferDay}
          footerRows={referenceRows(2, 'border border-gray-300')}
          referenceTotals={referenceTotals}
        />
        </>
      );
    } else if (activeTab === 'excel') {
      return (
        <ExcelView
          employees={employees}
          days={DAYS}
          dates={weekDates.map(formatDate)}
          schedules={schedules}
          weekNumber={weekNumber}
          year={year}
          onEmployeeNameChange={handleEmployeeNameChange}
          onEmployeeDelete={handleEmployeeDelete}
        />
      );
    } else {
      return (
        <TimelineView
          employees={employees}
          day={activeTab}
          schedules={schedules}
          onSchedulePatch={handleSchedulePatch}
          onEmployeeNameChange={handleEmployeeNameChange}
          onEmployeeReorder={handleEmployeeReorder}
          onEmployeeDelete={handleEmployeeDelete}
          managedColors={managedColors}
          onManageColorsClick={() => setIsColorModalOpen(true)}
          onToggleRestDay={handleToggleRestDay}
          weekNumber={weekNumber}
          year={year}
          dates={weekDates.map(formatDate)}
          shiftTemplates={templates}
          onManageTemplatesClick={() => setIsTemplateModalOpen(true)}
          onApplyTemplate={handleApplyTemplate}
          onSetAbsence={handleSetAbsence}
          onTransferDay={handleTransferDay}
          onTransferPeriod={handleTransferPeriod}
          referenceWeek={referenceWeek}
          correspondences={correspondences}
        />
      );
    }
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <FileMenu
        onRestore={(
          savedSchedule: SavedSchedule,
          restoredWeeks?: Record<string, Record<string, Schedule>>,
          restoredWeekEmployees?: Record<string, Employee[]>
        ) => {
          // Un brouillon complet remplace toutes les semaines ouvertes ; une
          // sauvegarde simple ne touche que sa propre semaine.
          weeksRef.current = restoredWeeks
            ? { ...restoredWeeks }
            : { ...weeksRef.current, [weekKey]: schedules };
          // Chaque semaine garde sa liste de salariés ; la sauvegarde ouverte
          // apporte celle de SA semaine
          weekEmployeesRef.current = restoredWeeks
            ? { ...(restoredWeekEmployees ?? {}) }
            : { ...weekEmployeesRef.current, [weekKey]: employees };
          weekEmployeesRef.current[weekKeyOf(savedSchedule.year, savedSchedule.weekNumber)] = savedSchedule.employees;
          setLegacyWeek(null);
          setWeekNotice(null);
          resetSchedules(savedSchedule.schedules);
          applyEmployees(savedSchedule.employees);
          // L'ordre des salariés de la sauvegarde devient l'ordre retenu sur ce
          // poste (sinon un ordre plus récent, mémorisé à part, le remplacerait
          // au prochain chargement)
          saveEmployeeOrder(savedSchedule.employees);
          setWeekNumber(savedSchedule.weekNumber);
          setYear(savedSchedule.year);
        }}
        onSave={async () => ({
          schedules,
          employees,
          weekNumber,
          year,
          colorLabels: colorLabelsForSave
        })}
        onNewSchedule={handleNewSchedule}
        weekNumber={weekNumber}
        year={year}
        autoSaveTimestamp={scheduleAutoSave.lastAutoSave}
        showAutoSaveIndicator={scheduleAutoSave.showIndicator}
        cloudDraftStatus={scheduleAutoSave.cloudStatus}
        onCloudDraftChecked={handleCloudDraftChecked}
      >
        {/* Contrôles de planning logés dans la barre fixe : ils occupaient
            auparavant un bandeau à eux seuls sous l'en-tête. */}
        <div className="flex items-center gap-1.5 flex-none">
          <button
            onClick={goToPreviousWeek}
            title="Semaine précédente"
            className="flex items-center justify-center w-7 h-7 bg-white text-gray-600 rounded-lg hover:bg-gray-100 border border-gray-300 shadow-sm transition-all duration-150"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center rounded-lg border border-gray-300 bg-white shadow-sm overflow-hidden">
            <label htmlFor="weekNumber" className="pl-2 pr-1 text-xs font-medium text-gray-500 select-none">
              S
            </label>
            <input
              id="weekNumber"
              type="number"
              min="1"
              max="53"
              value={weekNumber}
              onChange={handleWeekChange}
              title="Numéro de semaine"
              className="w-11 py-1 text-sm tabular-nums border-0 focus:ring-0 focus:outline-none"
            />
            <input
              id="year"
              type="number"
              min="1970"
              max="2100"
              value={year}
              onChange={handleYearChange}
              title="Année"
              className="w-16 py-1 text-sm tabular-nums text-gray-500 border-0 border-l border-gray-200 focus:ring-0 focus:outline-none"
            />
          </div>
          <button
            onClick={goToNextWeek}
            title="Semaine suivante"
            className="flex items-center justify-center w-7 h-7 bg-white text-gray-600 rounded-lg hover:bg-gray-100 border border-gray-300 shadow-sm transition-all duration-150"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            onClick={duplicatePreviousWeek}
            title="Reprendre le planning de la semaine précédente"
            className="flex items-center justify-center w-7 h-7 bg-white text-gray-600 rounded-lg hover:bg-gray-100 border border-gray-300 shadow-sm transition-all duration-150"
          >
            <CopyPlus className="w-4 h-4" />
          </button>
        </div>

        <div className="w-px h-6 bg-gray-200 flex-none" aria-hidden="true" />

        <div className="flex items-center gap-1.5 flex-none">
          <label htmlFor="employeeCount" className="text-xs font-medium text-gray-500 whitespace-nowrap">
            Salariés
          </label>
          <input
            id="employeeCount"
            type="number"
            min="1"
            max="100"
            value={employeeCount}
            onChange={handleEmployeeCountChange}
            title="Nombre de salariés"
            className="w-14 px-2 py-1 text-sm tabular-nums border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-all duration-150"
          />
          <button
            onClick={handleAddEmployee}
            title="Ajouter un salarié"
            className="flex items-center justify-center w-7 h-7 bg-blue-600 text-white rounded-lg hover:bg-blue-700 active:bg-blue-800 shadow-sm transition-all duration-150"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="w-px h-6 bg-gray-200 flex-none" aria-hidden="true" />

        <div className="flex items-center gap-1.5 flex-none">
          <button
            onClick={undo}
            disabled={!canUndo}
            title="Annuler (Ctrl+Z)"
            className="flex items-center justify-center w-7 h-7 bg-white text-gray-600 rounded-lg hover:bg-gray-100 border border-gray-300 shadow-sm transition-all duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={redo}
            disabled={!canRedo}
            title="Rétablir (Ctrl+Y)"
            className="flex items-center justify-center w-7 h-7 bg-white text-gray-600 rounded-lg hover:bg-gray-100 border border-gray-300 shadow-sm transition-all duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>
      </FileMenu>

      <main className="pt-14 max-w-[95%] mx-auto pb-8 animate-fadeIn">
        {/* Sélecteurs segmentés : une seule ligne pour les vues, les jours et
            les exports, là où neuf boutons occupaient deux lignes de texte. */}
        <div className="flex items-center gap-3 flex-wrap mb-3">
          <div className="inline-flex rounded-lg border border-gray-300 shadow-sm overflow-hidden bg-white">
            {WEEK_VIEWS.map((view, i) => (
              <button
                key={view}
                onClick={() => setActiveTab(view)}
                title={`Vue Hebdomadaire ${i + 1}`}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
                  i > 0 ? 'border-l border-gray-300' : ''
                } ${
                  activeTab === view
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                {view === 'visual' ? <LayoutGrid className="h-4 w-4" /> : <Calendar className="h-4 w-4" />}
                Hebdo {i + 1}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-gray-300 shadow-sm overflow-hidden bg-white">
            {DAYS.map((day, index) => (
              <button
                key={day}
                onClick={() => setActiveTab(day)}
                title={`${day} ${formatDate(weekDates[index])}`}
                className={`flex items-baseline gap-1.5 px-3 py-1.5 text-sm font-medium transition-colors duration-150 ${
                  index > 0 ? 'border-l border-gray-300' : ''
                } ${
                  activeTab === day
                    ? 'bg-blue-600 text-white'
                    : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                <span>{day.slice(0, 3)}</span>
                <span className="text-[11px] tabular-nums opacity-70">{dayOfMonth(formatDate(weekDates[index]))}</span>
              </button>
            ))}
          </div>

          <div className="flex-1" />

          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('excel')}
              title="Vue Export Excel"
              className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg shadow-sm transition-colors duration-150 ${
                activeTab === 'excel'
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'bg-white text-gray-700 hover:bg-gray-50 border border-gray-300'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              Excel
            </button>
            <CSVImport onImport={handleCSVImport} existingEmployees={employees} managedColors={managedColors} />
            <CSVExportButton
              onExport={(withColors) => downloadCSV(employees, schedules, weekNumber, year, withColors)}
            />
            <DisplaySettingsMenu settings={displaySettings} onChange={setDisplaySettings} />
          </div>
        </div>

        <div
          className="display-scope bg-white rounded-lg shadow-xl overflow-hidden animate-scaleIn"
          style={{
            '--font-scale': displaySettings.fontScale / 100,
            '--col-scale': displaySettings.columnScale / 100,
            '--table-border-width': `${displaySettings.borderWidth}px`,
          } as React.CSSProperties}
        >
          {legacyWeek && legacyWeek.key === weekKey && (
            <div className="mx-4 mt-3 p-2.5 bg-amber-50 border border-amber-300 rounded-lg text-sm text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span>
                Cette semaine n'a pas encore sa propre liste de salariés : les noms affichés sont peut-être ceux
                d'une autre semaine. La sauvegarde <strong>« {legacyWeek.save.name} »</strong> contient les noms et
                horaires de cette semaine.
              </span>
              <span className="ml-auto flex gap-2">
                <button
                  onClick={reloadLegacyWeek}
                  className="px-3 py-1 text-sm font-medium text-white bg-amber-600 rounded-md hover:bg-amber-700"
                >
                  Recharger cette semaine depuis la sauvegarde
                </button>
                <button
                  onClick={keepLegacyWeek}
                  className="px-3 py-1 text-sm text-amber-900 border border-amber-300 rounded-md hover:bg-amber-100"
                >
                  Garder l'affichage actuel
                </button>
              </span>
            </div>
          )}
          {weekNotice && !legacyWeek && (
            <div className="mx-4 mt-3 px-3 py-1.5 bg-green-50 border border-green-200 rounded-lg text-xs text-green-800 flex items-center gap-2">
              {weekNotice}
              <button onClick={() => setWeekNotice(null)} className="ml-auto text-green-700 hover:underline">
                OK
              </button>
            </div>
          )}
          {renderContent()}
        </div>
      </main>

      {showCorrespondences && (
        <CorrespondencesDialog
          employees={employees}
          correspondences={correspondencesState.correspondences}
          onSave={correspondencesState.save}
          canEdit={isAdmin}
          onClose={() => setShowCorrespondences(false)}
          referenceDates={referenceWeek.reference.dates}
        />
      )}

      <ColorManagementModal
        isOpen={isColorModalOpen}
        onClose={() => setIsColorModalOpen(false)}
        managedColors={managedColors}
        onSave={saveColors}
        onAutoSave={autoSaveColors}
        lastAutoSave={lastAutoSave}
      />

      <ShiftTemplateModal
        isOpen={isTemplateModalOpen}
        onClose={() => setIsTemplateModalOpen(false)}
        templates={templates}
        managedColors={managedColors}
        onSave={saveTemplates}
      />
    </div>
  );
}

export default App;
