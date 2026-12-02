import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Lock,
  Minus,
  Plus,
  Search,
  Trash2,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import type {
  AdCampaign,
  AdCreative,
  AdPod,
  AdPodItem,
  ContentRating,
  HiddenRange,
  LabWorkspaceState,
  ProgramContainer,
  ProgramSlotItem,
  ScteTriggerRule,
} from '../types/playout';
import { formatDuration } from '../utils/formatters';
import { BroadcastThumbnail } from './BroadcastThumbnail';

interface ProgramsAndAdsSectionProps {
  state: LabWorkspaceState;
  subTab: 'pods' | 'programs' | 'campaigns';
  onChangeSubTab: (tab: 'pods' | 'programs' | 'campaigns') => void;
  onGoNextStep: () => void;
  onSaveProgram: (program: ProgramContainer) => Promise<void>;
  onSaveAdPod: (pod: AdPod) => Promise<void>;
  onSaveAdConfig: (payload: {
    campaigns?: AdCampaign[];
    creatives?: AdCreative[];
    triggers?: ScteTriggerRule[];
  }) => Promise<void>;
  onServeAdTest: (podId: string) => Promise<void>;
  busy: boolean;
}

const RATINGS: ContentRating[] = ['ATP', '+13', '+16', '+18', 'TV-G', 'TV-PG', 'TV-14'];

function computeEditedSpanDuration(inSec: number, outSec: number, hiddenRanges?: HiddenRange[]): number {
  const rawDur = Math.max(1, outSec - inSec);
  if (!hiddenRanges || hiddenRanges.length === 0) return rawDur;
  const merged: Array<{ startSec: number; endSec: number }> = [];
  const sorted = [...hiddenRanges]
    .map((h) => ({ startSec: Math.round(h.startSec), endSec: Math.round(h.endSec) }))
    .filter((h) => h.endSec > h.startSec)
    .sort((a, b) => a.startSec - b.startSec);
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (!last || r.startSec > last.endSec) merged.push({ ...r });
    else last.endSec = Math.max(last.endSec, r.endSec);
  }
  let omitted = 0;
  for (const h of merged) {
    const overlapStart = Math.max(inSec, h.startSec);
    const overlapEnd = Math.min(outSec, h.endSec);
    if (overlapEnd > overlapStart) omitted += overlapEnd - overlapStart;
  }
  return Math.max(1, rawDur - omitted);
}

function ceilToFiveMin(totalSec: number): number {
  return Math.max(5, Math.ceil(Math.max(1, totalSec) / 300) * 5);
}

function findOutSecForEditedDuration(
  inSec: number,
  maxOutSec: number,
  targetEditedDur: number,
  hiddenRanges?: HiddenRange[]
): number {
  if (!hiddenRanges || hiddenRanges.length === 0) {
    return Math.min(maxOutSec, inSec + targetEditedDur);
  }
  const merged: Array<{ startSec: number; endSec: number }> = [];
  const sorted = [...hiddenRanges]
    .map((h) => ({ startSec: Math.round(h.startSec), endSec: Math.round(h.endSec) }))
    .filter((h) => h.endSec > h.startSec)
    .sort((a, b) => a.startSec - b.startSec);
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (!last || r.startSec > last.endSec) merged.push({ ...r });
    else last.endSec = Math.max(last.endSec, r.endSec);
  }
  let remaining = Math.max(1, targetEditedDur);
  let cursor = inSec;
  for (const h of merged) {
    if (h.endSec <= cursor) continue;
    if (h.startSec >= maxOutSec) break;
    if (h.startSec > cursor) {
      const visible = Math.min(maxOutSec, h.startSec) - cursor;
      if (remaining <= visible) return cursor + remaining;
      remaining -= visible;
    }
    cursor = Math.max(cursor, Math.min(maxOutSec, h.endSec));
  }
  return Math.min(maxOutSec, cursor + remaining);
}

export const ProgramsAndAdsSection: React.FC<ProgramsAndAdsSectionProps> = ({
  state,
  subTab,
  onChangeSubTab,
  onGoNextStep,
  onSaveProgram,
  onSaveAdPod,
  onSaveAdConfig,
  onServeAdTest,
  busy,
}) => {
  // === AD POD BUILDER (Screen 03) ===
  const [selectedPodId, setSelectedPodId] = useState<string>(state.ad.pods[0]?.id ?? '');
  const activePod = useMemo(
    () => state.ad.pods.find((p) => p.id === selectedPodId) ?? state.ad.pods[0],
    [state.ad.pods, selectedPodId]
  );
  const [draftPod, setDraftPod] = useState<AdPod>(() =>
    activePod
      ? { ...activePod, items: activePod.items.filter((i) => !i.autoFiller) }
      : {
          id: `pod-${Date.now()}`,
          name: 'Tanda Cultural 01m30s',
          targetDurationSec: 90,
          items: [],
          actualContentSec: 0,
          slatePaddingSec: 90,
          overflowSec: 0,
          fallbackAssetId: state.metadataConfig.autoFillerAssetId,
          exactLock: true,
          autoPadSlate: true,
          scte35: {
            enabled: true,
            spliceEventId: 4501,
            upid: 'MARG-POD-90',
            segmentationTypeId: '0x34',
            preRollSec: 2,
            autoReturn: true,
          },
          updatedAt: new Date().toISOString(),
        }
  );
  const [podLibSearch, setPodLibSearch] = useState('');
  const [podLibFilter, setPodLibFilter] = useState<'ads_promos' | 'bumpers' | 'all'>('ads_promos');

  useEffect(() => {
    if (!activePod) return;
    setDraftPod({
      ...activePod,
      exactLock: activePod.exactLock ?? true,
      autoPadSlate: activePod.autoPadSlate ?? true,
      items: activePod.items.filter((i) => !i.autoFiller),
    });
  }, [activePod?.id]);

  const podMath = useMemo(() => {
    const actualSec = draftPod.items.reduce((sum, i) => sum + i.durationSec, 0);
    const slateSec = Math.max(0, draftPod.targetDurationSec - actualSec);
    const overflowSec = Math.max(0, actualSec - draftPod.targetDurationSec);
    return { actualSec, slateSec, overflowSec };
  }, [draftPod]);

  const podLibraryItems = useMemo(() => {
    const q = podLibSearch.trim().toLowerCase();
    return state.sources.filter((a) => {
      if (podLibFilter === 'ads_promos' && a.kind !== 'ad' && a.kind !== 'promo') return false;
      if (podLibFilter === 'bumpers' && a.kind !== 'bumper' && a.kind !== 'slate') return false;
      if (!q) return true;
      return a.title.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q);
    });
  }, [state.sources, podLibSearch, podLibFilter]);

  const addAssetToPod = (assetId: string) => {
    const asset = state.sources.find((a) => a.id === assetId);
    if (!asset) return;
    const creative = state.ad.creatives.find((c) => c.assetId === assetId);
    const role: AdPodItem['role'] =
      asset.kind === 'ad'
        ? 'commercial'
        : asset.kind === 'promo'
          ? 'promo'
          : asset.kind === 'bumper'
            ? 'bumper'
            : 'slate';
    setDraftPod((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `pi-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          role,
          creativeId: creative?.id,
          assetId: asset.id,
          title: asset.title,
          durationSec: asset.durationSec,
        },
      ],
    }));
  };

  // === PROGRAM BUILDER (Screen 04) ===
  const [selectedProgramId, setSelectedProgramId] = useState<string>(state.programs[0]?.id ?? '');
  const activeProgram = useMemo(
    () => state.programs.find((p) => p.id === selectedProgramId) ?? state.programs[0],
    [state.programs, selectedProgramId]
  );
  const [draftProgram, setDraftProgram] = useState<ProgramContainer>(() =>
    activeProgram
      ? { ...activeProgram, items: activeProgram.items.filter((i) => !i.autoGenerated) }
      : {
          id: `prog-${Date.now()}`,
          title: 'Nuevo Contenedor 5m',
          category: 'Cultura',
          rating: 'ATP',
          targetMinutes: 5,
          targetSec: 300,
          items: [],
          contentDurationSec: 0,
          fillerDurationSec: 300,
          overflowSec: 0,
          resolutionMode: 'auto_slate_padded',
          updatedAt: new Date().toISOString(),
        }
  );
  const [progSourceTab, setProgSourceTab] = useState<'segments' | 'pods'>('segments');
  const [selectedProgItemId, setSelectedProgItemId] = useState<string>(
    activeProgram?.items[0]?.id ?? ''
  );
  const progTimelineRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeProgram) return;
    const manual = activeProgram.items.filter((i) => !i.autoGenerated);
    setDraftProgram({ ...activeProgram, items: manual });
    setSelectedProgItemId(manual[0]?.id ?? '');
  }, [activeProgram?.id]);

  const programMath = useMemo(() => {
    const targetSec = draftProgram.targetMinutes * 60;
    const contentSec = draftProgram.items.reduce((sum, i) => sum + i.durationSec, 0);
    const fillerSec = Math.max(0, targetSec - contentSec);
    const overflowSec = Math.max(0, contentSec - targetSec);
    const recommendedMinutes = ceilToFiveMin(contentSec);
    return { targetSec, contentSec, fillerSec, overflowSec, recommendedMinutes };
  }, [draftProgram]);

  const selectedProgItem = useMemo(
    () => draftProgram.items.find((i) => i.id === selectedProgItemId) ?? draftProgram.items[0],
    [draftProgram.items, selectedProgItemId]
  );

  const addItemWithAutoFiveMin = (nextItem: ProgramSlotItem) => {
    setDraftProgram((prev) => {
      const nextItems = [...prev.items, nextItem];
      const nextContentSec = nextItems.reduce((sum, i) => sum + i.durationSec, 0);
      const neededMinutes = ceilToFiveMin(nextContentSec);
      const nextTargetMinutes =
        prev.items.length === 0 ? neededMinutes : Math.max(prev.targetMinutes, neededMinutes);
      return {
        ...prev,
        items: nextItems,
        targetMinutes: nextTargetMinutes,
        targetSec: nextTargetMinutes * 60,
      };
    });
    setSelectedProgItemId(nextItem.id);
  };

  const resizeContainerMinutes = (rawNextMins: number, trimClipsToFit: boolean) => {
    const nextMins = Math.max(5, Math.min(720, Math.round(rawNextMins / 5) * 5));
    const nextTargetSec = nextMins * 60;
    setDraftProgram((prev) => {
      if (!trimClipsToFit) {
        return { ...prev, targetMinutes: nextMins, targetSec: nextTargetSec };
      }
      let total = prev.items.reduce((sum, i) => sum + i.durationSec, 0);
      if (total <= nextTargetSec) {
        return { ...prev, targetMinutes: nextMins, targetSec: nextTargetSec };
      }
      // Trim non-destructively from the last clip/virtual_segment(s) so content fits inside container
      let excess = total - nextTargetSec;
      const nextItems = [...prev.items];
      for (let idx = nextItems.length - 1; idx >= 0 && excess > 0; idx--) {
        const it = nextItems[idx];
        if (it.itemType === 'asset' || it.itemType === 'virtual_segment' || it.itemType === 'bumper') {
          const reducible = Math.max(0, it.durationSec - 5);
          const cut = Math.min(reducible, excess);
          if (cut > 0) {
            const nextDur = it.durationSec - cut;
            const baseIn = it.inSec ?? 0;
            const asset = it.assetId ? state.sources.find((a) => a.id === it.assetId) : undefined;
            const cues = it.assetId ? state.cues[it.assetId] : undefined;
            const maxOut = asset?.durationSec ?? it.outSec ?? baseIn + it.durationSec;
            nextItems[idx] = {
              ...it,
              durationSec: nextDur,
              outSec: findOutSecForEditedDuration(baseIn, maxOut, nextDur, cues?.hiddenRanges),
            };
            excess -= cut;
          }
        }
      }
      total = nextItems.reduce((sum, i) => sum + i.durationSec, 0);
      return {
        ...prev,
        items: nextItems,
        targetMinutes: nextMins,
        targetSec: nextTargetSec,
        contentDurationSec: total,
      };
    });
  };

  const startContainerResizeDrag = (clientX: number) => {
    const trackEl = progTimelineRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;

    const initMins = draftProgram.targetMinutes;
    const pxPer5Min = Math.max(18, rect.width / Math.max(4, initMins / 5));

    const onMove = (ev: PointerEvent) => {
      const steps = Math.round((ev.clientX - clientX) / pxPer5Min);
      const nextMins = Math.max(5, Math.min(720, initMins + steps * 5));
      resizeContainerMinutes(nextMins, true);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startClipTrimDrag = (itemId: string, clientX: number) => {
    const trackEl = progTimelineRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;

    const targetItem = draftProgram.items.find((i) => i.id === itemId);
    if (!targetItem) return;
    const asset = targetItem.assetId ? state.sources.find((a) => a.id === targetItem.assetId) : undefined;
    const cues = targetItem.assetId ? state.cues[targetItem.assetId] : undefined;
    const maxSourceDur = asset
      ? computeEditedSpanDuration(targetItem.inSec ?? 0, asset.durationSec, cues?.hiddenRanges)
      : targetItem.durationSec;

    const initDur = targetItem.durationSec;
    const totalTimelineSec = Math.max(draftProgram.targetSec, programMath.contentSec, 300);

    const maxOutSec = asset?.durationSec ?? targetItem.outSec ?? (targetItem.inSec ?? 0) + targetItem.durationSec;
    const onMove = (ev: PointerEvent) => {
      const deltaSec = Math.round(((ev.clientX - clientX) / rect.width) * totalTimelineSec);
      const nextDur = Math.max(5, Math.min(maxSourceDur, initDur + deltaSec));
      setDraftProgram((prev) => ({
        ...prev,
        items: prev.items.map((it) => {
          if (it.id !== itemId) return it;
          const baseIn = it.inSec ?? 0;
          return {
            ...it,
            durationSec: nextDur,
            outSec: findOutSecForEditedDuration(baseIn, maxOutSec, nextDur, cues?.hiddenRanges),
          };
        }),
      }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const moveProgramItem = (itemId: string, dir: -1 | 1) => {
    setDraftProgram((prev) => {
      const idx = prev.items.findIndex((i) => i.id === itemId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.items.length) return prev;
      const copy = [...prev.items];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return { ...prev, items: copy };
    });
  };

  const allVirtualSegments = useMemo(() => {
    const list: Array<{
      id: string;
      assetId: string;
      segmentId: string;
      title: string;
      durationSec: number;
      rawDurationSec: number;
      inSec: number;
      outSec: number;
    }> = [];
    for (const [assetId, entry] of Object.entries(state.cues)) {
      const asset = state.sources.find((a) => a.id === assetId);
      for (const seg of entry.segments) {
        const rawDur = Math.max(1, seg.outSec - seg.inSec);
        const effDur = computeEditedSpanDuration(seg.inSec, seg.outSec, entry.hiddenRanges);
        list.push({
          id: `${assetId}::${seg.id}`,
          assetId,
          segmentId: seg.id,
          title: `${seg.label} (${asset?.slug ?? assetId})`,
          durationSec: effDur,
          rawDurationSec: rawDur,
          inSec: seg.inSec,
          outSec: seg.outSec,
        });
      }
    }
    return list;
  }, [state.cues, state.sources]);

  // === CAMPAIGNS, PODS & TRIGGERS MANAGER (Screen 09) ===
  const [mgrTab, setMgrTab] = useState<'pods' | 'campaigns' | 'triggers'>('campaigns');
  const [mgrSearch, setMgrSearch] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(state.ad.campaigns[0]?.id ?? '');
  const [draftCampaigns, setDraftCampaigns] = useState<AdCampaign[]>(state.ad.campaigns);
  const [draftTriggers, setDraftTriggers] = useState<ScteTriggerRule[]>(state.ad.triggers);
  const [selectedTriggerId, setSelectedTriggerId] = useState<string>(state.ad.triggers[0]?.id ?? '');
  const [mgrSpliceEventId, setMgrSpliceEventId] = useState('MC-SUM-2026-01');
  const [mgrOutOfNetwork, setMgrOutOfNetwork] = useState(true);
  const [mgrNonDestructive, setMgrNonDestructive] = useState(true);
  const [mgrAutoSlate, setMgrAutoSlate] = useState(true);

  useEffect(() => {
    setDraftCampaigns(state.ad.campaigns);
    setDraftTriggers(state.ad.triggers);
  }, [state.ad.campaigns, state.ad.triggers]);

  const selectedCampaign = useMemo(
    () => draftCampaigns.find((c) => c.id === selectedCampaignId) ?? draftCampaigns[0],
    [draftCampaigns, selectedCampaignId]
  );
  const selectedCreativeForCampaign = useMemo(
    () => state.ad.creatives.find((cr) => cr.campaignId === selectedCampaign?.id) ?? state.ad.creatives[0],
    [state.ad.creatives, selectedCampaign?.id]
  );
  const selectedCreativeAsset = useMemo(
    () => state.sources.find((s) => s.id === selectedCreativeForCampaign?.assetId),
    [state.sources, selectedCreativeForCampaign?.assetId]
  );

  const createNewPod = () => {
    const newPod: AdPod = {
      id: `pod-${Date.now().toString().slice(-5)}`,
      name: `Tanda Nueva ${state.ad.pods.length + 1}`,
      targetDurationSec: 60,
      items: [],
      actualContentSec: 0,
      slatePaddingSec: 60,
      overflowSec: 0,
      fallbackAssetId: state.metadataConfig.autoFillerAssetId,
      exactLock: true,
      autoPadSlate: true,
      scte35: {
        enabled: true,
        spliceEventId: 4500 + state.ad.pods.length,
        upid: `MARG-POD-${Date.now().toString().slice(-4)}`,
        segmentationTypeId: '0x34',
        preRollSec: 2,
        autoReturn: true,
      },
      updatedAt: new Date().toISOString(),
    };
    setSelectedPodId(newPod.id);
    setDraftPod(newPod);
  };

  const createNewProgram = () => {
    const newProg: ProgramContainer = {
      id: `prog-${Date.now().toString().slice(-5)}`,
      title: `Programa Nuevo ${state.programs.length + 1}`,
      category: 'Variedades y Cultura',
      rating: state.metadataConfig.defaultRating,
      targetMinutes: 5,
      targetSec: 300,
      items: [],
      contentDurationSec: 0,
      fillerDurationSec: 300,
      overflowSec: 0,
      resolutionMode: 'auto_slate_padded',
      updatedAt: new Date().toISOString(),
    };
    setSelectedProgramId(newProg.id);
    setDraftProgram(newProg);
  };

  return (
    <div className="space-y-3">
      {/* Contextual Step Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded bg-white dark:bg-[#363D4A] px-4 py-2 text-xs text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-[#475162] transition-colors">
        {subTab === 'pods' && (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-slate-950 dark:text-white">
                Paso 3 de 6: Tandas, Promos y Slates
              </span>
              <span className="text-slate-400">|</span>
              <select
                value={draftPod.id}
                onChange={(e) => {
                  if (e.target.value === '__new__') createNewPod();
                  else setSelectedPodId(e.target.value);
                }}
                className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100"
              >
                {state.ad.pods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.targetDurationSec}s)
                  </option>
                ))}
                <option value="__new__">+ Crear Nueva Tanda</option>
              </select>
              <input
                type="text"
                value={draftPod.name}
                onChange={(e) => setDraftPod((p) => ({ ...p, name: e.target.value }))}
                className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 text-xs font-medium text-slate-900 dark:text-slate-100"
              />
              <select
                value={draftPod.targetDurationSec}
                onChange={(e) => setDraftPod((p) => ({ ...p, targetDurationSec: Number(e.target.value) }))}
                className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
              >
                {[30, 60, 90, 120, 180].map((sec) => (
                  <option key={sec} value={sec}>
                    {formatDuration(sec)} ({sec}s)
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onSaveAdPod(draftPod)}
                className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                Guardar Tanda
              </button>
              <button
                type="button"
                onClick={() => onChangeSubTab('programs')}
                className="rounded bg-[#2E8B57] px-3 py-1.5 font-semibold text-white hover:bg-emerald-600"
              >
                Siguiente: Armador de Programas
              </button>
            </div>
          </>
        )}

        {subTab === 'programs' && (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-slate-950 dark:text-white">
                Paso 4 de 6: Contenedores 5m y SCTE-35
              </span>
              <select
                value={draftProgram.id}
                onChange={(e) => {
                  if (e.target.value === '__new__') createNewProgram();
                  else setSelectedProgramId(e.target.value);
                }}
                className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100"
              >
                {state.programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.targetMinutes}m)
                  </option>
                ))}
                <option value="__new__">+ Nuevo Programa</option>
              </select>
              <input
                type="text"
                value={draftProgram.title}
                onChange={(e) => setDraftProgram((p) => ({ ...p, title: e.target.value }))}
                className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 text-xs font-medium text-slate-900 dark:text-slate-100"
              />
              <div className="inline-flex items-center gap-1 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-1.5 py-0.5 font-mono text-xs">
                <button
                  type="button"
                  onClick={() => resizeContainerMinutes(draftProgram.targetMinutes - 5, true)}
                  disabled={draftProgram.targetMinutes <= 5}
                  className="rounded p-0.5 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#232A36] disabled:opacity-40"
                  title="Encoger contenedor 5m (recorta último clip si es necesario)"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {draftProgram.targetMinutes}m ({formatDuration(draftProgram.targetSec)})
                </span>
                <button
                  type="button"
                  onClick={() => resizeContainerMinutes(draftProgram.targetMinutes + 5, false)}
                  className="rounded p-0.5 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#232A36]"
                  title="Ampliar contenedor +5m"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => resizeContainerMinutes(programMath.recommendedMinutes, false)}
                  className="ml-1 rounded bg-[#2F6FED]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#2F6FED] dark:text-blue-300 hover:bg-[#2F6FED]/25"
                  title="Ajustar al múltiplo de 5m más cercano según el contenido"
                >
                  Auto ×5m
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onSaveProgram(draftProgram)}
                className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                Guardar Programa
              </button>
              <button
                type="button"
                onClick={onGoNextStep}
                className="rounded bg-[#2E8B57] px-3 py-1.5 font-semibold text-white hover:bg-emerald-600"
              >
                Siguiente: Parrilla Horaria
              </button>
            </div>
          </>
        )}

        {subTab === 'campaigns' && (
          <>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-950 dark:text-white">
                Gestor de Tandas, Campañas y Triggers (lab/ad/)
              </span>
              <span className="text-slate-400">|</span>
              <span className="font-mono text-slate-600 dark:text-slate-300">
                Canal: {state.metadataConfig.channelName}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy || state.ad.pods.length === 0}
                onClick={() => state.ad.pods[0] && onServeAdTest(state.ad.pods[0].id)}
                className="inline-flex items-center gap-1 rounded bg-amber-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-400"
              >
                <Zap className="h-3.5 w-3.5" />
                Simular Disparo SCTE-35
              </button>
              <button
                type="button"
                onClick={() => {
                  createNewPod();
                  onChangeSubTab('pods');
                }}
                className="rounded bg-[#2E8B57] px-3 py-1.5 font-semibold text-white hover:bg-emerald-600"
              >
                + Nueva Tanda
              </button>
            </div>
          </>
        )}
      </div>

      {/* SCREEN 3: AD POD BUILDER (03_ad_pod_builder) */}
      {subTab === 'pods' && (
        <div className="space-y-3">
          {/* Top Full-Width Pod Timeline */}
          <div className="overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-white border-b border-slate-300 dark:border-transparent">
              <span className="uppercase tracking-wide">
                Línea de Tiempo de la Tanda (00:00 - {formatDuration(draftPod.targetDurationSec)})
              </span>
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span>
                  Total Actual: {formatDuration(podMath.actualSec)} (Objetivo: {formatDuration(draftPod.targetDurationSec)})
                </span>
                {podMath.overflowSec > 0 ? (
                  <span className="rounded bg-red-600 px-2.5 py-0.5 text-white">
                    Exceso +{podMath.overflowSec}s
                  </span>
                ) : (
                  <span className="rounded bg-[#2E8B57] px-2.5 py-0.5 text-white">
                    Cierre Exacto {formatDuration(draftPod.targetDurationSec)} ({draftPod.targetDurationSec}s)
                  </span>
                )}
              </div>
            </div>

            <div className="bg-[#E5E9F0] dark:bg-[#161B24] p-4 space-y-2 border-b border-slate-300 dark:border-[#2B3342]">
              {/* Second Ruler */}
              <div className="flex justify-between font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums border-b border-slate-400 dark:border-slate-600 pb-1">
                {[0, 0.167, 0.333, 0.5, 0.667, 0.833, 1].map((frac, idx) => (
                  <span key={idx}>{formatDuration(Math.round(draftPod.targetDurationSec * frac))}</span>
                ))}
              </div>

              {/* Proportional Horizontal Pod Blocks */}
              <div className="flex h-24 w-full items-stretch gap-1 rounded border border-slate-400 dark:border-slate-700 bg-[#D8DEE9] dark:bg-[#11151C] p-1.5 overflow-x-auto">
                {draftPod.items.map((item) => {
                  const pct = Math.max(8, (item.durationSec / Math.max(1, draftPod.targetDurationSec)) * 100);
                  const asset = state.sources.find((a) => a.id === item.assetId);
                  const bgClass =
                    item.role === 'bumper'
                      ? 'bg-[#7FB3C8] text-slate-950 border-[#5B8FA3]'
                      : item.role === 'promo'
                        ? 'bg-[#133B5C] text-white border-[#0C273D]'
                        : 'bg-[#3C74B1] text-white border-[#2A5482]';
                  return (
                    <div
                      key={item.id}
                      style={{ width: `${pct}%`, minWidth: '88px' }}
                      className={`relative flex flex-col justify-between rounded border p-1.5 text-[11px] font-semibold overflow-hidden ${bgClass}`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <span className="truncate">
                          [{item.title}: {formatDuration(item.durationSec)}]
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftPod((p) => ({
                              ...p,
                              items: p.items.filter((i) => i.id !== item.id),
                            }))
                          }
                          className="rounded bg-black/25 px-1 text-[10px] hover:bg-red-600 hover:text-white shrink-0"
                          title="Quitar de tanda"
                        >
                          ×
                        </button>
                      </div>
                      <div className="flex items-end justify-between gap-1 mt-1">
                        <BroadcastThumbnail
                          asset={asset}
                          compact
                          className="h-9 w-16 rounded border border-black/25 shrink-0"
                        />
                        <Lock className="h-3 w-3 opacity-80 shrink-0" />
                      </div>
                    </div>
                  );
                })}

                {podMath.slateSec > 0 && (
                  <div
                    style={{
                      width: `${Math.max(10, (podMath.slateSec / draftPod.targetDurationSec) * 100)}%`,
                      minWidth: '95px',
                    }}
                    className="hatched-slate flex flex-col justify-between rounded border border-amber-800/60 p-1.5 text-[11px] font-bold text-slate-950"
                  >
                    <span className="truncate">[Slate Fill: {formatDuration(podMath.slateSec)}]</span>
                    <span className="font-mono text-[10px]">Auto-relleno exacto</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Split: Library + Pod Rules */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
            {/* Commercials, Promos & Slates Library */}
            <div className="lg:col-span-6 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Librería de Comerciales, Promos y Slates</span>
              </div>

              <div className="p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                    <input
                      type="text"
                      value={podLibSearch}
                      onChange={(e) => setPodLibSearch(e.target.value)}
                      placeholder="Buscar medio..."
                      className="w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] py-1 pl-8 pr-2 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <select
                    value={podLibFilter}
                    onChange={(e) => setPodLibFilter(e.target.value as typeof podLibFilter)}
                    className="rounded border border-slate-400 dark:border-[#3A4354] bg-slate-100 dark:bg-[#131820] px-2.5 py-1 font-medium text-slate-900 dark:text-slate-100"
                  >
                    <option value="ads_promos">Comerciales y Promos</option>
                    <option value="bumpers">Bumpers y Slates</option>
                    <option value="all">Todos los Medios</option>
                  </select>
                </div>

                <div className="max-h-[260px] overflow-auto divide-y divide-slate-300 dark:divide-[#2B3342] rounded border border-slate-300 dark:border-[#333C4D] bg-white dark:bg-[#131820]">
                  {podLibraryItems.map((asset) => {
                    const inUse = draftPod.items.some((i) => i.assetId === asset.id);
                    return (
                      <div key={asset.id} className="flex items-center justify-between gap-2 px-2.5 py-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <BroadcastThumbnail
                            asset={asset}
                            compact
                            className="h-8 w-14 rounded border border-slate-400 dark:border-slate-600 shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{asset.title}</div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatDuration(asset.durationSec)} ({asset.durationSec}s) · {asset.kind}
                              {inUse ? ' · en uso' : ''}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => addAssetToPod(asset.id)}
                          className="rounded border border-slate-500 bg-[#626C7C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 shrink-0"
                        >
                          + Añadir
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Pod Rules & Fallback Settings */}
            <div className="lg:col-span-6 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Reglas de Tanda, SCTE-35 y Respaldo</span>
              </div>

              <div className="p-4 space-y-3 text-xs flex-1 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Bloqueo Exacto de Tanda ({draftPod.targetDurationSec}s):
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftPod((p) => ({ ...p, exactLock: !(p.exactLock ?? true) }))}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        draftPod.exactLock ?? true ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {draftPod.exactLock ?? true ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Auto-Rellenar Segundos Faltantes con Slate:
                    </span>
                    <button
                      type="button"
                      onClick={() => setDraftPod((p) => ({ ...p, autoPadSlate: !(p.autoPadSlate ?? true) }))}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        draftPod.autoPadSlate ?? true ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {draftPod.autoPadSlate ?? true ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      SCTE-35 Listo (CUE-OUT / CUE-IN):
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftPod((p) => ({ ...p, scte35: { ...p.scte35, enabled: !p.scte35.enabled } }))
                      }
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        draftPod.scte35.enabled ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {draftPod.scte35.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <label className="block">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Splice Event ID:</span>
                      <input
                        type="number"
                        value={draftPod.scte35.spliceEventId}
                        onChange={(e) =>
                          setDraftPod((p) => ({
                            ...p,
                            scte35: { ...p.scte35, spliceEventId: Number(e.target.value) || 0 },
                          }))
                        }
                        className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                      />
                    </label>
                    <label className="block">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">UPID:</span>
                      <input
                        type="text"
                        value={draftPod.scte35.upid}
                        onChange={(e) =>
                          setDraftPod((p) => ({
                            ...p,
                            scte35: { ...p.scte35, upid: e.target.value },
                          }))
                        }
                        className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 font-mono text-slate-900 dark:text-slate-100"
                      />
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Respaldo (Fallback):</span>
                    <select
                      value={draftPod.fallbackAssetId}
                      onChange={(e) => setDraftPod((p) => ({ ...p, fallbackAssetId: e.target.value }))}
                      className="flex-1 rounded border border-slate-400 dark:border-[#3A4354] bg-slate-100 dark:bg-[#131820] px-2.5 py-1 text-slate-900 dark:text-slate-100"
                    >
                      {state.sources.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="border-t border-slate-300 dark:border-[#333C4D] pt-2.5 flex items-center justify-between">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">Validación:</span>
                  {podMath.overflowSec > 0 ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-400">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Excede objetivo por {podMath.overflowSec}s
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-semibold text-[#2E8B57] dark:text-emerald-400">
                      <Check className="h-3.5 w-3.5" />
                      Cierre exacto ({formatDuration(draftPod.targetDurationSec)})
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 4: PROGRAM & SCTE-35 BUILDER (04_programyscte35builder) */}
      {subTab === 'programs' && (
        <div className="space-y-3">
          {/* Top Full-Width Program Timeline */}
          <div className="overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-white border-b border-slate-300 dark:border-transparent">
              <span className="uppercase tracking-wide">
                Línea de Tiempo del Programa (00:00 - {formatDuration(programMath.targetSec)})
              </span>
              <div className="flex items-center gap-3 font-mono tabular-nums">
                <span>
                  Total Actual: {formatDuration(programMath.contentSec)} (Objetivo: {formatDuration(programMath.targetSec)})
                </span>
                {programMath.overflowSec > 0 ? (
                  <span className="rounded bg-red-600 px-2.5 py-0.5 text-white">
                    Exceso +{programMath.overflowSec}s
                  </span>
                ) : (
                  <span className="rounded bg-[#2E8B57] px-2.5 py-0.5 text-white">
                    Cierre Exacto {formatDuration(programMath.targetSec)} ({programMath.targetSec}s)
                  </span>
                )}
              </div>
            </div>

            <div className="bg-[#E5E9F0] dark:bg-[#161B24] p-4 space-y-2">
              <div className="flex justify-between font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums border-b border-slate-400 dark:border-slate-600 pb-1">
                {[0, 0.167, 0.333, 0.5, 0.667, 0.833, 1].map((frac, idx) => (
                  <span key={idx}>{formatDuration(Math.round(programMath.targetSec * frac))}</span>
                ))}
              </div>

              <div
                ref={progTimelineRef}
                className="relative flex h-28 w-full items-stretch gap-1 rounded border border-slate-400 dark:border-slate-700 bg-[#D8DEE9] dark:bg-[#11151C] p-1.5 pr-4 overflow-x-auto select-none"
              >
                {draftProgram.items.map((item, itemIdx) => {
                  const totalViewSec = Math.max(1, programMath.targetSec, programMath.contentSec);
                  const pct = Math.max(8, (item.durationSec / totalViewSec) * 100);
                  const asset = state.sources.find((a) => a.id === item.assetId);
                  const isSel = item.id === selectedProgItem?.id;
                  const canTrim =
                    item.itemType === 'asset' || item.itemType === 'virtual_segment' || item.itemType === 'bumper';
                  const blockCls =
                    item.itemType === 'ad_pod'
                      ? 'hatched-amber text-white border-amber-900'
                      : item.itemType === 'bumper'
                        ? 'hatched-teal text-white border-teal-900'
                        : 'bg-[#3C74B1] text-white border-[#244B75]';
                  return (
                    <div
                      key={item.id}
                      onClick={() => setSelectedProgItemId(item.id)}
                      style={{ width: `${pct}%`, minWidth: '115px' }}
                      className={`relative flex cursor-pointer flex-col justify-between rounded border p-1.5 pr-2.5 text-[11px] font-semibold overflow-hidden ${blockCls} ${
                        isSel ? 'ring-2 ring-amber-300' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <span className="truncate">
                          [{item.title} · {formatDuration(item.durationSec)}]
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {itemIdx > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveProgramItem(item.id, -1);
                              }}
                              className="rounded bg-black/30 p-0.5 hover:bg-black/60"
                              title="Mover antes"
                            >
                              <ChevronLeft className="h-3 w-3" />
                            </button>
                          )}
                          {itemIdx < draftProgram.items.length - 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveProgramItem(item.id, 1);
                              }}
                              className="rounded bg-black/30 p-0.5 hover:bg-black/60"
                              title="Mover después"
                            >
                              <ChevronRight className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDraftProgram((p) => ({
                                ...p,
                                items: p.items.filter((i) => i.id !== item.id),
                              }));
                            }}
                            className="rounded bg-black/30 px-1 text-[10px] hover:bg-red-600 shrink-0"
                            title="Quitar bloque"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      <div className="flex items-end justify-between gap-1">
                        <BroadcastThumbnail
                          asset={asset}
                          kind={item.itemType === 'ad_pod' ? 'ad' : item.itemType === 'bumper' ? 'bumper' : undefined}
                          compact
                          className="h-9 w-16 rounded border border-black/30 shrink-0"
                        />
                        <span className="font-mono text-[10px] opacity-90">
                          {item.itemType === 'ad_pod' ? 'SCTE-35' : `${formatDuration(item.durationSec)}`}
                        </span>
                      </div>

                      {canTrim && (
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedProgItemId(item.id);
                            startClipTrimDrag(item.id, e.clientX);
                          }}
                          title="Arrastra el borde derecho para recortar o extender el clip (no destructivo)"
                          className="absolute top-0 right-0 bottom-0 w-2 cursor-ew-resize bg-white/15 hover:bg-amber-400/80 transition-colors"
                        />
                      )}
                    </div>
                  );
                })}

                {programMath.fillerSec > 0 && (
                  <div
                    style={{
                      width: `${Math.max(8, (programMath.fillerSec / Math.max(1, programMath.targetSec, programMath.contentSec)) * 100)}%`,
                      minWidth: '95px',
                    }}
                    className="hatched-slate flex flex-col justify-between rounded border border-amber-800/60 p-1.5 text-[11px] font-bold text-slate-950"
                  >
                    <span className="truncate">[End Slate / Libre: {formatDuration(programMath.fillerSec)}]</span>
                    <span className="font-mono text-[10px]">Espacio p/ Slate o Tanda</span>
                  </div>
                )}

                {/* Draggable Right Edge Container Resize Handle (5m steps) */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    startContainerResizeDrag(e.clientX);
                  }}
                  title="Arrastra hacia la derecha o izquierda para estirar o encoger el contenedor en saltos de 5 min"
                  className="absolute top-0 right-0 bottom-0 w-3.5 cursor-ew-resize bg-[#2F6FED] hover:bg-blue-400 flex items-center justify-center shadow"
                >
                  <span className="h-8 w-0.5 rounded bg-white/90" />
                </div>
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                Arrastra el tirador azul derecho del contenedor para estirarlo/encogerlo en múltiplos de 5m (si lo reduces, recorta el clip interno sin alterar el original), o arrastra el borde derecho de cada clip.
              </div>
            </div>
          </div>

          {/* Bottom Split: Available Segments & Pods + SCTE-35 Validation */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Segmentos y Tandas Disponibles</span>
                <div className="flex items-center gap-1 normal-case">
                  <button
                    type="button"
                    onClick={() => setProgSourceTab('segments')}
                    className={`rounded px-2.5 py-0.5 text-[11px] font-semibold ${
                      progSourceTab === 'segments' ? 'bg-[#2F6FED] text-white' : 'bg-[#626C7C] text-slate-200'
                    }`}
                  >
                    Segmentos y Clips
                  </button>
                  <button
                    type="button"
                    onClick={() => setProgSourceTab('pods')}
                    className={`rounded px-2.5 py-0.5 text-[11px] font-semibold ${
                      progSourceTab === 'pods' ? 'bg-[#2F6FED] text-white' : 'bg-[#626C7C] text-slate-200'
                    }`}
                  >
                    Tandas (30s–120s)
                  </button>
                </div>
              </div>

              <div className="max-h-[280px] overflow-auto divide-y divide-slate-300 dark:divide-[#2B3342] bg-white dark:bg-[#131820] text-xs">
                {progSourceTab === 'segments' ? (
                  <>
                    {allVirtualSegments.map((seg) => {
                      const added = draftProgram.items.some((i) => i.segmentId === seg.segmentId);
                      return (
                        <div key={seg.id} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{seg.title}</div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              in={seg.inSec}s · out={seg.outSec}s ({formatDuration(seg.durationSec)})
                              {added ? ' · añadido' : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next: ProgramSlotItem = {
                                id: `psi-${Date.now()}`,
                                itemType: 'virtual_segment',
                                assetId: seg.assetId,
                                segmentId: seg.segmentId,
                                title: seg.title,
                                durationSec: seg.durationSec,
                                inSec: seg.inSec,
                                outSec: seg.outSec,
                              };
                              addItemWithAutoFiveMin(next);
                            }}
                            className="rounded border border-slate-500 bg-[#626C7C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 shrink-0"
                          >
                            + Añadir
                          </button>
                        </div>
                      );
                    })}
                    {state.sources.map((asset) => {
                      const cues = state.cues[asset.id];
                      const effectiveSec = computeEditedSpanDuration(0, asset.durationSec, cues?.hiddenRanges);
                      const hiddenCutSec = Math.max(0, asset.durationSec - effectiveSec);
                      return (
                        <div key={asset.id} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <BroadcastThumbnail
                              asset={asset}
                              compact
                              className="h-8 w-14 rounded border border-slate-400 dark:border-slate-600 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{asset.title}</div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                {formatDuration(effectiveSec)} ({effectiveSec}s) · {asset.kind}
                                {hiddenCutSec > 0 ? ` · Editado (-${hiddenCutSec}s ocultos)` : ''}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next: ProgramSlotItem = {
                                id: `psi-${Date.now()}`,
                                itemType: asset.kind === 'bumper' ? 'bumper' : 'asset',
                                assetId: asset.id,
                                title: asset.title,
                                durationSec: effectiveSec,
                                inSec: 0,
                                outSec: asset.durationSec,
                              };
                              addItemWithAutoFiveMin(next);
                            }}
                            className="rounded border border-slate-500 bg-[#626C7C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 shrink-0"
                          >
                            + Añadir
                          </button>
                        </div>
                      );
                    })}
                  </>
                ) : (
                  state.ad.pods.map((pod) => (
                    <div key={pod.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{pod.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDuration(pod.targetDurationSec)} ({pod.targetDurationSec}s) · SCTE #{pod.scte35.spliceEventId} · {pod.scte35.upid}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next: ProgramSlotItem = {
                            id: `psi-${Date.now()}`,
                            itemType: 'ad_pod',
                            podId: pod.id,
                            title: pod.name,
                            durationSec: pod.targetDurationSec,
                            scteEmitCueOut: true,
                            scteEmitCueIn: true,
                            scteEventId: String(pod.scte35.spliceEventId),
                          };
                          addItemWithAutoFiveMin(next);
                        }}
                        className="rounded border border-slate-500 bg-[#626C7C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
                      >
                        + Añadir Tanda
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Right Inspector: SCTE-35 Cue & Block Validation */}
            <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Validación SCTE-35 y Bloque</span>
              </div>

              <div className="p-4 space-y-3 text-xs flex-1 flex flex-col justify-between">
                {selectedProgItem ? (
                  <div className="space-y-3">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Bloque Seleccionado: {selectedProgItem.title} ({selectedProgItem.durationSec}s)
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Categoría Programa:</span>
                        <input
                          type="text"
                          value={draftProgram.category}
                          onChange={(e) => setDraftProgram((p) => ({ ...p, category: e.target.value }))}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Rating:</span>
                        <select
                          value={draftProgram.rating}
                          onChange={(e) =>
                            setDraftProgram((p) => ({ ...p, rating: e.target.value as ContentRating }))
                          }
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1 text-slate-900 dark:text-slate-100"
                        >
                          {RATINGS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">Marcadores SCTE-35:</div>
                      <label className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={selectedProgItem.scteEmitCueOut ?? selectedProgItem.itemType === 'ad_pod'}
                          onChange={(e) =>
                            setDraftProgram((p) => ({
                              ...p,
                              items: p.items.map((i) =>
                                i.id === selectedProgItem.id ? { ...i, scteEmitCueOut: e.target.checked } : i
                              ),
                            }))
                          }
                          className="accent-[#2F6FED]"
                        />
                        Emitir CUE-OUT Splice Insert ({state.metadataConfig.scte35DefaultPreRollSec}s pre-roll)
                      </label>
                      <label className="flex items-center gap-2 text-slate-800 dark:text-slate-200">
                        <input
                          type="checkbox"
                          checked={selectedProgItem.scteEmitCueIn ?? selectedProgItem.itemType === 'ad_pod'}
                          onChange={(e) =>
                            setDraftProgram((p) => ({
                              ...p,
                              items: p.items.map((i) =>
                                i.id === selectedProgItem.id ? { ...i, scteEmitCueIn: e.target.checked } : i
                              ),
                            }))
                          }
                          className="accent-[#2F6FED]"
                        />
                        Emitir CUE-IN Return al finalizar tanda
                      </label>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Event ID Asociado:</span>
                      <input
                        type="text"
                        value={selectedProgItem.scteEventId ?? 'EM-C01-P1'}
                        onChange={(e) =>
                          setDraftProgram((p) => ({
                            ...p,
                            items: p.items.map((i) =>
                              i.id === selectedProgItem.id ? { ...i, scteEventId: e.target.value } : i
                            ),
                          }))
                        }
                        className="w-40 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 font-mono text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-600 dark:text-slate-400">
                    Añade un bloque desde la lista izquierda para validarlo.
                  </p>
                )}

                <div className="space-y-1 border-t border-slate-300 dark:border-[#333C4D] pt-2.5">
                  <div className="flex items-center gap-1.5 font-semibold text-[#2E8B57] dark:text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    <span>
                      Validación: Contenedor {draftProgram.targetMinutes}m ·{' '}
                      {programMath.fillerSec > 0
                        ? `Auto-Slate +${programMath.fillerSec}s`
                        : programMath.overflowSec > 0
                          ? `Exceso +${programMath.overflowSec}s`
                          : 'Cierre exacto'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Las tandas y segmentos cumplen la frontera múltiplo de 5 minutos para la parrilla diaria.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 9: AD PODS, CAMPAIGNS & TRIGGERS MANAGER (09_Gestor_de_Tandas) */}
      {subTab === 'campaigns' && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
          {/* Left Column: Switcher + List */}
          <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
            <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
              <span>Campañas, Tandas y Triggers (lab/ad/)</span>
            </div>

            <div className="p-3 space-y-2.5 flex-1 flex flex-col">
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['pods', 'Tandas'],
                    ['campaigns', 'Campañas'],
                    ['triggers', 'Triggers'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setMgrTab(k)}
                    className={`rounded border py-1.5 text-xs font-semibold transition-colors ${
                      mgrTab === k
                        ? 'border-[#2F6FED] bg-[#243247] text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#232A36] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#2D3545]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="relative">
                <input
                  type="text"
                  value={mgrSearch}
                  onChange={(e) => setMgrSearch(e.target.value)}
                  placeholder="Buscar playlists o reglas..."
                  className="w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-3 py-1.5 pr-8 text-xs text-slate-900 dark:text-slate-100"
                />
                <Search className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
              </div>

              <div className="flex-1 max-h-[380px] overflow-auto divide-y divide-slate-300 dark:divide-[#2B3342] rounded border border-slate-300 dark:border-[#333C4D] bg-white dark:bg-[#131820]">
                {mgrTab === 'campaigns' &&
                  draftCampaigns
                    .filter((c) => c.name.toLowerCase().includes(mgrSearch.toLowerCase()))
                    .map((camp) => {
                      const cursor = state.ad.cursors[camp.id];
                      const isSel = camp.id === selectedCampaign?.id;
                      return (
                        <div
                          key={camp.id}
                          onClick={() => setSelectedCampaignId(camp.id)}
                          className={`flex cursor-pointer items-center justify-between gap-2 p-2.5 text-xs ${
                            isSel
                              ? 'bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-500'
                              : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <BroadcastThumbnail
                              theme="ad_cafe"
                              compact
                              className="h-12 w-20 rounded border border-slate-400 dark:border-slate-600 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{camp.name}</div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-400">{camp.advertiser}</div>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                Serves: {cursor?.totalServes ?? camp.deliveredImpressions} · Cursor #{cursor?.lastCreativeIndex ?? 0}
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold text-white ${
                                camp.active ? 'bg-[#2E8B57]' : 'bg-slate-500'
                              }`}
                            >
                              {camp.active ? 'Active' : 'Paused'}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = draftCampaigns.map((c) =>
                                  c.id === camp.id ? { ...c, active: !c.active } : c
                                );
                                setDraftCampaigns(next);
                                onSaveAdConfig({ campaigns: next });
                              }}
                              className="rounded border border-slate-400 dark:border-slate-600 bg-slate-100 dark:bg-[#2A313D] px-2 py-0.5 text-[10px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#363E4D]"
                            >
                              {camp.active ? 'Pausar' : 'Activar'}
                            </button>
                          </div>
                        </div>
                      );
                    })}

                {mgrTab === 'pods' &&
                  state.ad.pods.map((pod) => (
                    <div key={pod.id} className="flex items-center justify-between gap-2 p-2.5 text-xs">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{pod.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDuration(pod.targetDurationSec)} · SCTE #{pod.scte35.spliceEventId}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPodId(pod.id);
                          onChangeSubTab('pods');
                        }}
                        className="rounded border border-slate-400 dark:border-slate-600 bg-slate-100 dark:bg-[#2A313D] px-2.5 py-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#363E4D]"
                      >
                        Editar
                      </button>
                    </div>
                  ))}

                {mgrTab === 'triggers' &&
                  draftTriggers.map((trig) => (
                    <div
                      key={trig.id}
                      onClick={() => setSelectedTriggerId(trig.id)}
                      className={`flex cursor-pointer items-center justify-between gap-2 p-2.5 text-xs ${
                        trig.id === selectedTriggerId
                          ? 'bg-blue-50 dark:bg-blue-950/50'
                          : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-10 w-16 items-center justify-center rounded bg-black font-mono text-[10px] font-bold text-white">
                          {trig.triggerType}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{trig.name}</div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            SegID {trig.segmentationTypeId} · {trig.tagFormat}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const next = draftTriggers.map((t) =>
                            t.id === trig.id ? { ...t, enabled: !t.enabled } : t
                          );
                          setDraftTriggers(next);
                          onSaveAdConfig({ triggers: next });
                        }}
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          trig.enabled ? 'bg-amber-500 text-slate-950' : 'bg-slate-500 text-white'
                        }`}
                      >
                        {trig.enabled ? 'Armed' : 'Off'}
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          </div>

          {/* Right Column: Selected Campaign & Trigger Inspector */}
          <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
            <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
              <span>Inspector de Campaña y Trigger Seleccionado</span>
            </div>

            <div className="p-4 space-y-3 text-xs flex-1 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-start">
                  <div className="sm:col-span-6 overflow-hidden rounded border border-slate-700 bg-black">
                    <div className="relative aspect-video w-full">
                      <BroadcastThumbnail
                        asset={selectedCreativeAsset}
                        title={selectedCampaign?.name}
                        className="h-full w-full"
                      />
                      <span className="absolute right-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white">
                        16:9
                      </span>
                    </div>
                  </div>
                  <div className="sm:col-span-6 space-y-2">
                    <label className="block">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Nombre de Campaña:</span>
                      <input
                        type="text"
                        value={selectedCampaign?.name ?? ''}
                        onChange={(e) =>
                          selectedCampaign &&
                          setDraftCampaigns((prev) =>
                            prev.map((c) => (c.id === selectedCampaign.id ? { ...c, name: e.target.value } : c))
                          )
                        }
                        className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-medium text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      Creativo activo: {selectedCreativeForCampaign?.title ?? '—'} (
                      {selectedCreativeForCampaign?.durationSec ?? 30}s)
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSaveAdConfig({ campaigns: draftCampaigns, triggers: draftTriggers })}
                      className="rounded bg-[#2F6FED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                    >
                      Guardar Cambios de Campaña
                    </button>
                  </div>
                </div>

                <div className="space-y-2 border-t border-slate-300 dark:border-[#333C4D] pt-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Tanda Asignada:</span>
                    <span className="rounded bg-[#626C7C] px-2.5 py-1 font-mono text-white">
                      {state.ad.pods[0]?.name} ({state.ad.pods[0]?.targetDurationSec}s)
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Punto de Corte No Destructivo:
                    </span>
                    <button
                      type="button"
                      onClick={() => setMgrNonDestructive((v) => !v)}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        mgrNonDestructive ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {mgrNonDestructive ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Insertar Slate Automático si queda vacío:
                    </span>
                    <button
                      type="button"
                      onClick={() => setMgrAutoSlate((v) => !v)}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        mgrAutoSlate ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {mgrAutoSlate ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                    <label className="block">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Splice Event ID:</span>
                      <input
                        type="text"
                        value={mgrSpliceEventId}
                        onChange={(e) => setMgrSpliceEventId(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 font-mono text-slate-900 dark:text-slate-100"
                      />
                    </label>
                    <label className="flex items-end gap-2 pb-1.5 text-slate-800 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={mgrOutOfNetwork}
                        onChange={(e) => setMgrOutOfNetwork(e.target.checked)}
                        className="accent-[#2F6FED]"
                      />
                      Out-of-Network Cue-In/Out
                    </label>
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-300 dark:border-[#333C4D] pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-[#2E8B57] dark:text-emerald-400 font-semibold">
                  Estado Entrega: last-delivery.json OK (Pod {state.ad.lastDelivery.lastPodId ?? '—'})
                </span>
                <span className="text-[#2E8B57] dark:text-emerald-400 font-semibold">
                  SCTE #{state.ad.lastDelivery.lastScteEventId ?? '—'} Listo
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
