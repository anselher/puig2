import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  Edit3,
  EyeOff,
  FolderPlus,
  Lock,
  MoveHorizontal,
  Pause,
  Play,
  Plus,
  Scissors,
  Search,
  SkipBack,
  SkipForward,
  Trash2,
  Tv,
  Upload,
} from 'lucide-react';
import type {
  ContentRating,
  CueNode,
  FrameRateMode,
  HiddenRange,
  LabWorkspaceState,
  MediaAsset,
  MediaKind,
  VirtualSegment,
} from '../types/playout';
import { formatDuration, mediaKindLabel } from '../utils/formatters';
import { BroadcastThumbnail } from './BroadcastThumbnail';

interface CatalogSectionProps {
  state: LabWorkspaceState;
  subTab: 'ingest' | 'library' | 'marker';
  onChangeSubTab: (tab: 'ingest' | 'library' | 'marker') => void;
  onGoNextStep: () => void;
  onIngest: (formData: FormData) => Promise<void>;
  onRenameAsset: (payload: {
    assetId: string;
    title: string;
    slug: string;
    category: string;
    tags: string[];
    rating: ContentRating;
    durationSec?: number;
    resolution?: string;
    fps?: number;
    frameRateMode?: FrameRateMode;
    segmentDurationSec?: number;
  }) => Promise<void>;
  onNormalizeProfile: (assetIds?: string[]) => Promise<void>;
  onSaveCues: (
    assetId: string,
    segments: VirtualSegment[],
    nodes: CueNode[],
    hiddenRanges?: HiddenRange[]
  ) => Promise<void>;
  busy: boolean;
}

const RATINGS: ContentRating[] = ['TV-Y', 'TV-G', 'TV-PG', 'TV-14', 'ATP', '+13', '+16', '+18'];
const KINDS: MediaKind[] = ['long_vod', 'program', 'ad', 'promo', 'bumper', 'slate'];

export const CatalogSection: React.FC<CatalogSectionProps> = ({
  state,
  subTab,
  onChangeSubTab,
  onGoNextStep,
  onIngest,
  onRenameAsset,
  onNormalizeProfile,
  onSaveCues,
  busy,
}) => {
  // Shared selection
  const [selectedAssetId, setSelectedAssetId] = useState<string>(state.sources[0]?.id ?? '');
  const prevSourceCountRef = useRef<number>(state.sources.length);
  useEffect(() => {
    if (state.sources.length > prevSourceCountRef.current && state.sources[0]) {
      setSelectedAssetId(state.sources[0].id);
      setMarkerAssetId(state.sources[0].id);
    }
    prevSourceCountRef.current = state.sources.length;
  }, [state.sources]);

  const selectedAsset = useMemo(
    () => state.sources.find((a) => a.id === selectedAssetId) ?? state.sources[0],
    [state.sources, selectedAssetId]
  );

  const channelTargetRes = state.metadataConfig.targetResolution || '1280x720';
  const channelTargetFps = state.metadataConfig.targetFps || 30;
  const channelTargetRateMode: FrameRateMode = state.metadataConfig.targetFrameRateMode || 'CFR';
  const channelTargetSeg = state.metadataConfig.hlsSegmentDurationSec || 4;

  const profileIssueByAssetId = useMemo(() => {
    const map = new Map<string, (typeof state.profileAudit)[number]>();
    for (const issue of state.profileAudit) {
      map.set(issue.assetId, issue);
    }
    return map;
  }, [state.profileAudit]);

  // Ingest / Dropzone state
  const [dragOver, setDragOver] = useState(false);
  const [showIngestForm, setShowIngestForm] = useState(false);
  const [ingestTitle, setIngestTitle] = useState('');
  const [ingestSlug, setIngestSlug] = useState('');
  const [ingestKind, setIngestKind] = useState<MediaKind>('program');
  const [ingestCategory, setIngestCategory] = useState('Variedades y Cultura');
  const [ingestTags, setIngestTags] = useState('Cultura, Estreno');
  const [ingestRating, setIngestRating] = useState<ContentRating>('TV-PG');
  const [ingestDuration, setIngestDuration] = useState('900');
  const [ingestResolution, setIngestResolution] = useState(channelTargetRes);
  const [ingestFps, setIngestFps] = useState(String(channelTargetFps));
  const [ingestFrameRateMode, setIngestFrameRateMode] = useState<FrameRateMode>(channelTargetRateMode);
  const [ingestSegmentSec, setIngestSegmentSec] = useState(String(channelTargetSeg));
  const [ingestFile, setIngestFile] = useState<File | null>(null);

  // Inspector edit state for selected clip
  const [editTitle, setEditTitle] = useState(selectedAsset?.title ?? '');
  const [editSlug, setEditSlug] = useState(selectedAsset?.slug ?? '');
  const [editCategory, setEditCategory] = useState(selectedAsset?.category ?? '');
  const [editTags, setEditTags] = useState<string[]>(selectedAsset?.tags ?? []);
  const [newTagInput, setNewTagInput] = useState('');
  const [editRating, setEditRating] = useState<ContentRating>(selectedAsset?.rating ?? 'ATP');
  const [editDuration, setEditDuration] = useState(String(selectedAsset?.durationSec ?? 60));
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewSec, setPreviewSec] = useState(0);

  useEffect(() => {
    if (!selectedAsset) return;
    setEditTitle(selectedAsset.title);
    setEditSlug(selectedAsset.slug);
    setEditCategory(selectedAsset.category);
    setEditTags(selectedAsset.tags);
    setEditRating(selectedAsset.rating);
    setEditDuration(String(selectedAsset.durationSec));
    setPreviewSec(0);
    setPreviewPlaying(false);
  }, [selectedAsset?.id]);

  // Videoteca filters
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | MediaKind>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [ratingFilter, setRatingFilter] = useState<'all' | ContentRating>('all');
  const [nodeFilter, setNodeFilter] = useState<'all' | 'has_nodes' | 'long_only'>('all');

  // Long clip marker state
  const longAssets = useMemo(
    () => state.sources.filter((a) => a.durationSec >= 120),
    [state.sources]
  );
  const [markerAssetId, setMarkerAssetId] = useState<string>(
    longAssets[0]?.id ?? state.sources[0]?.id ?? ''
  );
  const markerAsset = useMemo(
    () => state.sources.find((a) => a.id === markerAssetId) ?? longAssets[0] ?? state.sources[0],
    [state.sources, longAssets, markerAssetId]
  );
  const [draftSegments, setDraftSegments] = useState<VirtualSegment[]>(
    () => state.cues[markerAsset?.id ?? '']?.segments ?? []
  );
  const [draftNodes, setDraftNodes] = useState<CueNode[]>(
    () => state.cues[markerAsset?.id ?? '']?.nodes ?? []
  );
  const [draftHiddenRanges, setDraftHiddenRanges] = useState<HiddenRange[]>(
    () => state.cues[markerAsset?.id ?? '']?.hiddenRanges ?? []
  );
  const [selectedMarkerKind, setSelectedMarkerKind] = useState<'node' | 'segment' | 'hidden'>('node');
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    state.cues[markerAsset?.id ?? '']?.nodes[0]?.id ?? ''
  );
  const [selectedSegId, setSelectedSegId] = useState<string>(
    state.cues[markerAsset?.id ?? '']?.segments[0]?.id ?? ''
  );
  const [selectedHiddenId, setSelectedHiddenId] = useState<string>(
    state.cues[markerAsset?.id ?? '']?.hiddenRanges?.[0]?.id ?? ''
  );
  const [nonDestructiveLock, setNonDestructiveLock] = useState(true);

  // Step 2 real-time player + interactive timeline drag/resize state
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [markerPlaying, setMarkerPlaying] = useState<boolean>(false);
  const [previewEditedMode, setPreviewEditedMode] = useState<boolean>(true);
  const [breakVisualMode, setBreakVisualMode] = useState<'slate' | 'black'>('slate');
  const [markInSec, setMarkInSec] = useState<number | null>(null);
  const [activeBreakState, setActiveBreakState] = useState<{
    node: CueNode;
    remainingSec: number;
  } | null>(null);
  const [dragOp, setDragOp] = useState<
    | null
    | { kind: 'playhead' }
    | {
        kind: 'hidden';
        id: string;
        mode: 'move' | 'left' | 'right';
        startX: number;
        origStart: number;
        origEnd: number;
      }
    | {
        kind: 'node';
        id: string;
        startX: number;
        origAt: number;
      }
  >(null);

  const markerVideoRef = useRef<HTMLVideoElement | null>(null);
  const markerTimelineRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<number>(0);
  const prevPlayheadRef = useRef<number>(0);
  const lastTriggeredNodeIdRef = useRef<string | null>(null);
  const draftHiddenRef = useRef<HiddenRange[]>(draftHiddenRanges);
  const draftNodesRef = useRef<CueNode[]>(draftNodes);
  const previewEditedRef = useRef<boolean>(previewEditedMode);
  const markerAssetRef = useRef<MediaAsset | undefined>(markerAsset);

  draftHiddenRef.current = draftHiddenRanges;
  draftNodesRef.current = draftNodes;
  previewEditedRef.current = previewEditedMode;
  markerAssetRef.current = markerAsset;

  useEffect(() => {
    if (!markerAsset) return;
    const entry = state.cues[markerAsset.id];
    setDraftSegments(entry?.segments ?? []);
    setDraftNodes(entry?.nodes ?? []);
    setDraftHiddenRanges(entry?.hiddenRanges ?? []);
    setSelectedNodeId(entry?.nodes[0]?.id ?? '');
    setSelectedSegId(entry?.segments[0]?.id ?? '');
    setSelectedHiddenId(entry?.hiddenRanges?.[0]?.id ?? '');
    setMarkerPlaying(false);
    setActiveBreakState(null);
    setMarkInSec(null);
    setPlayheadSec(0);
    playheadRef.current = 0;
    prevPlayheadRef.current = 0;
    lastTriggeredNodeIdRef.current = null;
  }, [markerAsset?.id, state.cues]);

  useEffect(() => {
    if (subTab !== 'marker') {
      setMarkerPlaying(false);
      setActiveBreakState(null);
    }
  }, [subTab]);

  const [markerVideoError, setMarkerVideoError] = useState<string | null>(null);

  useEffect(() => {
    setMarkerVideoError(null);
  }, [markerAsset?.id, markerAsset?.mediaUrl]);

  // Sync HTML5 <video> element playback with markerPlaying & activeBreakState
  useEffect(() => {
    const vid = markerVideoRef.current;
    if (!vid || !markerAsset?.mediaUrl) return;
    if (subTab === 'marker' && markerPlaying && !activeBreakState) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [subTab, markerPlaying, activeBreakState, markerAsset?.id, markerAsset?.mediaUrl]);

  const toggleMarkerPlay = () => {
    setMarkerPlaying((prev) => {
      const next = !prev;
      const vid = markerVideoRef.current;
      if (vid && markerAsset?.mediaUrl) {
        if (next && !activeBreakState) {
          if (vid.ended || (markerAsset.durationSec > 0 && playheadRef.current >= markerAsset.durationSec - 0.1)) {
            vid.currentTime = 0;
            playheadRef.current = 0;
            prevPlayheadRef.current = 0;
            setPlayheadSec(0);
          }
          vid.play().catch((err) => {
            setMarkerVideoError(err instanceof Error ? err.message : 'No se pudo iniciar la reproducción.');
          });
        } else {
          vid.pause();
        }
      }
      return next;
    });
  };

  // Real-time playback & Ad Break / Slate countdown timer
  useEffect(() => {
    if (subTab !== 'marker' || !markerPlaying) return;

    if (activeBreakState) {
      const breakTimer = window.setInterval(() => {
        setActiveBreakState((prev) => {
          if (!prev) return null;
          const nextRem = Math.round((prev.remainingSec - 0.25) * 100) / 100;
          if (nextRem <= 0) return null;
          return { ...prev, remainingSec: nextRem };
        });
      }, 250);
      return () => window.clearInterval(breakTimer);
    }

    const playTimer = window.setInterval(() => {
      const asset = markerAssetRef.current;
      if (!asset) return;
      const dur = asset.durationSec;
      const vid = markerVideoRef.current;

      let nextSec =
        asset.mediaUrl && vid
          ? vid.currentTime
          : Math.min(dur, playheadRef.current + 0.25);

      if (previewEditedRef.current) {
        // Skip any hidden ranges automatically
        const sortedHidden = [...draftHiddenRef.current].sort((a, b) => a.startSec - b.startSec);
        for (const h of sortedHidden) {
          if (nextSec >= h.startSec && nextSec < h.endSec) {
            nextSec = Math.min(dur, h.endSec);
            prevPlayheadRef.current = nextSec;
            if (vid && asset.mediaUrl) {
              vid.currentTime = nextSec;
            }
          }
        }

        // Check if playback crossed any Ad Break / Slate node
        const sortedNodes = [...draftNodesRef.current].sort((a, b) => a.atSec - b.atSec);
        const crossedNode = sortedNodes.find(
          (n) =>
            n.atSec > prevPlayheadRef.current &&
            n.atSec <= nextSec &&
            lastTriggeredNodeIdRef.current !== n.id
        );
        if (crossedNode) {
          playheadRef.current = crossedNode.atSec;
          prevPlayheadRef.current = crossedNode.atSec;
          setPlayheadSec(crossedNode.atSec);
          if (vid && asset.mediaUrl) {
            vid.currentTime = crossedNode.atSec;
            vid.pause();
          }
          lastTriggeredNodeIdRef.current = crossedNode.id;
          setSelectedMarkerKind('node');
          setSelectedNodeId(crossedNode.id);
          setActiveBreakState({ node: crossedNode, remainingSec: crossedNode.durationSec });
          return;
        }
      }

      if ((asset.mediaUrl && vid?.ended) || nextSec >= dur) {
        const finalSec = asset.mediaUrl && vid && Number.isFinite(vid.duration) ? Math.min(dur, vid.duration) : dur;
        playheadRef.current = finalSec;
        prevPlayheadRef.current = finalSec;
        setPlayheadSec(finalSec);
        setMarkerPlaying(false);
        if (vid && asset.mediaUrl) vid.pause();
        return;
      }

      if (lastTriggeredNodeIdRef.current) {
        const lastNode = draftNodesRef.current.find((n) => n.id === lastTriggeredNodeIdRef.current);
        if (!lastNode || nextSec - lastNode.atSec > 1) {
          lastTriggeredNodeIdRef.current = null;
        }
      }

      prevPlayheadRef.current = nextSec;
      playheadRef.current = nextSec;
      setPlayheadSec(nextSec);
    }, 250);

    return () => window.clearInterval(playTimer);
  }, [subTab, markerPlaying, Boolean(activeBreakState)]);

  const seekMarker = (targetSec: number) => {
    const asset = markerAssetRef.current;
    if (!asset) return;
    const clamped = Math.max(0, Math.min(asset.durationSec, targetSec));
    playheadRef.current = clamped;
    prevPlayheadRef.current = clamped;
    lastTriggeredNodeIdRef.current = null;
    setActiveBreakState(null);
    setPlayheadSec(clamped);
    if (markerVideoRef.current && asset.mediaUrl) {
      markerVideoRef.current.currentTime = clamped;
    }
  };

  // Pointer drag & resize across the Master Clip Timeline
  useEffect(() => {
    if (!dragOp) return;

    const handleMove = (e: PointerEvent) => {
      const el = markerTimelineRef.current;
      const asset = markerAssetRef.current;
      if (!el || !asset) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const dur = Math.max(1, asset.durationSec);

      if (dragOp.kind === 'playhead') {
        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        seekMarker(Math.round(frac * dur));
        return;
      }

      const deltaSec = Math.round(((e.clientX - dragOp.startX) / rect.width) * dur);

      if (dragOp.kind === 'hidden') {
        setDraftHiddenRanges((prev) =>
          prev.map((h) => {
            if (h.id !== dragOp.id) return h;
            if (dragOp.mode === 'move') {
              const span = Math.max(1, dragOp.origEnd - dragOp.origStart);
              const startSec = Math.max(0, Math.min(dur - span, dragOp.origStart + deltaSec));
              return { ...h, startSec, endSec: startSec + span };
            }
            if (dragOp.mode === 'left') {
              const startSec = Math.max(0, Math.min(dragOp.origEnd - 1, dragOp.origStart + deltaSec));
              return { ...h, startSec };
            }
            const endSec = Math.max(dragOp.origStart + 1, Math.min(dur, dragOp.origEnd + deltaSec));
            return { ...h, endSec };
          })
        );
      } else if (dragOp.kind === 'node') {
        const atSec = Math.max(1, Math.min(Math.max(1, dur - 1), dragOp.origAt + deltaSec));
        setDraftNodes((prev) => prev.map((n) => (n.id === dragOp.id ? { ...n, atSec } : n)));
      }
    };

    const handleUp = () => {
      if (dragOp.kind === 'hidden') {
        setDraftHiddenRanges((prev) => [...prev].sort((a, b) => a.startSec - b.startSec));
      } else if (dragOp.kind === 'node') {
        setDraftNodes((prev) => [...prev].sort((a, b) => a.atSec - b.atSec));
      }
      setDragOp(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragOp]);

  const categories = useMemo(
    () => Array.from(new Set(state.sources.map((s) => s.category))),
    [state.sources]
  );

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.sources.filter((asset) => {
      if (kindFilter !== 'all' && asset.kind !== kindFilter) return false;
      if (categoryFilter !== 'all' && asset.category !== categoryFilter) return false;
      if (ratingFilter !== 'all' && asset.rating !== ratingFilter) return false;
      const nodeCount = state.cues[asset.id]?.nodes.length ?? 0;
      if (nodeFilter === 'has_nodes' && nodeCount === 0) return false;
      if (nodeFilter === 'long_only' && asset.durationSec < 300) return false;
      if (!q) return true;
      return (
        asset.title.toLowerCase().includes(q) ||
        asset.slug.toLowerCase().includes(q) ||
        asset.id.toLowerCase().includes(q) ||
        asset.category.toLowerCase().includes(q) ||
        asset.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [state.sources, state.cues, search, kindFilter, categoryFilter, ratingFilter, nodeFilter]);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    setIngestFile(file);
    setShowIngestForm(true);
    setIngestTitle(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
    const videoEl = document.createElement('video');
    videoEl.preload = 'metadata';
    const url = URL.createObjectURL(file);
    videoEl.onloadedmetadata = () => {
      if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        setIngestDuration(String(Math.round(videoEl.duration)));
      }
      URL.revokeObjectURL(url);
    };
    videoEl.onerror = () => URL.revokeObjectURL(url);
    videoEl.src = url;
  };

  const submitIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    fd.append('title', ingestTitle);
    if (ingestSlug.trim()) fd.append('slug', ingestSlug.trim());
    fd.append('kind', ingestKind);
    fd.append('category', ingestCategory);
    fd.append('tags', ingestTags);
    fd.append('rating', ingestRating);
    fd.append('durationSec', ingestDuration);
    fd.append('resolution', ingestResolution);
    fd.append('fps', ingestFps);
    fd.append('frameRateMode', ingestFrameRateMode);
    fd.append('segmentDurationSec', ingestSegmentSec);
    if (ingestFile) fd.append('file', ingestFile);
    await onIngest(fd);
    setIngestTitle('');
    setIngestSlug('');
    setIngestFile(null);
    setShowIngestForm(false);
  };

  const saveInspectorMeta = async () => {
    if (!selectedAsset) return;
    await onRenameAsset({
      assetId: selectedAsset.id,
      title: editTitle,
      slug: editSlug,
      category: editCategory,
      tags: editTags,
      rating: editRating,
      durationSec: Number(editDuration),
    });
  };

  const selectedNode = useMemo(
    () => draftNodes.find((n) => n.id === selectedNodeId) ?? draftNodes[0],
    [draftNodes, selectedNodeId]
  );

  const selectedSeg = useMemo(
    () => draftSegments.find((s) => s.id === selectedSegId) ?? draftSegments[0],
    [draftSegments, selectedSegId]
  );

  const selectedHidden = useMemo(
    () => draftHiddenRanges.find((h) => h.id === selectedHiddenId) ?? draftHiddenRanges[0],
    [draftHiddenRanges, selectedHiddenId]
  );

  const hiddenStats = useMemo(() => {
    const dur = markerAsset?.durationSec ?? 0;
    const normalized = draftHiddenRanges
      .map((h) => ({
        startSec: Math.max(0, Math.min(dur - 1, Math.round(h.startSec))),
        endSec: Math.max(1, Math.min(dur, Math.round(h.endSec))),
      }))
      .filter((h) => h.endSec > h.startSec)
      .sort((a, b) => a.startSec - b.startSec);

    const merged: Array<{ startSec: number; endSec: number }> = [];
    for (const r of normalized) {
      const last = merged[merged.length - 1];
      if (!last || r.startSec > last.endSec) merged.push({ ...r });
      else last.endSec = Math.max(last.endSec, r.endSec);
    }
    const hiddenSec = merged.reduce((sum, r) => sum + (r.endSec - r.startSec), 0);
    const editedSec = Math.max(1, dur - hiddenSec);
    return { hiddenSec, editedSec };
  }, [draftHiddenRanges, markerAsset?.durationSec]);

  const addQuickNode = (atOverrideSec?: number, nodeType: CueNode['type'] = 'ad_break') => {
    if (!markerAsset) return;
    const defaultAt = Math.round(markerAsset.durationSec / 2);
    const atSec = Math.max(
      1,
      Math.min(Math.max(1, markerAsset.durationSec - 1), Math.round(atOverrideSec ?? defaultAt))
    );
    const pod = state.ad.pods[0];
    const next: CueNode = {
      id: `node-${Date.now().toString().slice(-5)}`,
      atSec,
      type: nodeType,
      podId: nodeType === 'ad_break' ? pod?.id : undefined,
      durationSec: nodeType === 'ad_break' ? (pod?.targetDurationSec ?? 90) : 15,
      scte35EventId: String(4300 + draftNodes.length),
      note: nodeType === 'ad_break' ? 'Corte comercial no destructivo' : 'Slate / Espacio técnico',
    };
    setDraftNodes((prev) => [...prev, next].sort((a, b) => a.atSec - b.atSec));
    setSelectedMarkerKind('node');
    setSelectedNodeId(next.id);
  };

  const addQuickSegment = (rangeOverride?: { inSec: number; outSec: number }) => {
    if (!markerAsset) return;
    const lastOut = draftSegments.length > 0 ? draftSegments[draftSegments.length - 1].outSec : 0;
    const inSec = rangeOverride
      ? Math.max(0, Math.min(markerAsset.durationSec - 1, Math.round(rangeOverride.inSec)))
      : Math.min(markerAsset.durationSec - 30, lastOut);
    const outSec = rangeOverride
      ? Math.max(inSec + 1, Math.min(markerAsset.durationSec, Math.round(rangeOverride.outSec)))
      : Math.min(markerAsset.durationSec, inSec + 300);
    const next: VirtualSegment = {
      id: `seg-${Date.now().toString().slice(-5)}`,
      label: `Seg ${draftSegments.length + 1}`,
      inSec,
      outSec,
      kind: 'episode_part',
    };
    setDraftSegments((prev) => [...prev, next].sort((a, b) => a.inSec - b.inSec));
    setSelectedMarkerKind('segment');
    setSelectedSegId(next.id);
  };

  const addQuickHiddenRange = (
    preset?: 'start' | 'middle' | 'end' | 'from_start_to_playhead' | 'from_playhead_to_end' | 'between_in_playhead'
  ) => {
    if (!markerAsset) return;
    const total = markerAsset.durationSec;
    const curSec = Math.max(0, Math.min(total, Math.round(playheadSec)));
    let startSec = 0;
    let endSec = Math.min(total, 15);
    let label = 'Tramo oculto';

    if (preset === 'from_start_to_playhead') {
      startSec = 0;
      endSec = Math.max(1, curSec);
      label = 'Ocultar inicio hasta pausa';
    } else if (preset === 'from_playhead_to_end') {
      startSec = Math.min(Math.max(0, total - 1), curSec);
      endSec = total;
      label = 'Ocultar pausa hasta final';
    } else if (preset === 'between_in_playhead' && markInSec !== null) {
      const a = Math.min(markInSec, curSec);
      const b = Math.max(markInSec, curSec);
      startSec = Math.max(0, Math.min(total - 1, a));
      endSec = Math.max(startSec + 1, Math.min(total, b));
      label = `Oculto ${formatDuration(startSec)}–${formatDuration(endSec)}`;
      setMarkInSec(null);
    } else if (preset === 'start' || (!preset && draftHiddenRanges.length === 0)) {
      startSec = 0;
      endSec = Math.min(total, Math.max(5, Math.min(30, Math.round(total * 0.05))));
      label = 'Ocultar inicio';
    } else if (preset === 'end') {
      const span = Math.max(5, Math.min(30, Math.round(total * 0.05)));
      startSec = Math.max(0, total - span);
      endSec = total;
      label = 'Ocultar final';
    } else {
      const span = Math.max(5, Math.min(30, Math.round(total * 0.05)));
      const center = Math.min(Math.max(0, total - span), curSec);
      startSec = center;
      endSec = Math.min(total, center + span);
      label = `Tramo oculto ${draftHiddenRanges.length + 1}`;
    }

    const next: HiddenRange = {
      id: `hide-${Date.now().toString().slice(-5)}`,
      label,
      startSec,
      endSec,
    };
    setDraftHiddenRanges((prev) => [...prev, next].sort((a, b) => a.startSec - b.startSec));
    setSelectedMarkerKind('hidden');
    setSelectedHiddenId(next.id);
  };

  // Interleaved list of segments, nodes, and hidden ranges for Screen 02 bottom-left
  const combinedTimelineItems = useMemo(() => {
    const items: Array<
      | { kind: 'segment'; sortAt: number; seg: VirtualSegment }
      | { kind: 'node'; sortAt: number; node: CueNode }
      | { kind: 'hidden'; sortAt: number; hidden: HiddenRange }
    > = [
      ...draftSegments.map((seg) => ({ kind: 'segment' as const, sortAt: seg.inSec, seg })),
      ...draftNodes.map((node) => ({ kind: 'node' as const, sortAt: node.atSec, node })),
      ...draftHiddenRanges.map((hidden) => ({ kind: 'hidden' as const, sortAt: hidden.startSec, hidden })),
    ];
    return items.sort((a, b) => a.sortAt - b.sortAt);
  }, [draftSegments, draftNodes, draftHiddenRanges]);

  const assetStatusBadge = (asset: MediaAsset) => {
    if (asset.tags.length === 0) {
      return { label: 'NEEDS TAGS', cls: 'bg-amber-400 text-slate-950' };
    }
    const ageMs = Date.now() - new Date(asset.ingestedAt).getTime();
    if (ageMs < 3600_000) {
      return { label: 'NEW', cls: 'bg-orange-600 text-white' };
    }
    return { label: 'READY', cls: 'bg-emerald-600 text-white' };
  };

  return (
    <div className="space-y-3">
      {/* Contextual Step Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded bg-white dark:bg-[#363D4A] px-4 py-2 text-xs text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-[#475162] transition-colors">
        <div className="flex flex-wrap items-center gap-2">
          {subTab === 'ingest' && (
            <>
              <span className="font-semibold text-slate-950 dark:text-white">Paso 1 de 6:</span>
              <span>Ingesta de Medios, Renombrado Seguro y Metadatos</span>
            </>
          )}
          {subTab === 'library' && (
            <>
              <span className="font-semibold text-slate-950 dark:text-white">
                Canal: {state.metadataConfig.channelName}
              </span>
              <span className="text-slate-400">|</span>
              <span className="font-mono text-slate-600 dark:text-slate-300">
                {state.sources.length} Clips (lab/sources.json)
              </span>
            </>
          )}
          {subTab === 'marker' && markerAsset && (
            <>
              <span className="font-semibold text-slate-950 dark:text-white">Paso 2 de 6:</span>
              <span>Nodos No Destructivos y Segmentos Virtuales</span>
              <span className="text-slate-400">|</span>
              <span className="font-mono text-amber-700 dark:text-amber-300">
                Activo: {markerAsset.title} ({formatDuration(markerAsset.durationSec)} / {markerAsset.durationSec}s)
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {subTab === 'ingest' && (
            <>
              <button
                type="button"
                disabled={busy || !selectedAsset}
                onClick={saveInspectorMeta}
                className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
              >
                Guardar Metadatos del Clip
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedAsset) setMarkerAssetId(selectedAsset.id);
                  onChangeSubTab('marker');
                }}
                className="rounded bg-[#2E8B57] px-3 py-1.5 font-semibold text-white hover:bg-emerald-600 whitespace-nowrap"
              >
                Siguiente: Marcador de Nodos
              </button>
            </>
          )}
          {subTab === 'library' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setShowIngestForm(true);
                  onChangeSubTab('ingest');
                }}
                className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 whitespace-nowrap"
              >
                + Ingestar Nuevo Clip
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedAsset) setMarkerAssetId(selectedAsset.id);
                  onChangeSubTab('marker');
                }}
                className="rounded bg-slate-600 dark:bg-[#4A5363] px-3 py-1.5 font-semibold text-white hover:bg-slate-700 dark:hover:bg-slate-600 whitespace-nowrap"
              >
                Abrir en Marcador
              </button>
            </>
          )}
          {subTab === 'marker' && markerAsset && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSaveCues(markerAsset.id, draftSegments, draftNodes, draftHiddenRanges)}
                className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
              >
                Guardar Preparación del Clip
              </button>
              <button
                type="button"
                onClick={onGoNextStep}
                className="rounded bg-[#2E8B57] px-3 py-1.5 font-semibold text-white hover:bg-emerald-600 whitespace-nowrap"
              >
                Siguiente: Creador de Tandas
              </button>
            </>
          )}
        </div>
      </div>

      {/* SCREEN 1: INGEST & CLIP CATALOG (01_upload) */}
      {subTab === 'ingest' && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
          {/* Left Column: Upload Queue + Files Table */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            {/* Upload Dropzone Panel */}
            <div className="overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Cola de Subida e Ingesta</span>
                <button
                  type="button"
                  onClick={() => setShowIngestForm((v) => !v)}
                  className="rounded bg-[#2F6FED] px-2.5 py-1 text-[11px] font-semibold normal-case text-white hover:bg-blue-500"
                >
                  {showIngestForm ? 'Ocultar Formulario' : '+ Alta Manual / Archivo'}
                </button>
              </div>

              <div className="p-3.5">
                {!showIngestForm ? (
                  <label
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      const dropped = e.dataTransfer.files?.[0];
                      if (dropped) handleFilePick(dropped);
                    }}
                    className={`flex cursor-pointer flex-col items-center justify-center rounded border-2 border-dashed px-4 py-8 text-center transition-colors ${
                      dragOver
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40'
                        : 'border-slate-400 dark:border-slate-600 bg-[#E4E8EE] dark:bg-[#141922] hover:border-slate-600 dark:hover:border-slate-400'
                    }`}
                  >
                    <Upload className="mb-2 h-6 w-6 text-slate-600 dark:text-slate-400" />
                    <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Arrastra archivos MP4 / TS aquí
                    </span>
                    <span className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      o haz clic para explorar en disco y registrar en{' '}
                      <span className="font-mono text-blue-700 dark:text-blue-400 underline">lab/vod-lab</span>
                    </span>
                    <input
                      type="file"
                      accept=".mp4,.webm,.mov,.m4v,.ts"
                      onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                      className="sr-only"
                    />
                  </label>
                ) : (
                  <form onSubmit={submitIngest} className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Título Broadcast</span>
                        <input
                          type="text"
                          required
                          value={ingestTitle}
                          onChange={(e) => setIngestTitle(e.target.value)}
                          placeholder="Ej. Especial Cultural — Estreno"
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Slug / Carpeta vod-lab</span>
                        <input
                          type="text"
                          value={ingestSlug}
                          onChange={(e) => setIngestSlug(e.target.value)}
                          placeholder="auto-desde-titulo"
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Tipo</span>
                        <select
                          value={ingestKind}
                          onChange={(e) => setIngestKind(e.target.value as MediaKind)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 text-slate-900 dark:text-slate-100"
                        >
                          {KINDS.map((k) => (
                            <option key={k} value={k}>
                              {mediaKindLabel(k)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Duración (s)</span>
                        <input
                          type="number"
                          min={1}
                          required
                          value={ingestDuration}
                          onChange={(e) => setIngestDuration(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Categoría</span>
                        <input
                          type="text"
                          value={ingestCategory}
                          onChange={(e) => setIngestCategory(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Rating</span>
                        <select
                          value={ingestRating}
                          onChange={(e) => setIngestRating(e.target.value as ContentRating)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 text-slate-900 dark:text-slate-100"
                        >
                          {RATINGS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Resolución</span>
                        <select
                          value={ingestResolution}
                          onChange={(e) => setIngestResolution(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                        >
                          <option value="1280x720">1280x720 (720p)</option>
                          <option value="1920x1080">1920x1080 (1080p)</option>
                          <option value="854x480">854x480 (480p)</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">FPS</span>
                        <select
                          value={ingestFps}
                          onChange={(e) => setIngestFps(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                        >
                          <option value="30">30 fps</option>
                          <option value="29.97">29.97 fps</option>
                          <option value="24">24 fps</option>
                          <option value="60">60 fps</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Modo FPS</span>
                        <select
                          value={ingestFrameRateMode}
                          onChange={(e) => setIngestFrameRateMode(e.target.value as FrameRateMode)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                        >
                          <option value="CFR">CFR (Constante)</option>
                          <option value="VFR">VFR (Variable)</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Segmento (s)</span>
                        <select
                          value={ingestSegmentSec}
                          onChange={(e) => setIngestSegmentSec(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                        >
                          <option value="2">2s</option>
                          <option value="4">4s</option>
                          <option value="6">6s</option>
                          <option value="8">8s</option>
                        </select>
                      </label>
                    </div>
                    {(ingestResolution !== channelTargetRes ||
                      Math.abs(Number(ingestFps) - channelTargetFps) > 0.05 ||
                      ingestFrameRateMode !== channelTargetRateMode ||
                      Number(ingestSegmentSec) !== channelTargetSeg) && (
                      <div className="flex items-center gap-1.5 rounded border border-amber-400/70 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>
                          Este archivo difiere del perfil maestro del canal ({channelTargetRes} · {channelTargetFps}fps{' '}
                          {channelTargetRateMode} · {channelTargetSeg}s). Recomendado normalizar antes de emitir.
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="file"
                        accept=".mp4,.webm,.mov,.m4v,.ts"
                        onChange={(e) => handleFilePick(e.target.files?.[0] ?? null)}
                        className="text-[11px] text-slate-700 dark:text-slate-300"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded bg-[#2F6FED] px-4 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                      >
                        Registrar en Catálogo
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>

            {/* Files Table Panel */}
            <div className="flex-1 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Archivos ({state.sources.length})</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filtrar archivo..."
                    className="rounded bg-white dark:bg-[#2E3440] border border-slate-300 dark:border-slate-600 px-2 py-0.5 text-[11px] font-normal text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowIngestForm(true)}
                    className="rounded p-1 hover:bg-slate-300 dark:hover:bg-slate-600"
                    title="Nuevo archivo"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="max-h-[340px] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#64748B] dark:bg-[#2D3545] text-white">
                    <tr>
                      <th className="px-3 py-2 font-medium">Estado</th>
                      <th className="px-3 py-2 font-medium">Archivo</th>
                      <th className="px-3 py-2 font-medium text-right">Duración</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300 dark:divide-[#2B3342] bg-white dark:bg-[#131820]">
                    {filteredAssets.map((asset) => {
                      const badge = assetStatusBadge(asset);
                      const isSel = asset.id === selectedAsset?.id;
                      return (
                        <tr
                          key={asset.id}
                          onClick={() => setSelectedAssetId(asset.id)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? 'bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-500'
                              : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                          }`}
                        >
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{asset.fileName}</span>
                              {profileIssueByAssetId.has(asset.id) && (
                                <span className="inline-block rounded bg-amber-100 dark:bg-amber-950/60 border border-amber-400/60 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 dark:text-amber-300">
                                  Formato ≠ Perfil
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">{asset.slug}</div>
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                            {formatDuration(asset.durationSec)} ({asset.durationSec}s)
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right Column: Clip Inspector & Metadata */}
          {selectedAsset && (
            <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Inspector de Clip y Metadatos ({selectedAsset.id})</span>
              </div>

              <div className="p-3.5 space-y-3.5 flex-1 flex flex-col justify-between">
                <div className="space-y-3">
                  {/* Video Preview Box */}
                  <div className="overflow-hidden rounded border border-slate-700 bg-black">
                    <div className="relative aspect-video w-full">
                      {selectedAsset.mediaUrl ? (
                        <video
                          key={selectedAsset.id}
                          src={selectedAsset.mediaUrl}
                          controls
                          playsInline
                          preload="metadata"
                          className="h-full w-full object-contain bg-black"
                        />
                      ) : (
                        <>
                          <BroadcastThumbnail
                            asset={selectedAsset}
                            title={selectedAsset.title}
                            className="h-full w-full"
                          />
                          <button
                            type="button"
                            onClick={() => setPreviewPlaying((p) => !p)}
                            className="absolute inset-0 m-auto flex h-12 w-12 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/85"
                            title="Reproducir / Pausar vista previa"
                          >
                            {previewPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5 ml-0.5" />}
                          </button>
                        </>
                      )}
                    </div>
                    {!selectedAsset.mediaUrl && (
                      <div className="flex items-center gap-2 bg-[#232830] px-3 py-1.5 text-[11px] font-mono text-slate-200 tabular-nums">
                        <button
                          type="button"
                          onClick={() => setPreviewPlaying((p) => !p)}
                          className="text-white hover:text-amber-400"
                        >
                          {previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={selectedAsset.durationSec}
                          value={previewSec}
                          onChange={(e) => setPreviewSec(Number(e.target.value))}
                          className="flex-1 accent-white h-1"
                        />
                        <span>
                          {formatDuration(previewSec)} / {formatDuration(selectedAsset.durationSec)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Metadata Form Fields */}
                  <div className="space-y-2.5 text-xs">
                    <label className="block">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Título Broadcast:</span>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-sm font-medium text-slate-900 dark:text-slate-100"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Slug / Carpeta (sin romper vínculos):
                        </span>
                        <input
                          type="text"
                          value={editSlug}
                          onChange={(e) => setEditSlug(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                        />
                      </label>

                      <label className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">Categoría:</span>
                        <input
                          type="text"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </label>
                    </div>

                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Etiquetas (Tags):</span>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] p-2">
                        {editTags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded bg-[#56637A] px-2 py-0.5 text-[11px] font-medium text-white"
                          >
                            {tag}
                            <button
                              type="button"
                              onClick={() => setEditTags((prev) => prev.filter((t) => t !== tag))}
                              className="hover:text-amber-300"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            value={newTagInput}
                            onChange={(e) => setNewTagInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && newTagInput.trim()) {
                                e.preventDefault();
                                setEditTags((prev) => Array.from(new Set([...prev, newTagInput.trim()])));
                                setNewTagInput('');
                              }
                            }}
                            placeholder="Nueva..."
                            className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#1B212C] px-1.5 py-0.5 text-[11px] text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (!newTagInput.trim()) return;
                              setEditTags((prev) => Array.from(new Set([...prev, newTagInput.trim()])));
                              setNewTagInput('');
                            }}
                            className="rounded bg-slate-200 dark:bg-[#2E3440] px-1.5 py-0.5 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-[#3A4354]"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>

                    <div>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Clasificación (Content Rating):
                      </span>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {RATINGS.slice(0, 6).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setEditRating(r)}
                            className={`rounded border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              editRating === r
                                ? 'border-[#2F6FED] bg-[#2F6FED] text-white'
                                : 'border-slate-400 dark:border-slate-600 bg-slate-200 dark:bg-[#2A313D] text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-[#363E4D]'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">Resolución:</span>
                        <div className="mt-1 w-full rounded border border-slate-300 dark:border-[#323A49] bg-slate-200/70 dark:bg-[#131820]/70 px-2 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {selectedAsset.resolution}
                        </div>
                      </div>
                      <div className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">FPS:</span>
                        <div className="mt-1 w-full rounded border border-slate-300 dark:border-[#323A49] bg-slate-200/70 dark:bg-[#131820]/70 px-2 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {selectedAsset.fps} fps
                        </div>
                      </div>
                      <div className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">Modo FPS:</span>
                        <div className="mt-1 w-full rounded border border-slate-300 dark:border-[#323A49] bg-slate-200/70 dark:bg-[#131820]/70 px-2 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {selectedAsset.frameRateMode ?? 'CFR'}
                        </div>
                      </div>
                      <div className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">Segmento:</span>
                        <div className="mt-1 w-full rounded border border-slate-300 dark:border-[#323A49] bg-slate-200/70 dark:bg-[#131820]/70 px-2 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {selectedAsset.segmentDurationSec ?? channelTargetSeg}s
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-300 dark:border-[#333C4D] pt-2.5 text-[11px] text-slate-700 dark:text-slate-300 font-mono tabular-nums space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-sans font-semibold text-slate-900 dark:text-white">Resumen Técnico:</span>
                    {profileIssueByAssetId.has(selectedAsset.id) ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onNormalizeProfile([selectedAsset.id])}
                        className="rounded bg-amber-600 px-2 py-0.5 font-sans text-[10px] font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                      >
                        Ajustar a {channelTargetRes} · {channelTargetFps}fps {channelTargetRateMode} · {channelTargetSeg}s
                      </button>
                    ) : (
                      <span className="rounded bg-emerald-600/15 px-2 py-0.5 font-sans text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        Perfil HLS OK ({channelTargetRateMode})
                      </span>
                    )}
                  </div>
                  <div>
                    Duración Fija: {selectedAsset.durationSec}s · {selectedAsset.audioCodec} · {selectedAsset.videoCodec}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SCREEN 7: MEDIA LIBRARY / VIDEOTECA (07_Videoteca) */}
      {subTab === 'library' && (
        <div className="space-y-3">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2.5 rounded border border-slate-300 dark:border-[#434C5E] bg-white dark:bg-[#363D4A] px-3.5 py-2.5 text-xs text-slate-800 dark:text-slate-200">
            <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Buscar:</span>
              <div className="relative flex-1">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Título, slug o ID..."
                  className="w-full rounded border border-slate-400 dark:border-slate-500 bg-white dark:bg-[#131820] px-2.5 py-1 pr-7 text-xs text-slate-900 dark:text-slate-100"
                />
                <Search className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
              </div>
            </div>

            <label className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Categoría:</span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded border border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-[#4E5768] px-2 py-1 text-xs text-slate-900 dark:text-white"
              >
                <option value="all">Todas</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Tipo:</span>
              <select
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as 'all' | MediaKind)}
                className="rounded border border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-[#4E5768] px-2 py-1 text-xs text-slate-900 dark:text-white"
              >
                <option value="all">Todos</option>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {mediaKindLabel(k)}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Rating:</span>
              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value as 'all' | ContentRating)}
                className="rounded border border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-[#4E5768] px-2 py-1 text-xs text-slate-900 dark:text-white"
              >
                <option value="all">Todos</option>
                {RATINGS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Nodos:</span>
              <select
                value={nodeFilter}
                onChange={(e) => setNodeFilter(e.target.value as typeof nodeFilter)}
                className="rounded border border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-[#4E5768] px-2 py-1 text-xs text-slate-900 dark:text-white"
              >
                <option value="all">Todos</option>
                <option value="has_nodes">Con nodos marcados</option>
                <option value="long_only">Clips largos (&ge;5m)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
            {/* Indexed Clips Table */}
            <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Clips Indexados ({filteredAssets.length})</span>
              </div>

              <div className="max-h-[540px] overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#64748B] dark:bg-[#2D3545] text-white">
                    <tr>
                      <th className="px-2.5 py-2 font-medium">#</th>
                      <th className="px-2.5 py-2 font-medium">Título e ID</th>
                      <th className="px-2.5 py-2 font-medium">Categoría y Tags</th>
                      <th className="px-2.5 py-2 font-medium text-right">Duración</th>
                      <th className="px-2.5 py-2 font-medium text-center">Rating</th>
                      <th className="px-2.5 py-2 font-medium text-center">Nodos</th>
                      <th className="px-2.5 py-2 font-medium text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300 dark:divide-[#2B3342] bg-white dark:bg-[#131820]">
                    {filteredAssets.map((asset, i) => {
                      const nodesCount = state.cues[asset.id]?.nodes.length ?? 0;
                      const isSel = asset.id === selectedAsset?.id;
                      return (
                        <tr
                          key={asset.id}
                          onClick={() => setSelectedAssetId(asset.id)}
                          className={`cursor-pointer ${
                            isSel
                              ? 'bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-500'
                              : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                          }`}
                        >
                          <td className="px-2.5 py-2.5 font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {i + 1}
                          </td>
                          <td className="px-2.5 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <BroadcastThumbnail
                                asset={asset}
                                compact
                                className="h-12 w-20 rounded border border-slate-400 dark:border-slate-600 shrink-0"
                              />
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                                  {asset.title}
                                </div>
                                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {asset.slug}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 text-slate-700 dark:text-slate-300">
                            <div className="font-medium">{asset.category}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {asset.tags.map((t) => `#${t}`).join(' ')}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 text-right font-mono text-slate-800 dark:text-slate-200 tabular-nums whitespace-nowrap">
                            <div>{formatDuration(asset.durationSec)}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">({asset.durationSec}s)</div>
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono font-semibold text-slate-700 dark:text-slate-300">
                            {asset.rating}
                          </td>
                          <td className="px-2.5 py-2.5 text-center font-mono tabular-nums">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 font-semibold ${
                                nodesCount > 0
                                  ? 'bg-amber-400 text-slate-950'
                                  : 'bg-slate-200 dark:bg-[#2B3342] text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {nodesCount}
                            </span>
                          </td>
                          <td className="px-2.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex flex-col gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedAssetId(asset.id);
                                  onChangeSubTab('ingest');
                                }}
                                className="rounded border border-slate-400 dark:border-slate-600 bg-slate-100 dark:bg-[#2A313D] px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#363E4D]"
                              >
                                Editar Meta
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMarkerAssetId(asset.id);
                                  onChangeSubTab('marker');
                                }}
                                className="rounded border border-slate-400 dark:border-slate-600 bg-slate-100 dark:bg-[#2A313D] px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#363E4D]"
                              >
                                Nodos
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right Clip Inspector */}
            {selectedAsset && (
              <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
                <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                  <span>Inspector de Clip ({selectedAsset.id})</span>
                  <span className="font-normal normal-case text-slate-700 dark:text-slate-300">
                    En {state.programs.filter((p) => p.items.some((i) => i.assetId === selectedAsset.id)).length} Programas
                  </span>
                </div>

                <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between text-xs">
                  <div className="space-y-3">
                    <div className="overflow-hidden rounded border border-slate-700 bg-black">
                      <div className="aspect-video w-full">
                        {selectedAsset.mediaUrl ? (
                          <video src={selectedAsset.mediaUrl} controls className="h-full w-full object-cover" />
                        ) : (
                          <BroadcastThumbnail asset={selectedAsset} title={selectedAsset.title} className="h-full w-full" />
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5 text-slate-800 dark:text-slate-200">
                      <div>
                        <span className="font-semibold">Título Broadcast:</span> {selectedAsset.title}
                      </div>
                      <div>
                        <span className="font-semibold">VOD Asset ID:</span>{' '}
                        <span className="rounded bg-[#626C7C] px-2 py-0.5 font-mono text-white">
                          {selectedAsset.slug}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold">Ruta Metadata:</span>{' '}
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          vod-lab/{selectedAsset.slug}/meta.json
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold">Nodos Vinculados:</span>{' '}
                        {state.cues[selectedAsset.id]?.segments.length ?? 0} Segmentos ·{' '}
                        {state.cues[selectedAsset.id]?.nodes.length ?? 0} Cortes
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <span className="font-semibold">Estado Sync:</span>
                        <span className="inline-flex items-center gap-1 rounded bg-[#2E8B57] px-2.5 py-0.5 font-mono text-[11px] text-white">
                          <Check className="h-3 w-3" />
                          meta.json + vod-durations.json Sincronizado
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-slate-300 dark:border-[#333C4D] pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setMarkerAssetId(selectedAsset.id);
                        onChangeSubTab('marker');
                      }}
                      className="flex-1 rounded bg-[#3B76D8] px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-600"
                    >
                      Abrir en Marcador de Nodos
                    </button>
                    <div className="text-right font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      <div>{selectedAsset.resolution} · {selectedAsset.fps}fps</div>
                      <div>{selectedAsset.videoCodec}</div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SCREEN 2: LONG CLIP NODE & SEGMENT MARKER (02_masterclip_timeline) */}
      {subTab === 'marker' && markerAsset && (() => {
        const roundedPlayhead = Math.round(playheadSec);
        const playheadInsideHidden = draftHiddenRanges.find(
          (h) => playheadSec >= h.startSec && playheadSec < h.endSec
        );
        const playheadPct = Math.min(100, Math.max(0, (playheadSec / Math.max(1, markerAsset.durationSec)) * 100));
        const markInPct =
          markInSec !== null ? Math.min(100, Math.max(0, (markInSec / Math.max(1, markerAsset.durationSec)) * 100)) : null;

        return (
          <div className="space-y-3">
            {/* Top Split: Real-Time Monitor Player (Left) + Interactive Master Clip Timeline (Right) */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
              {/* Left: Real-Time Preview Player + Exact Pause Marking Controls */}
              <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#CBD5E1] dark:bg-[#434B58] px-3 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                  <span className="inline-flex items-center gap-1.5">
                    <Tv className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    Monitor en Tiempo Real
                  </span>
                  <div className="flex items-center gap-1.5 normal-case">
                    <button
                      type="button"
                      onClick={() => setPreviewEditedMode((v) => !v)}
                      title="En Vista Editada salta tramos ocultos y reproduce cortes comerciales / slate en tiempo real"
                      className={`rounded px-2 py-0.5 text-[10px] font-bold transition-colors ${
                        previewEditedMode
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-600 text-slate-100'
                      }`}
                    >
                      {previewEditedMode ? 'Vista Editada' : 'Vista Original'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakVisualMode((m) => (m === 'slate' ? 'black' : 'slate'))}
                      title="Elige cómo visualizar los espacios de Ad Break durante la reproducción"
                      className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/40 hover:bg-slate-700"
                    >
                      Break: {breakVisualMode === 'black' ? 'Negro' : 'Slate'}
                    </button>
                  </div>
                </div>

                <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between bg-[#151922] text-slate-100">
                  {/* Video / Black / Slate Monitor Stage */}
                  <div className="relative aspect-video w-full overflow-hidden rounded border border-slate-700 bg-black">
                    {markerAsset.mediaUrl ? (
                      <>
                        <video
                          key={markerAsset.id}
                          ref={markerVideoRef}
                          src={markerAsset.mediaUrl}
                          playsInline
                          preload="auto"
                          onClick={toggleMarkerPlay}
                          onLoadedMetadata={() => {
                            setMarkerVideoError(null);
                            if (markerVideoRef.current) {
                              markerVideoRef.current.currentTime = playheadRef.current;
                            }
                          }}
                          onEnded={() => setMarkerPlaying(false)}
                          onError={() => {
                            setMarkerPlaying(false);
                            setMarkerVideoError('Error cargando o decodificando el archivo de video.');
                          }}
                          className="h-full w-full object-contain bg-black cursor-pointer"
                        />
                        {markerVideoError && (
                          <div className="absolute inset-x-2 bottom-2 rounded bg-red-900/90 px-2.5 py-1 text-[11px] text-white border border-red-400">
                            {markerVideoError}
                          </div>
                        )}
                      </>
                    ) : (
                      <BroadcastThumbnail
                        asset={markerAsset}
                        title={markerAsset.title}
                        className="h-full w-full"
                      />
                    )}

                    {/* Simulated playhead timecode badge when no physical video file */}
                    {!markerAsset.mediaUrl && !activeBreakState && (
                      <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/75 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300 border border-emerald-500/40">
                        {markerPlaying ? '● REPRODUCIENDO' : '❚❚ PAUSA'} · {formatDuration(Math.floor(playheadSec))}
                      </div>
                    )}

                    {/* Hidden-zone warning badge when scrubbing in Original mode */}
                    {!activeBreakState && playheadInsideHidden && (
                      <div className="pointer-events-none absolute top-2 left-2 right-2 flex items-center justify-between rounded bg-rose-900/90 px-2.5 py-1 text-[10px] font-bold text-rose-100 border border-rose-400">
                        <span className="inline-flex items-center gap-1">
                          <EyeOff className="h-3 w-3" />
                          TRAMO OCULTO ({formatDuration(playheadInsideHidden.startSec)}–{formatDuration(playheadInsideHidden.endSec)})
                        </span>
                        <span>Omitido en emisión</span>
                      </div>
                    )}

                    {/* Live Ad Break / Black / Slate Visualization Overlay */}
                    {activeBreakState && (() => {
                      const isBlack =
                        activeBreakState.node.type === 'ad_break' && breakVisualMode === 'black';
                      const pod = state.ad.pods.find((p) => p.id === activeBreakState.node.podId);
                      const totalBreak = Math.max(1, activeBreakState.node.durationSec);
                      const elapsedPct = Math.min(
                        100,
                        Math.max(0, ((totalBreak - activeBreakState.remainingSec) / totalBreak) * 100)
                      );
                      const remInt = Math.max(0, Math.ceil(activeBreakState.remainingSec));

                      return (
                        <div
                          className={`absolute inset-0 z-20 flex flex-col justify-between p-4 ${
                            isBlack
                              ? 'bg-black text-slate-200'
                              : 'bg-gradient-to-br from-[#0F172A] via-[#17253D] to-[#0B1320] text-white'
                          }`}
                        >
                          {!isBlack && (
                            <div
                              className="pointer-events-none absolute inset-0 opacity-15"
                              style={{
                                backgroundImage:
                                  'radial-gradient(#94A3B8 1px, transparent 1px), linear-gradient(to right, rgba(148,163,184,0.12) 1px, transparent 1px)',
                                backgroundSize: '18px 18px, 36px 36px',
                              }}
                            />
                          )}

                          <div className="relative flex items-center justify-between gap-2 text-[11px]">
                            <span
                              className={`rounded px-2 py-0.5 font-mono font-bold ${
                                isBlack
                                  ? 'bg-zinc-900 text-amber-400 border border-zinc-700'
                                  : activeBreakState.node.type === 'ad_break'
                                    ? 'bg-amber-500 text-slate-950'
                                    : 'bg-teal-400 text-slate-950'
                              }`}
                            >
                              {isBlack
                                ? 'ESPACIO EN NEGRO · AD BREAK'
                                : activeBreakState.node.type === 'ad_break'
                                  ? 'SLATE ESPACIO PUBLICITARIO'
                                  : 'SLATE / FILLER TÉCNICO'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setBreakVisualMode((m) => (m === 'slate' ? 'black' : 'slate'))}
                              className="rounded bg-white/10 hover:bg-white/20 px-2 py-0.5 font-mono text-[10px] text-slate-200"
                            >
                              Ver como {isBlack ? 'Slate' : 'Negro'}
                            </button>
                          </div>

                          <div className="relative text-center space-y-1">
                            <div className="font-mono text-[10px] uppercase tracking-widest text-slate-400">
                              {isBlack
                                ? 'Corte en Negro · Tiempo reservado del Ad Break'
                                : pod
                                  ? `Tanda: ${pod.name}`
                                  : activeBreakState.node.note || 'Inserción SCTE-35'}
                            </div>
                            <div className="font-mono text-4xl font-black tracking-tight text-amber-400 tabular-nums">
                              {formatDuration(remInt)}
                            </div>
                            <div className="font-mono text-[11px] text-slate-300">
                              Restante de {formatDuration(totalBreak)} ({totalBreak}s) · Nodo @{' '}
                              {formatDuration(activeBreakState.node.atSec)}
                            </div>
                          </div>

                          <div className="relative space-y-2">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                              <div
                                className="h-full bg-amber-400 transition-all duration-200"
                                style={{ width: `${elapsedPct}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="font-mono text-slate-400">
                                SCTE-35 #{activeBreakState.node.scte35EventId || 'AUTO'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setActiveBreakState(null)}
                                className="rounded bg-blue-600 hover:bg-blue-500 px-2.5 py-1 font-semibold text-white"
                              >
                                Saltar corte y seguir clip →
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Transport & Fine Stepping */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#1E2430] px-2.5 py-1.5 border border-slate-700">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => seekMarker(playheadSec - 5)}
                        title="Retroceder 5 segundos"
                        className="rounded bg-slate-700 hover:bg-slate-600 px-2 py-1 font-mono text-[10px] font-semibold text-white"
                      >
                        -5s
                      </button>
                      <button
                        type="button"
                        onClick={() => seekMarker(playheadSec - 1)}
                        title="Retroceder 1 segundo"
                        className="rounded bg-slate-700 hover:bg-slate-600 p-1 text-white"
                      >
                        <SkipBack className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={toggleMarkerPlay}
                        className={`inline-flex items-center gap-1 rounded px-3 py-1 text-xs font-bold text-white ${
                          markerPlaying ? 'bg-amber-600 hover:bg-amber-500' : 'bg-[#2E8B57] hover:bg-emerald-600'
                        }`}
                      >
                        {markerPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        {markerPlaying ? 'Pausar' : 'Reproducir'}
                      </button>
                      <button
                        type="button"
                        onClick={() => seekMarker(playheadSec + 1)}
                        title="Avanzar 1 segundo"
                        className="rounded bg-slate-700 hover:bg-slate-600 p-1 text-white"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => seekMarker(playheadSec + 5)}
                        title="Avanzar 5 segundos"
                        className="rounded bg-slate-700 hover:bg-slate-600 px-2 py-1 font-mono text-[10px] font-semibold text-white"
                      >
                        +5s
                      </button>
                    </div>

                    <div className="font-mono text-xs font-bold tabular-nums text-emerald-300">
                      {formatDuration(Math.floor(playheadSec))}{' '}
                      <span className="text-slate-400 font-normal">/ {formatDuration(markerAsset.durationSec)}</span>
                    </div>
                  </div>

                  {/* Action Toolbar Directly From Paused Playhead */}
                  <div className="space-y-1.5 rounded bg-[#1E2430] p-2 border border-slate-700 text-[11px]">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-slate-300">
                      <span>Acciones desde la pausa ({formatDuration(roundedPlayhead)}):</span>
                      {markInSec !== null && (
                        <span className="inline-flex items-center gap-1 font-mono text-amber-300">
                          IN marcado: {formatDuration(markInSec)}
                          <button
                            type="button"
                            onClick={() => setMarkInSec(null)}
                            className="text-slate-400 hover:text-white underline ml-1"
                          >
                            limpiar
                          </button>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMarkerPlaying(false);
                          setMarkInSec(roundedPlayhead);
                        }}
                        className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1.5 font-semibold ${
                          markInSec !== null
                            ? 'bg-amber-600 text-white hover:bg-amber-500'
                            : 'bg-slate-700 text-white hover:bg-slate-600'
                        }`}
                      >
                        <Bookmark className="h-3 w-3" />
                        {markInSec === null ? 'Marcar IN aquí' : `Mover IN (${formatDuration(roundedPlayhead)})`}
                      </button>

                      <button
                        type="button"
                        disabled={markInSec === null || markInSec === roundedPlayhead}
                        onClick={() => addQuickHiddenRange('between_in_playhead')}
                        className="inline-flex items-center justify-center gap-1 rounded bg-rose-700 px-2 py-1.5 font-semibold text-white hover:bg-rose-600 disabled:opacity-40"
                      >
                        <EyeOff className="h-3 w-3" />
                        Ocultar IN → Pausa
                      </button>

                      <button
                        type="button"
                        onClick={() => addQuickHiddenRange('from_start_to_playhead')}
                        className="inline-flex items-center justify-center gap-1 rounded bg-rose-900/80 border border-rose-500/40 px-2 py-1 text-[10px] font-semibold text-rose-100 hover:bg-rose-700"
                      >
                        Ocultar Inicio → Aquí
                      </button>

                      <button
                        type="button"
                        onClick={() => addQuickHiddenRange('from_playhead_to_end')}
                        className="inline-flex items-center justify-center gap-1 rounded bg-rose-900/80 border border-rose-500/40 px-2 py-1 text-[10px] font-semibold text-rose-100 hover:bg-rose-700"
                      >
                        Ocultar Aquí → Final
                      </button>

                      <button
                        type="button"
                        onClick={() => addQuickNode(roundedPlayhead, 'ad_break')}
                        className="inline-flex items-center justify-center gap-1 rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-400"
                      >
                        <Scissors className="h-3 w-3" />
                        + Ad Break Aquí
                      </button>

                      <button
                        type="button"
                        onClick={() => addQuickNode(roundedPlayhead, 'slate_filler')}
                        className="inline-flex items-center justify-center gap-1 rounded bg-teal-500 px-2 py-1 text-[10px] font-bold text-slate-950 hover:bg-teal-400"
                      >
                        <Plus className="h-3 w-3" />
                        + Slate Aquí
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Interactive Master Clip Timeline (Drag, Stretch, Shrink, Scrub) */}
              <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                  <span>
                    Línea de Tiempo Interactiva (00:00 - {formatDuration(markerAsset.durationSec)})
                  </span>
                  <div className="flex items-center gap-2 normal-case">
                    <select
                      value={markerAsset.id}
                      onChange={(e) => setMarkerAssetId(e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#2E3440] px-2.5 py-1 text-xs font-normal text-slate-900 dark:text-white"
                    >
                      {state.sources.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.title} ({formatDuration(a.durationSec)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="bg-[#1E232B] p-4 space-y-2.5 flex-1 flex flex-col justify-between select-none">
                  {/* Top Hidden Track Header + Quick Add */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
                    <span className="inline-flex items-center gap-1.5 text-rose-300">
                      <EyeOff className="h-3.5 w-3.5" />
                      Tramos Ocultos (arrastra para mover · bordes para estirar/encoger)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => addQuickHiddenRange('start')}
                        className="rounded bg-rose-900/70 hover:bg-rose-700 px-2 py-0.5 text-[10px] font-semibold text-rose-100 border border-rose-500/40"
                      >
                        + Inicio
                      </button>
                      <button
                        type="button"
                        onClick={() => addQuickHiddenRange('middle')}
                        className="rounded bg-rose-900/70 hover:bg-rose-700 px-2 py-0.5 text-[10px] font-semibold text-rose-100 border border-rose-500/40"
                      >
                        + Aquí / Medio
                      </button>
                      <button
                        type="button"
                        onClick={() => addQuickHiddenRange('end')}
                        className="rounded bg-rose-900/70 hover:bg-rose-700 px-2 py-0.5 text-[10px] font-semibold text-rose-100 border border-rose-500/40"
                      >
                        + Final
                      </button>
                    </div>
                  </div>

                  {/* Unified Timeline Track Coordinate Surface */}
                  <div ref={markerTimelineRef} className="relative space-y-2">
                    {/* Playhead Needle spanning all tracks */}
                    <div
                      style={{ left: `${playheadPct}%` }}
                      className="pointer-events-none absolute top-9 bottom-0 z-30 w-0.5 bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)]"
                    >
                      <div className="-translate-x-1/2 -top-2.5 absolute h-3 w-3 rotate-45 rounded-xs bg-red-500 border border-white" />
                    </div>

                    {/* Mark IN needle if active */}
                    {markInPct !== null && (
                      <div
                        style={{ left: `${markInPct}%` }}
                        className="pointer-events-none absolute top-9 bottom-0 z-20 w-0.5 border-l border-dashed border-amber-400"
                      />
                    )}

                    {/* Track 1: Hidden / Omitted Sections ABOVE Timeline (Draggable & Resizable) */}
                    <div className="relative h-10 w-full rounded border border-rose-500/40 bg-[#14181F] overflow-hidden">
                      {draftHiddenRanges.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-[10px] font-mono text-slate-400">
                          Sin tramos ocultos — se emitirá el 100% del clip ({formatDuration(markerAsset.durationSec)})
                        </div>
                      ) : (
                        draftHiddenRanges.map((h) => {
                          const leftPct = (h.startSec / markerAsset.durationSec) * 100;
                          const widthPct = Math.max(
                            3.5,
                            ((h.endSec - h.startSec) / markerAsset.durationSec) * 100
                          );
                          const isSel = selectedMarkerKind === 'hidden' && selectedHidden?.id === h.id;
                          const cutSec = Math.max(0, h.endSec - h.startSec);
                          return (
                            <div
                              key={h.id}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                setSelectedMarkerKind('hidden');
                                setSelectedHiddenId(h.id);
                                setDragOp({
                                  kind: 'hidden',
                                  id: h.id,
                                  mode: 'move',
                                  startX: e.clientX,
                                  origStart: h.startSec,
                                  origEnd: h.endSec,
                                });
                              }}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              title={`Ocultador: arrastra para mover o usa los bordes laterales para estirar/encoger · ${formatDuration(h.startSec)}–${formatDuration(h.endSec)} (-${cutSec}s)`}
                              className={`group absolute top-0.5 bottom-0.5 rounded flex items-center justify-center text-[10px] font-mono font-bold text-white cursor-grab active:cursor-grabbing ${
                                isSel
                                  ? 'bg-rose-600 ring-2 ring-white z-10'
                                  : 'bg-rose-700/90 hover:bg-rose-600 border border-rose-400/70'
                              }`}
                            >
                              {/* Left Stretch/Shrink Handle */}
                              <div
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  setSelectedMarkerKind('hidden');
                                  setSelectedHiddenId(h.id);
                                  setDragOp({
                                    kind: 'hidden',
                                    id: h.id,
                                    mode: 'left',
                                    startX: e.clientX,
                                    origStart: h.startSec,
                                    origEnd: h.endSec,
                                  });
                                }}
                                title="Estirar o encoger inicio del tramo oculto"
                                className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize bg-white/30 hover:bg-white/75 rounded-l flex items-center justify-center text-[8px] text-slate-950 font-black"
                              >
                                ⋮
                              </div>
                              <div className="flex items-center gap-1 px-3 overflow-hidden pointer-events-none">
                                <EyeOff className="h-2.5 w-2.5 shrink-0" />
                                <span className="truncate">
                                  {formatDuration(h.startSec)}–{formatDuration(h.endSec)} (-{cutSec}s)
                                </span>
                              </div>
                              {/* Right Stretch/Shrink Handle */}
                              <div
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  setSelectedMarkerKind('hidden');
                                  setSelectedHiddenId(h.id);
                                  setDragOp({
                                    kind: 'hidden',
                                    id: h.id,
                                    mode: 'right',
                                    startX: e.clientX,
                                    origStart: h.startSec,
                                    origEnd: h.endSec,
                                  });
                                }}
                                title="Estirar o encoger final del tramo oculto"
                                className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize bg-white/30 hover:bg-white/75 rounded-r flex items-center justify-center text-[8px] text-slate-950 font-black"
                              >
                                ⋮
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Track 2: Interactive Scrubber Ruler */}
                    <div
                      onPointerDown={(e) => {
                        const el = markerTimelineRef.current;
                        if (!el) return;
                        const rect = el.getBoundingClientRect();
                        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        seekMarker(Math.round(frac * markerAsset.durationSec));
                        setDragOp({ kind: 'playhead' });
                      }}
                      title="Haz clic o arrastra para mover el cabezal de reproducción"
                      className="flex justify-between font-mono text-[11px] text-slate-300 tabular-nums border-b border-slate-500 pb-1.5 pt-0.5 cursor-pointer hover:text-white"
                    >
                      {[0, 0.2, 0.4, 0.6, 0.8, 1].map((frac) => (
                        <span key={frac}>{formatDuration(Math.round(markerAsset.durationSec * frac))}</span>
                      ))}
                    </div>

                    {/* Track 3: Draggable Node Pins Track */}
                    <div className="relative h-8 rounded bg-[#181D25]/60">
                      {draftNodes.length === 0 && (
                        <div className="flex h-full items-center justify-center text-[10px] text-slate-500">
                          Sin nodos — inserta un Ad Break o Slate desde el reproductor
                        </div>
                      )}
                      {draftNodes.map((node, i) => {
                        const leftPct = Math.min(96, Math.max(4, (node.atSec / markerAsset.durationSec) * 100));
                        const isSel = selectedMarkerKind === 'node' && selectedNode?.id === node.id;
                        return (
                          <div
                            key={node.id}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedMarkerKind('node');
                              setSelectedNodeId(node.id);
                              setDragOp({
                                kind: 'node',
                                id: node.id,
                                startX: e.clientX,
                                origAt: node.atSec,
                              });
                            }}
                            style={{ left: `${leftPct}%` }}
                            title="Arrastra horizontalmente para reubicar este corte"
                            className={`-translate-x-1/2 absolute top-1 inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap shadow cursor-grab active:cursor-grabbing ${
                              node.type === 'ad_break'
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-teal-400 text-slate-950'
                            } ${isSel ? 'ring-2 ring-white z-20' : 'z-10'}`}
                          >
                            <MoveHorizontal className="h-2.5 w-2.5 opacity-70" />
                            <span>
                              N{i + 1} @ {formatDuration(node.atSec)} ({node.durationSec}s)
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {/* Track 4: Fixed Master Clip Reference Track (Locked & Intact — Click to Scrub) */}
                    <div
                      onPointerDown={(e) => {
                        const el = markerTimelineRef.current;
                        if (!el) return;
                        const rect = el.getBoundingClientRect();
                        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        seekMarker(Math.round(frac * markerAsset.durationSec));
                        setDragOp({ kind: 'playhead' });
                      }}
                      title="Clip maestro fijo e intacto (haz clic o arrastra para mover el cabezal)"
                      className="relative h-24 w-full rounded border border-blue-400/60 bg-[#2F5597] overflow-hidden cursor-pointer"
                    >
                      {/* Fixed Full-Width Master Clip Header */}
                      <div className="relative z-10 flex items-center justify-between bg-[#25447A]/95 px-2.5 py-0.5 text-[10px] font-semibold text-white border-b border-blue-300/30">
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <Lock className="h-2.5 w-2.5 shrink-0 text-emerald-300" />
                          Clip Maestro Intacto: 00:00 – {formatDuration(markerAsset.durationSec)}
                        </span>
                        <span className="font-mono text-[9px] text-blue-100/90 shrink-0">
                          Base fija no destructiva
                        </span>
                      </div>

                      {/* Continuous Fixed Filmstrip Thumbnails */}
                      <div className="grid grid-cols-6 h-full opacity-80 pointer-events-none">
                        {[0, 1, 2, 3, 4, 5].map((idx) => (
                          <BroadcastThumbnail
                            key={idx}
                            asset={markerAsset}
                            compact
                            className="h-full w-full border-r border-slate-900/40 last:border-r-0"
                          />
                        ))}
                      </div>

                      {/* Optional read-only segment chapter dividers (never draggable or shrinkable) */}
                      {draftSegments.map((seg) => {
                        const leftPct = (seg.inSec / markerAsset.durationSec) * 100;
                        const widthPct = Math.max(
                          2,
                          ((seg.outSec - seg.inSec) / markerAsset.durationSec) * 100
                        );
                        const isSel = selectedMarkerKind === 'segment' && selectedSeg?.id === seg.id;
                        return (
                          <div
                            key={seg.id}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            className={`pointer-events-none absolute top-5 bottom-0 border-x border-blue-200/30 ${
                              isSel ? 'bg-blue-400/15' : ''
                            }`}
                          >
                            <span className="inline-block rounded-br bg-slate-950/65 px-1.5 py-0.5 font-mono text-[9px] text-blue-100 truncate max-w-full">
                              {seg.label}
                            </span>
                          </div>
                        );
                      })}

                      {/* Hidden range visual overlays directly over the fixed filmstrip */}
                      {draftHiddenRanges.map((h) => {
                        const leftPct = (h.startSec / markerAsset.durationSec) * 100;
                        const widthPct = Math.max(
                          1,
                          ((h.endSec - h.startSec) / markerAsset.durationSec) * 100
                        );
                        return (
                          <div
                            key={`mask-${h.id}`}
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                              backgroundImage:
                                'repeating-linear-gradient(135deg, rgba(225,29,72,0.55), rgba(225,29,72,0.55) 6px, rgba(15,23,42,0.75) 6px, rgba(15,23,42,0.75) 12px)',
                            }}
                            className="pointer-events-none absolute top-0 bottom-0 z-10 border-x border-rose-400 flex items-center justify-center"
                          >
                            <span className="rounded bg-rose-950/90 px-1 py-0.5 font-mono text-[9px] font-bold text-rose-200">
                              OMITIDO
                            </span>
                          </div>
                        );
                      })}

                      {draftNodes.map((node) => {
                        const leftPct = (node.atSec / markerAsset.durationSec) * 100;
                        return (
                          <div
                            key={`line-${node.id}`}
                            style={{ left: `${leftPct}%` }}
                            className={`pointer-events-none absolute top-0 bottom-0 z-20 w-1 ${
                              node.type === 'ad_break' ? 'bg-amber-400' : 'bg-teal-400'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Summary Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="text-[11px] text-slate-400">
                      Clip maestro fijo como referencia. Arrastra o estira los bordes del Ocultador (rojo) y mueve los Nodos (amarillo/verde).
                    </div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold tabular-nums">
                      <span className="rounded bg-slate-700 px-2.5 py-0.5 text-slate-200">
                        Original: {formatDuration(markerAsset.durationSec)} ({markerAsset.durationSec}s)
                      </span>
                      {hiddenStats.hiddenSec > 0 && (
                        <span className="rounded bg-rose-700 px-2.5 py-0.5 text-white">
                          Oculto: -{formatDuration(hiddenStats.hiddenSec)} (-{hiddenStats.hiddenSec}s)
                        </span>
                      )}
                      <span className="rounded bg-[#2E8B57] px-2.5 py-0.5 text-white">
                        Clip Editado: {formatDuration(hiddenStats.editedSec)} ({hiddenStats.editedSec}s)
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Split: Left List + Right Node/Segment/Hidden Inspector */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
              {/* Virtual Segments, Nodes & Hidden Ranges List */}
              <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
                <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                  <span>Segmentos, Nodos y Tramos Ocultos ({markerAsset.slug})</span>
                </div>

                <div className="flex-1 divide-y divide-slate-300 dark:divide-[#2B3342] bg-white dark:bg-[#131820] max-h-[300px] overflow-auto">
                  {combinedTimelineItems.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-600 dark:text-slate-400">
                      Sin segmentos, nodos ni tramos ocultos todavía. Añade uno abajo o desde el reproductor.
                    </div>
                  ) : (
                    combinedTimelineItems.map((entry) => {
                      if (entry.kind === 'hidden') {
                        const isSel = selectedMarkerKind === 'hidden' && selectedHidden?.id === entry.hidden.id;
                        const cutSec = Math.max(0, entry.hidden.endSec - entry.hidden.startSec);
                        return (
                          <div
                            key={entry.hidden.id}
                            onClick={() => {
                              setSelectedMarkerKind('hidden');
                              setSelectedHiddenId(entry.hidden.id);
                              seekMarker(entry.hidden.startSec);
                            }}
                            className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs ${
                              isSel
                                ? 'bg-rose-50 dark:bg-rose-950/40 ring-1 ring-inset ring-rose-500'
                                : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-9 w-16 items-center justify-center rounded bg-rose-600 font-mono text-[10px] font-bold text-white shrink-0 gap-1">
                                <EyeOff className="h-3 w-3" />
                                OCULTO
                              </div>
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {entry.hidden.label || 'Tramo oculto'} (-{cutSec}s)
                                </div>
                                <div className="font-mono text-[11px] text-rose-700 dark:text-rose-300 tabular-nums">
                                  Desde {formatDuration(entry.hidden.startSec)} ({entry.hidden.startSec}s) → Hasta{' '}
                                  {formatDuration(entry.hidden.endSec)} ({entry.hidden.endSec}s)
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDraftHiddenRanges((prev) => prev.filter((h) => h.id !== entry.hidden.id));
                              }}
                              className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-red-100 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      }
                      if (entry.kind === 'segment') {
                        const isSel = selectedMarkerKind === 'segment' && selectedSeg?.id === entry.seg.id;
                        return (
                          <div
                            key={entry.seg.id}
                            onClick={() => {
                              setSelectedMarkerKind('segment');
                              setSelectedSegId(entry.seg.id);
                              seekMarker(entry.seg.inSec);
                            }}
                            className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs ${
                              isSel
                                ? 'bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-500'
                                : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <BroadcastThumbnail
                                asset={markerAsset}
                                compact
                                className="h-9 w-16 rounded border border-slate-400 dark:border-slate-600 shrink-0"
                              />
                              <div>
                                <div className="font-semibold text-slate-900 dark:text-slate-100">
                                  {entry.seg.label}
                                </div>
                                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                                  {formatDuration(entry.seg.inSec)} – {formatDuration(entry.seg.outSec)} (
                                  {entry.seg.outSec - entry.seg.inSec}s)
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDraftSegments((prev) => prev.filter((s) => s.id !== entry.seg.id));
                              }}
                              className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-red-100 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      }
                      const isSel = selectedMarkerKind === 'node' && selectedNode?.id === entry.node.id;
                      return (
                        <div
                          key={entry.node.id}
                          onClick={() => {
                            setSelectedMarkerKind('node');
                            setSelectedNodeId(entry.node.id);
                            seekMarker(entry.node.atSec);
                          }}
                          className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs ${
                            isSel
                              ? 'bg-amber-50 dark:bg-amber-950/40 ring-1 ring-inset ring-amber-500'
                              : 'hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`flex h-9 w-16 items-center justify-center rounded font-mono text-[11px] font-bold text-slate-950 shrink-0 ${
                                entry.node.type === 'ad_break' ? 'bg-amber-400' : 'bg-teal-400'
                              }`}
                            >
                              {entry.node.type === 'ad_break' ? 'AD NODE' : 'SLATE'}
                            </div>
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                Nodo @ {formatDuration(entry.node.atSec)} (
                                {entry.node.type === 'ad_break' ? 'Ad Break' : 'Slate/Filler'} ·{' '}
                                {entry.node.durationSec}s)
                              </div>
                              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                {entry.node.note || 'Corte virtual'}{' '}
                                {entry.node.scte35EventId ? `· SCTE #${entry.node.scte35EventId}` : ''}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDraftNodes((prev) => prev.filter((n) => n.id !== entry.node.id));
                            }}
                            className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-red-100 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 bg-slate-200 dark:bg-[#2B3240] p-2 border-t border-slate-300 dark:border-transparent">
                  <button
                    type="button"
                    onClick={() => addQuickNode(roundedPlayhead > 0 ? roundedPlayhead : undefined, 'ad_break')}
                    className="inline-flex items-center justify-center gap-1 rounded bg-slate-700 dark:bg-[#363D4A] py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Añadir Nodo
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      markInSec !== null && markInSec !== roundedPlayhead
                        ? addQuickSegment({
                            inSec: Math.min(markInSec, roundedPlayhead),
                            outSec: Math.max(markInSec, roundedPlayhead),
                          })
                        : addQuickSegment()
                    }
                    className="inline-flex items-center justify-center gap-1 rounded bg-slate-700 dark:bg-[#363D4A] py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {markInSec !== null && markInSec !== roundedPlayhead ? 'Segmento IN → Pausa' : 'Añadir Segmento'}
                  </button>
                  <button
                    type="button"
                    onClick={() => addQuickHiddenRange('middle')}
                    className="inline-flex items-center justify-center gap-1 rounded bg-rose-700 py-2 text-xs font-semibold text-white hover:bg-rose-600"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Ocultar Tramo
                  </button>
                </div>
              </div>

              {/* Right Inspector */}
              <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
                <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                  <span>
                    {selectedMarkerKind === 'hidden' && selectedHidden
                      ? `Inspector Tramo Oculto (${formatDuration(selectedHidden.startSec)}–${formatDuration(selectedHidden.endSec)})`
                      : selectedMarkerKind === 'node' && selectedNode
                        ? `Inspector de Nodo (@ ${formatDuration(selectedNode.atSec)})`
                        : selectedSeg
                          ? `Inspector de Segmento (${selectedSeg.label})`
                          : 'Inspector'}
                  </span>
                </div>

                <div className="p-4 space-y-3.5 text-xs flex-1 flex flex-col justify-between">
                  {selectedMarkerKind === 'hidden' && selectedHidden ? (
                    <div className="space-y-3">
                      <label className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">Motivo / Etiqueta:</span>
                        <input
                          type="text"
                          value={selectedHidden.label ?? ''}
                          onChange={(e) =>
                            setDraftHiddenRanges((prev) =>
                              prev.map((h) => (h.id === selectedHidden.id ? { ...h, label: e.target.value } : h))
                            )
                          }
                          placeholder="Ej. Intro omitida, Pausa técnica, Créditos"
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Desde · {formatDuration(selectedHidden.startSec)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftHiddenRanges((prev) =>
                                  prev
                                    .map((h) =>
                                      h.id === selectedHidden.id
                                        ? {
                                            ...h,
                                            startSec: Math.max(0, Math.min(h.endSec - 1, roundedPlayhead)),
                                          }
                                        : h
                                    )
                                    .sort((a, b) => a.startSec - b.startSec)
                                )
                              }
                              className="rounded bg-rose-700/90 hover:bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Usar Pausa
                            </button>
                          </div>
                          <input
                            type="number"
                            min={0}
                            max={Math.max(0, selectedHidden.endSec - 1)}
                            value={selectedHidden.startSec}
                            onChange={(e) => {
                              const val = Math.max(
                                0,
                                Math.min(markerAsset.durationSec - 1, Number(e.target.value) || 0)
                              );
                              setDraftHiddenRanges((prev) =>
                                prev
                                  .map((h) =>
                                    h.id === selectedHidden.id
                                      ? { ...h, startSec: Math.min(val, h.endSec - 1) }
                                      : h
                                  )
                                  .sort((a, b) => a.startSec - b.startSec)
                              );
                            }}
                            className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Hasta · {formatDuration(selectedHidden.endSec)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftHiddenRanges((prev) =>
                                  prev.map((h) =>
                                    h.id === selectedHidden.id
                                      ? {
                                          ...h,
                                          endSec: Math.min(
                                            markerAsset.durationSec,
                                            Math.max(h.startSec + 1, roundedPlayhead)
                                          ),
                                        }
                                      : h
                                  )
                                )
                              }
                              className="rounded bg-rose-700/90 hover:bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Usar Pausa
                            </button>
                          </div>
                          <input
                            type="number"
                            min={selectedHidden.startSec + 1}
                            max={markerAsset.durationSec}
                            value={selectedHidden.endSec}
                            onChange={(e) => {
                              const val = Math.max(
                                1,
                                Math.min(markerAsset.durationSec, Number(e.target.value) || 1)
                              );
                              setDraftHiddenRanges((prev) =>
                                prev.map((h) =>
                                  h.id === selectedHidden.id
                                    ? { ...h, endSec: Math.max(h.startSec + 1, val) }
                                    : h
                                )
                              );
                            }}
                            className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </label>
                      </div>
                      <div className="rounded border border-rose-400/50 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-[11px] text-rose-900 dark:text-rose-200">
                        Este tramo recorta{' '}
                        <strong className="font-mono">
                          {formatDuration(Math.max(0, selectedHidden.endSec - selectedHidden.startSec))} (
                          {Math.max(0, selectedHidden.endSec - selectedHidden.startSec)}s)
                        </strong>{' '}
                        de la duración efectiva del clip editado.
                      </div>
                    </div>
                  ) : selectedMarkerKind === 'node' && selectedNode ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Marca de Tiempo (seg):
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const val = Math.max(1, Math.min(markerAsset.durationSec - 1, roundedPlayhead));
                              setDraftNodes((prev) =>
                                prev
                                  .map((n) => (n.id === selectedNode.id ? { ...n, atSec: val } : n))
                                  .sort((a, b) => a.atSec - b.atSec)
                              );
                            }}
                            className="rounded bg-amber-500 hover:bg-amber-400 px-2 py-1 text-[10px] font-bold text-slate-950"
                          >
                            Fijar en Pausa
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={markerAsset.durationSec - 1}
                            value={selectedNode.atSec}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 1;
                              setDraftNodes((prev) =>
                                prev.map((n) => (n.id === selectedNode.id ? { ...n, atSec: val } : n))
                              );
                            }}
                            className="w-28 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">Tipo de Nodo:</span>
                        <select
                          value={selectedNode.type}
                          onChange={(e) => {
                            const nextType = e.target.value as CueNode['type'];
                            setDraftNodes((prev) =>
                              prev.map((n) => (n.id === selectedNode.id ? { ...n, type: nextType } : n))
                            );
                          }}
                          className="w-48 rounded border border-slate-400 dark:border-[#3A4354] bg-slate-100 dark:bg-[#131820] px-2.5 py-1 font-medium text-slate-900 dark:text-slate-100"
                        >
                          <option value="ad_break">Ad Break (SCTE-35)</option>
                          <option value="slate_filler">Slate / Filler</option>
                        </select>
                      </div>

                      {selectedNode.type === 'ad_break' && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">Tanda Comercial:</span>
                          <select
                            value={selectedNode.podId ?? ''}
                            onChange={(e) => {
                              const pod = state.ad.pods.find((p) => p.id === e.target.value);
                              setDraftNodes((prev) =>
                                prev.map((n) =>
                                  n.id === selectedNode.id
                                    ? {
                                        ...n,
                                        podId: e.target.value,
                                        durationSec: pod?.targetDurationSec ?? n.durationSec,
                                      }
                                    : n
                                )
                              );
                            }}
                            className="w-48 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 text-slate-900 dark:text-slate-100"
                          >
                            {state.ad.pods.map((pod) => (
                              <option key={pod.id} value={pod.id}>
                                {pod.name} ({pod.targetDurationSec}s)
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Duración Reservada (s):
                        </span>
                        <input
                          type="number"
                          min={5}
                          value={selectedNode.durationSec}
                          onChange={(e) => {
                            const val = Math.max(5, Number(e.target.value) || 30);
                            setDraftNodes((prev) =>
                              prev.map((n) => (n.id === selectedNode.id ? { ...n, durationSec: val } : n))
                            );
                          }}
                          className="w-28 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            seekMarker(selectedNode.atSec);
                            setActiveBreakState({
                              node: selectedNode,
                              remainingSec: selectedNode.durationSec,
                            });
                            setMarkerPlaying(true);
                          }}
                          className="rounded bg-[#2F6FED] hover:bg-blue-500 px-3 py-1.5 text-[11px] font-semibold text-white"
                        >
                          Previsualizar Break ({selectedNode.durationSec}s) en Monitor
                        </button>
                        <button
                          type="button"
                          onClick={() => setNonDestructiveLock((v) => !v)}
                          className={`rounded-full px-3 py-1 text-[11px] font-bold text-white ${
                            nonDestructiveLock ? 'bg-[#2F6FED]' : 'bg-slate-500'
                          }`}
                        >
                          Lock {nonDestructiveLock ? 'ON' : 'OFF'}
                        </button>
                      </div>
                    </div>
                  ) : selectedSeg ? (
                    <div className="space-y-3">
                      <label className="block">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Etiqueta del Segmento:
                        </span>
                        <input
                          type="text"
                          value={selectedSeg.label}
                          onChange={(e) =>
                            setDraftSegments((prev) =>
                              prev.map((s) => (s.id === selectedSeg.id ? { ...s, label: e.target.value } : s))
                            )
                          }
                          className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Entrada In (seg):
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftSegments((prev) =>
                                  prev.map((s) =>
                                    s.id === selectedSeg.id
                                      ? { ...s, inSec: Math.max(0, Math.min(s.outSec - 1, roundedPlayhead)) }
                                      : s
                                  )
                                )
                              }
                              className="rounded bg-blue-600 hover:bg-blue-500 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Usar Pausa
                            </button>
                          </div>
                          <input
                            type="number"
                            min={0}
                            value={selectedSeg.inSec}
                            onChange={(e) =>
                              setDraftSegments((prev) =>
                                prev.map((s) =>
                                  s.id === selectedSeg.id ? { ...s, inSec: Number(e.target.value) || 0 } : s
                                )
                              )
                            }
                            className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </label>
                        <label className="block">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Salida Out (seg):
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setDraftSegments((prev) =>
                                  prev.map((s) =>
                                    s.id === selectedSeg.id
                                      ? {
                                          ...s,
                                          outSec: Math.min(
                                            markerAsset.durationSec,
                                            Math.max(s.inSec + 1, roundedPlayhead)
                                          ),
                                        }
                                      : s
                                  )
                                )
                              }
                              className="rounded bg-blue-600 hover:bg-blue-500 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Usar Pausa
                            </button>
                          </div>
                          <input
                            type="number"
                            min={1}
                            value={selectedSeg.outSec}
                            onChange={(e) =>
                              setDraftSegments((prev) =>
                                prev.map((s) =>
                                  s.id === selectedSeg.id ? { ...s, outSec: Number(e.target.value) || 1 } : s
                                )
                              )
                            }
                            className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 font-mono text-slate-900 dark:text-slate-100 tabular-nums"
                          />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-600 dark:text-slate-400">
                      Selecciona o crea un segmento, nodo o tramo oculto.
                    </p>
                  )}

                  <p className="border-t border-slate-300 dark:border-[#333C4D] pt-2.5 text-[11px] text-slate-600 dark:text-slate-400">
                    Los cortes virtuales insertan disparadores SCTE-35 dinámicamente durante el playout sin alterar el archivo maestro; los tramos ocultos se saltan en reproducción y reducen la duración editada.
                  </p>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
