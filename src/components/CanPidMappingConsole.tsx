import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileCode2,
  Fuel,
  Gauge,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  CAN_PID_PRESETS,
  J1939_TARGET_CATALOG,
  evaluateRuleAgainstParsedFrame,
  isValidBitMaskHex,
  isValidMatchIdentifier,
  normalizeBitMaskHex,
  normalizeHexIdentifier,
  parseRawCanLine,
  type CanEndianness,
  type CanPidMappingRule,
  type CanPidPresetTemplate,
  type CanProtocolMode,
  type CanTargetMetric,
  type CustomCanDecodeStep,
} from '../shared/canPidMappings.ts';
import {
  EAST_AFRICAN_TRUCK_PACKS,
  computeProfileImportPreview,
  exportCanPidProfile,
  parseCanPidProfileText,
  type CanPidProfileRuleInput,
  type EastAfricanTruckPack,
} from '../shared/canPidProfiles.ts';
import { CanSignalVisualizer, type ExternalVisualizerSeed } from './CanSignalVisualizer.tsx';
import { QueryErrorBanner } from './ErrorBoundary.tsx';
import {
  Button,
  EmptyState,
  FieldLabel,
  GlassCard,
  Input,
  Modal,
  SelectInput,
  StatusText,
} from './ui/primitives.tsx';

export interface CanPidMappingApiRecord extends CanPidMappingRule {
  organizationId: string;
  hitCount: number;
  lastMatchedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface DraftRuleState {
  id: string | null;
  name: string;
  manufacturer: string;
  protocolMode: CanProtocolMode;
  matchIdentifier: string;
  targetMetric: CanTargetMetric;
  j1939Pgn: string;
  j1939Spn: string;
  startByte: number;
  byteLength: number;
  endianness: CanEndianness;
  bitMaskHex: string;
  bitShift: number;
  signed: boolean;
  scale: string;
  offset: string;
  minValid: string;
  maxValid: string;
  sampleFrameHex: string;
  notes: string;
  isActive: boolean;
}

function createDraftFromProfileRule(r: CanPidProfileRuleInput): DraftRuleState {
  return {
    id: null,
    name: r.name,
    manufacturer: r.manufacturer,
    protocolMode: r.protocolMode,
    matchIdentifier: r.matchIdentifier,
    targetMetric: r.targetMetric,
    j1939Pgn: r.j1939Pgn !== null ? String(r.j1939Pgn) : '',
    j1939Spn: r.j1939Spn !== null ? String(r.j1939Spn) : '',
    startByte: r.startByte,
    byteLength: r.byteLength,
    endianness: r.endianness,
    bitMaskHex: r.bitMaskHex || '',
    bitShift: r.bitShift,
    signed: r.signed,
    scale: String(r.scale),
    offset: String(r.offset),
    minValid: r.minValid !== null ? String(r.minValid) : '',
    maxValid: r.maxValid !== null ? String(r.maxValid) : '',
    sampleFrameHex: r.sampleFrameHex || '',
    notes: r.notes || '',
    isActive: true,
  };
}

function createDraftFromPreset(preset: CanPidPresetTemplate): DraftRuleState {
  return createDraftFromProfileRule({ ...preset.rule, isActive: true });
}

function createDraftFromRecord(rec: CanPidMappingApiRecord): DraftRuleState {
  return {
    id: rec.id,
    name: rec.name,
    manufacturer: rec.manufacturer,
    protocolMode: rec.protocolMode,
    matchIdentifier: rec.matchIdentifier,
    targetMetric: rec.targetMetric,
    j1939Pgn: rec.j1939Pgn !== null ? String(rec.j1939Pgn) : '',
    j1939Spn: rec.j1939Spn !== null ? String(rec.j1939Spn) : '',
    startByte: rec.startByte,
    byteLength: rec.byteLength,
    endianness: rec.endianness,
    bitMaskHex: rec.bitMaskHex || '',
    bitShift: rec.bitShift,
    signed: rec.signed,
    scale: String(rec.scale),
    offset: String(rec.offset),
    minValid: rec.minValid !== null ? String(rec.minValid) : '',
    maxValid: rec.maxValid !== null ? String(rec.maxValid) : '',
    sampleFrameHex: rec.sampleFrameHex || '',
    notes: rec.notes || '',
    isActive: rec.isActive,
  };
}

function toTypedRule(draft: DraftRuleState): CanPidMappingRule {
  const targetDef = J1939_TARGET_CATALOG[draft.targetMetric];
  const parsedPgn = draft.j1939Pgn.trim() ? Number(draft.j1939Pgn) : targetDef.defaultPgn;
  const parsedSpn = draft.j1939Spn.trim() ? Number(draft.j1939Spn) : targetDef.defaultSpn;
  const scaleNum = Number(draft.scale);
  const offsetNum = Number(draft.offset);

  return {
    id: draft.id || 'draft-preview',
    name: draft.name.trim() || 'Untitled CAN Rule',
    manufacturer: draft.manufacturer.trim().toUpperCase() || 'CUSTOM',
    protocolMode: draft.protocolMode,
    matchIdentifier: normalizeHexIdentifier(draft.matchIdentifier),
    targetMetric: draft.targetMetric,
    j1939Pgn: Number.isFinite(parsedPgn) ? parsedPgn : null,
    j1939Spn: Number.isFinite(parsedSpn) ? parsedSpn : null,
    startByte: Math.max(0, Math.min(7, Number(draft.startByte) || 0)),
    byteLength: Math.max(1, Math.min(4, Number(draft.byteLength) || 1)),
    endianness: draft.endianness,
    bitMaskHex: normalizeBitMaskHex(draft.bitMaskHex),
    bitShift: Math.max(0, Math.min(31, Number(draft.bitShift) || 0)),
    signed: Boolean(draft.signed),
    scale: Number.isFinite(scaleNum) && scaleNum !== 0 ? scaleNum : 1,
    offset: Number.isFinite(offsetNum) ? offsetNum : 0,
    minValid: draft.minValid.trim() !== '' && Number.isFinite(Number(draft.minValid)) ? Number(draft.minValid) : null,
    maxValid: draft.maxValid.trim() !== '' && Number.isFinite(Number(draft.maxValid)) ? Number(draft.maxValid) : null,
    sampleFrameHex: draft.sampleFrameHex.trim() || null,
    notes: draft.notes.trim() || null,
    isActive: draft.isActive,
  };
}

export function CanPidMappingConsole() {
  const { activeOrg, apiFetch, can } = useAuth();
  const qc = useQueryClient();
  const canManage = can('org:manage');
  const canTest = can('tracking:write');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'FUEL' | 'ODOMETER' | 'ENGINE'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'PAUSED'>('ALL');
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftRuleState>(() => createDraftFromPreset(CAN_PID_PRESETS[0]));
  const [testFrameInput, setTestFrameInput] = useState(
    CAN_PID_PRESETS[0].rule.sampleFrameHex || '18FEF200#4001FFFFFFFFFFFF'
  );
  const [testMode, setTestMode] = useState<'DRAFT' | 'ALL_ACTIVE'>('DRAFT');
  const [serverTestResult, setServerTestResult] = useState<{
    steps: CustomCanDecodeStep[];
    metrics: Record<string, number>;
    normalized: Record<string, unknown>;
  } | null>(null);

  const [exportActiveOnly, setExportActiveOnly] = useState(false);
  const [selectedPackId, setSelectedPackId] = useState<string>(EAST_AFRICAN_TRUCK_PACKS[0].id);
  const [visualizerSeed, setVisualizerSeed] = useState<ExternalVisualizerSeed | null>(null);

  // Import / Preview & Merge modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importSourceLabel, setImportSourceLabel] = useState('Custom JSON / YAML Profile');
  const [importFormatHint, setImportFormatHint] = useState<'auto' | 'json' | 'yaml'>('auto');
  const [importRawText, setImportRawText] = useState('');
  const [selectedImportIndices, setSelectedImportIndices] = useState<number[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['telematics-pid-mappings', activeOrg?.id],
    queryFn: () =>
      apiFetch<{
        mappings: CanPidMappingApiRecord[];
        eastAfricanPacks?: EastAfricanTruckPack[];
      }>('/telematics/pid-mappings'),
    enabled: Boolean(activeOrg?.id),
  });

  const mappings = data?.mappings ?? [];
  const eastAfricanPacks = data?.eastAfricanPacks ?? EAST_AFRICAN_TRUCK_PACKS;
  const activePack = useMemo(
    () => eastAfricanPacks.find((p) => p.id === selectedPackId) ?? eastAfricanPacks[0],
    [eastAfricanPacks, selectedPackId]
  );

  const parsedImport = useMemo(() => {
    if (!importRawText.trim()) return null;
    return parseCanPidProfileText(importRawText, importFormatHint);
  }, [importRawText, importFormatHint]);

  const importPreview = useMemo(() => {
    if (!parsedImport?.ok) return null;
    return computeProfileImportPreview(parsedImport.rules, mappings);
  }, [parsedImport, mappings]);

  useEffect(() => {
    if (!importPreview) {
      setSelectedImportIndices([]);
      return;
    }
    setSelectedImportIndices(importPreview.items.filter((i) => i.status === 'NEW').map((i) => i.index));
  }, [importPreview]);

  useEffect(() => {
    if (!selectedRuleId && mappings.length > 0) {
      const first = mappings[0];
      setSelectedRuleId(first.id);
      setDraft(createDraftFromRecord(first));
      if (first.sampleFrameHex) {
        setTestFrameInput(first.sampleFrameHex);
      }
    }
  }, [mappings, selectedRuleId]);

  const filteredMappings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mappings.filter((m) => {
      const targetMeta = J1939_TARGET_CATALOG[m.targetMetric];
      if (categoryFilter !== 'ALL' && targetMeta?.category !== categoryFilter) return false;
      if (statusFilter === 'ACTIVE' && !m.isActive) return false;
      if (statusFilter === 'PAUSED' && m.isActive) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.manufacturer.toLowerCase().includes(q) ||
        m.matchIdentifier.toLowerCase().includes(q) ||
        String(m.j1939Pgn ?? '').includes(q) ||
        String(m.j1939Spn ?? '').includes(q) ||
        (targetMeta?.label.toLowerCase().includes(q) ?? false)
      );
    });
  }, [mappings, searchQuery, categoryFilter, statusFilter]);

  const summary = useMemo(() => {
    const activeCount = mappings.filter((m) => m.isActive).length;
    const fuelCount = mappings.filter(
      (m) => m.targetMetric === 'fuelRateLph' || m.targetMetric === 'fuelLevelPct'
    ).length;
    const odoCount = mappings.filter((m) => m.targetMetric === 'odometerKm').length;
    const totalHits = mappings.reduce((acc, m) => acc + (m.hitCount || 0), 0);
    return { activeCount, fuelCount, odoCount, totalHits };
  }, [mappings]);

  const typedRule = useMemo(() => toTypedRule(draft), [draft]);

  const validationError = useMemo(() => {
    if (!draft.name.trim() || draft.name.trim().length < 2) {
      return 'Rule name must be at least 2 characters.';
    }
    if (!isValidMatchIdentifier(draft.protocolMode, draft.matchIdentifier)) {
      return `Invalid ${draft.protocolMode} identifier "${draft.matchIdentifier}".`;
    }
    if (!isValidBitMaskHex(draft.bitMaskHex)) {
      return 'Bitmask must be 1–8 hex characters (e.g. 0FFF) or empty.';
    }
    if (draft.startByte + draft.byteLength > 8) {
      return `Byte range [${draft.startByte}..${draft.startByte + draft.byteLength - 1}] exceeds 8-byte CAN payload.`;
    }
    const scaleNum = Number(draft.scale);
    if (!Number.isFinite(scaleNum) || scaleNum === 0) {
      return 'Scale multiplier must be a finite non-zero number.';
    }
    const offsetNum = Number(draft.offset);
    if (!Number.isFinite(offsetNum)) {
      return 'Offset must be a finite number.';
    }
    if (
      draft.minValid.trim() !== '' &&
      draft.maxValid.trim() !== '' &&
      Number(draft.minValid) > Number(draft.maxValid)
    ) {
      return 'Min valid value cannot exceed max valid value.';
    }
    return null;
  }, [draft]);

  // Live instant client-side preview against raw CAN frame input
  const livePreview = useMemo(() => {
    const lines = testFrameInput
      .split(/[\r\n|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedFrames = lines
      .map((l) => parseRawCanLine(l))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));

    if (testMode === 'ALL_ACTIVE') {
      const activeRules = mappings.filter((m) => m.isActive);
      const steps: CustomCanDecodeStep[] = [];
      for (const frame of parsedFrames) {
        for (const rule of activeRules) {
          const step = evaluateRuleAgainstParsedFrame(rule, frame);
          if (step.matched) steps.push(step);
        }
      }
      return { parsedFrames, steps };
    }

    const steps: CustomCanDecodeStep[] = [];
    for (const frame of parsedFrames) {
      steps.push(evaluateRuleAgainstParsedFrame(typedRule, frame));
    }
    return { parsedFrames, steps };
  }, [testFrameInput, testMode, mappings, typedRule]);

  const primaryFrameBytes = livePreview.parsedFrames[0]?.payloadBytes ?? [];

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: draft.name.trim(),
        manufacturer: draft.manufacturer.trim().toUpperCase() || 'CUSTOM',
        protocolMode: draft.protocolMode,
        matchIdentifier: normalizeHexIdentifier(draft.matchIdentifier),
        targetMetric: draft.targetMetric,
        j1939Pgn: draft.j1939Pgn.trim() ? Number(draft.j1939Pgn) : null,
        j1939Spn: draft.j1939Spn.trim() ? Number(draft.j1939Spn) : null,
        startByte: Number(draft.startByte),
        byteLength: Number(draft.byteLength),
        endianness: draft.endianness,
        bitMaskHex: normalizeBitMaskHex(draft.bitMaskHex),
        bitShift: Number(draft.bitShift) || 0,
        signed: draft.signed,
        scale: Number(draft.scale),
        offset: Number(draft.offset) || 0,
        minValid: draft.minValid.trim() !== '' ? Number(draft.minValid) : null,
        maxValid: draft.maxValid.trim() !== '' ? Number(draft.maxValid) : null,
        sampleFrameHex: draft.sampleFrameHex.trim() || null,
        notes: draft.notes.trim() || null,
        isActive: draft.isActive,
      };

      if (draft.id) {
        return apiFetch<{ mapping: CanPidMappingApiRecord }>(`/telematics/pid-mappings/${draft.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<{ mapping: CanPidMappingApiRecord }>('/telematics/pid-mappings', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      toast.success(draft.id ? `Updated rule "${res.mapping.name}"` : `Created rule "${res.mapping.name}"`);
      setSelectedRuleId(res.mapping.id);
      setDraft(createDraftFromRecord(res.mapping));
      qc.invalidateQueries({ queryKey: ['telematics-pid-mappings', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (rec: CanPidMappingApiRecord) =>
      apiFetch<{ mapping: CanPidMappingApiRecord }>(`/telematics/pid-mappings/${rec.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !rec.isActive }),
      }),
    onSuccess: (res) => {
      toast.success(res.mapping.isActive ? `Activated "${res.mapping.name}"` : `Paused "${res.mapping.name}"`);
      if (draft.id === res.mapping.id) {
        setDraft(createDraftFromRecord(res.mapping));
      }
      qc.invalidateQueries({ queryKey: ['telematics-pid-mappings', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/telematics/pid-mappings/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: (_res, deletedId) => {
      toast.success('CAN PID mapping deleted');
      if (selectedRuleId === deletedId) {
        setSelectedRuleId(null);
        setDraft(createDraftFromPreset(CAN_PID_PRESETS[0]));
      }
      qc.invalidateQueries({ queryKey: ['telematics-pid-mappings', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const serverTestMutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = {
        rawFrames: testFrameInput,
      };
      if (testMode === 'DRAFT') {
        payload.rule = {
          name: draft.name.trim() || 'Draft Rule',
          manufacturer: draft.manufacturer.trim().toUpperCase() || 'CUSTOM',
          protocolMode: draft.protocolMode,
          matchIdentifier: normalizeHexIdentifier(draft.matchIdentifier),
          targetMetric: draft.targetMetric,
          j1939Pgn: draft.j1939Pgn.trim() ? Number(draft.j1939Pgn) : null,
          j1939Spn: draft.j1939Spn.trim() ? Number(draft.j1939Spn) : null,
          startByte: Number(draft.startByte),
          byteLength: Number(draft.byteLength),
          endianness: draft.endianness,
          bitMaskHex: normalizeBitMaskHex(draft.bitMaskHex),
          bitShift: Number(draft.bitShift) || 0,
          signed: draft.signed,
          scale: Number(draft.scale),
          offset: Number(draft.offset) || 0,
          minValid: draft.minValid.trim() !== '' ? Number(draft.minValid) : null,
          maxValid: draft.maxValid.trim() !== '' ? Number(draft.maxValid) : null,
          sampleFrameHex: draft.sampleFrameHex.trim() || null,
          isActive: true,
        };
      }
      return apiFetch<{
        steps: CustomCanDecodeStep[];
        metrics: Record<string, number>;
        normalized: Record<string, unknown>;
      }>('/telematics/pid-mappings/test', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      setServerTestResult(res);
      const decodedCount = res.steps.filter((s) => s.status === 'DECODED').length;
      if (decodedCount > 0) {
        toast.success(`Server decoder extracted ${decodedCount} J1939 metric${decodedCount > 1 ? 's' : ''}`);
      } else {
        toast.warning('No matching CAN frames decoded by selected rule(s)');
      }
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const loadPresetIntoEditor = (preset: CanPidPresetTemplate) => {
    setSelectedRuleId(null);
    setDraft(createDraftFromPreset(preset));
    if (preset.rule.sampleFrameHex) {
      setTestFrameInput(preset.rule.sampleFrameHex);
    }
    setTestMode('DRAFT');
    setServerTestResult(null);
    toast.info(`Loaded preset "${preset.name}" into editor`);
  };

  const handleSelectRule = (rec: CanPidMappingApiRecord) => {
    setSelectedRuleId(rec.id);
    setDraft(createDraftFromRecord(rec));
    if (rec.sampleFrameHex) {
      setTestFrameInput(rec.sampleFrameHex);
    }
    setTestMode('DRAFT');
    setServerTestResult(null);
  };

  const handleStartNewRule = () => {
    setSelectedRuleId(null);
    setDraft({
      id: null,
      name: '',
      manufacturer: 'ISUZU',
      protocolMode: 'CAN_ID',
      matchIdentifier: '3B4',
      targetMetric: 'fuelRateLph',
      j1939Pgn: String(J1939_TARGET_CATALOG.fuelRateLph.defaultPgn),
      j1939Spn: String(J1939_TARGET_CATALOG.fuelRateLph.defaultSpn),
      startByte: 0,
      byteLength: 2,
      endianness: 'LITTLE_ENDIAN',
      bitMaskHex: '',
      bitShift: 0,
      signed: false,
      scale: '0.05',
      offset: '0',
      minValid: '0',
      maxValid: '250',
      sampleFrameHex: '3B4#4001000000000000',
      notes: '',
      isActive: true,
    });
    setTestFrameInput('3B4#4001000000000000');
    setTestMode('DRAFT');
    setServerTestResult(null);
  };

  const handleTargetMetricChange = (nextMetric: CanTargetMetric) => {
    const def = J1939_TARGET_CATALOG[nextMetric];
    setDraft((prev) => ({
      ...prev,
      targetMetric: nextMetric,
      j1939Pgn: String(def.defaultPgn),
      j1939Spn: String(def.defaultSpn),
    }));
  };

  const exportProfileMutation = useMutation({
    mutationFn: (format: 'json' | 'yaml') =>
      apiFetch<{
        format: 'json' | 'yaml';
        filename: string;
        content: string;
        ruleCount: number;
      }>(`/telematics/pid-mappings/export?format=${format}&activeOnly=${exportActiveOnly ? 'true' : 'false'}`),
    onSuccess: (res) => {
      const mimeType = res.format === 'yaml' ? 'application/yaml;charset=utf-8' : 'application/json;charset=utf-8';
      const blob = new Blob([res.content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Exported ${res.ruleCount} CAN PID rule${res.ruleCount === 1 ? '' : 's'} as ${res.format.toUpperCase()}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const importProfileMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        profileName: string;
        importedCount: number;
        skippedDuplicates: number;
      }>('/telematics/pid-mappings/import', {
        method: 'POST',
        body: JSON.stringify({
          profileText: importRawText,
          format: importFormatHint,
          profileName: importSourceLabel,
          selectedIndices: selectedImportIndices,
          conflictStrategy: 'SKIP_DUPLICATES',
        }),
      }),
    onSuccess: (res) => {
      if (res.importedCount > 0) {
        toast.success(
          `Merged ${res.importedCount} new rule${res.importedCount === 1 ? '' : 's'}${
            res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicate${res.skippedDuplicates === 1 ? '' : 's'} skipped)` : ''
          }`
        );
      } else {
        toast.info(`No new rules merged (${res.skippedDuplicates} duplicate${res.skippedDuplicates === 1 ? '' : 's'} skipped)`);
      }
      setImportModalOpen(false);
      qc.invalidateQueries({ queryKey: ['telematics-pid-mappings', activeOrg?.id] });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const openImportWithPack = (pack: EastAfricanTruckPack) => {
    const yamlContent = exportCanPidProfile(pack.rules, {
      format: 'yaml',
      profileName: pack.truckFamily,
      region: 'EAST_AFRICA',
      description: pack.summary,
    });
    setImportSourceLabel(pack.truckFamily);
    setImportFormatHint('yaml');
    setImportRawText(yamlContent);
    setImportModalOpen(true);
  };

  const handleDownloadPackYaml = (pack: EastAfricanTruckPack) => {
    const yamlContent = exportCanPidProfile(pack.rules, {
      format: 'yaml',
      profileName: pack.truckFamily,
      region: 'EAST_AFRICA',
      description: pack.summary,
    });
    const blob = new Blob([yamlContent], { type: 'application/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pack.id}.yaml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`Downloaded ${pack.truckFamily} YAML preset`);
  };

  const handleImportFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 250_000) {
      toast.error('Profile file exceeds 250 KB limit');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const lower = file.name.toLowerCase();
      setImportSourceLabel(file.name);
      setImportFormatHint(lower.endsWith('.yaml') || lower.endsWith('.yml') ? 'yaml' : lower.endsWith('.json') ? 'json' : 'auto');
      setImportRawText(content);
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const loadProfileRuleIntoEditor = (rule: CanPidProfileRuleInput, label?: string) => {
    setSelectedRuleId(null);
    setDraft(createDraftFromProfileRule(rule));
    if (rule.sampleFrameHex) {
      setTestFrameInput(rule.sampleFrameHex);
    }
    setTestMode('DRAFT');
    setServerTestResult(null);
    toast.info(`Loaded "${label || rule.name}" into editor`);
  };

  if (error) {
    return <QueryErrorBanner error={error} onRetry={() => void refetch()} />;
  }

  return (
    <div className="space-y-5">
      {/* Top Profile Portability Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-white/[0.04] border border-white/12">
        <div className="flex items-center gap-2.5">
          <FileCode2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <div>
            <div className="text-sm font-semibold text-white">CAN PID Profile Portability &amp; Live Signal Curve</div>
            <div className="text-[11px] text-slate-400">
              Export rules as JSON/YAML, merge East African commercial truck packs with duplicate skipping, and inspect live fuel/odometer curves
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-300 mr-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={exportActiveOnly}
              onChange={(e) => setExportActiveOnly(e.target.checked)}
              className="rounded border-white/25 bg-slate-900 text-emerald-500"
            />
            <span>Active only</span>
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={exportProfileMutation.isPending}
            onClick={() => exportProfileMutation.mutate('json')}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exportProfileMutation.isPending}
            onClick={() => exportProfileMutation.mutate('yaml')}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export YAML</span>
          </Button>
          {canManage && (
            <Button
              size="sm"
              variant="emerald"
              onClick={() => {
                setImportSourceLabel('Custom JSON / YAML Profile');
                setImportFormatHint('auto');
                setImportRawText('');
                setImportModalOpen(true);
              }}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Profile</span>
            </Button>
          )}
        </div>
      </div>

      {/* Top KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/12">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Active PID Rules</span>
            <Cpu className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-white">
            {summary.activeCount}{' '}
            <span className="text-xs font-normal text-slate-400">/ {mappings.length}</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Webhooks · ELM327 · Sandbox</div>
        </div>

        <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/12">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>J1939 Fuel Mappings</span>
            <Fuel className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-white">{summary.fuelCount}</div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">PGN 65266 · PGN 65276</div>
        </div>

        <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/12">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>J1939 Odometer Rules</span>
            <Gauge className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-white">{summary.odoCount}</div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono-tabular">PGN 65217 · PGN 65248</div>
        </div>

        <div className="p-3.5 rounded-xl bg-white/[0.04] border border-white/12">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Decoded Frame Hits</span>
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 text-xl font-bold font-mono-tabular text-emerald-300">
            {summary.totalHits.toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Live ingestion translations</div>
        </div>
      </div>

      {/* Real-Time Recharts Fuel Rate & Odometer Delta Visualizer */}
      <CanSignalVisualizer activeOrgRules={mappings} externalSeed={visualizerSeed} />

      {/* East African Commercial Truck Community Preset Library */}
      <GlassCard className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-white">
                East African Commercial Truck Community CAN PID Packs
              </h2>
              <p className="text-[11px] text-slate-400">
                Verified J1939 FMS, Hitachi ECM, and Mode 22 CAN profiles for regional cargo, bus, and tipper fleets
              </p>
            </div>
          </div>
          {canManage && (
            <Button size="sm" variant="outline" onClick={handleStartNewRule}>
              <Plus className="w-3.5 h-3.5" />
              <span>Blank Custom Rule</span>
            </Button>
          )}
        </div>

        {/* 5 Truck Family Switcher */}
        <div className="flex flex-wrap items-center gap-1.5">
          {eastAfricanPacks.map((pack) => {
            const active = pack.id === activePack.id;
            return (
              <button
                key={pack.id}
                type="button"
                onClick={() => setSelectedPackId(pack.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap border ${
                  active
                    ? 'bg-emerald-500/18 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/[0.03] border-white/10 text-slate-300 hover:text-white hover:border-white/25'
                }`}
              >
                {pack.truckFamily}
              </button>
            );
          })}
        </div>

        {activePack && (
          <div className="p-3.5 rounded-xl bg-slate-950/65 border border-white/10 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/10">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="text-sm font-bold text-white">{activePack.truckFamily}</div>
                <div className="text-xs text-slate-300 font-mono-tabular">
                  {activePack.models} · <span className="text-sky-300">{activePack.busProtocol}</span>
                </div>
                <p className="text-xs text-slate-400">
                  {activePack.corridorFocus} — {activePack.summary}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setVisualizerSeed({
                      label: activePack.truckFamily,
                      packId: activePack.id,
                      nonce: Date.now(),
                    })
                  }
                >
                  <Activity className="w-3.5 h-3.5 text-amber-400" />
                  <span>Play in Visualizer</span>
                </Button>
                <Button size="sm" variant="outline" onClick={() => handleDownloadPackYaml(activePack)}>
                  <Download className="w-3.5 h-3.5" />
                  <span>Pack YAML</span>
                </Button>
                {canManage && (
                  <Button size="sm" variant="emerald" onClick={() => openImportWithPack(activePack)}>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Preview &amp; Merge Pack ({activePack.rules.length})</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {activePack.rules.map((rule, idx) => {
                const targetDef = J1939_TARGET_CATALOG[rule.targetMetric];
                return (
                  <div
                    key={`${activePack.id}-rule-${idx}`}
                    className="p-3 rounded-lg bg-white/[0.03] border border-white/10 flex flex-col justify-between gap-2"
                  >
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{rule.name}</span>
                        <span className="font-mono-tabular text-[11px] text-emerald-300 shrink-0">
                          {rule.matchIdentifier}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono-tabular text-slate-400">
                        PGN {rule.j1939Pgn ?? targetDef.defaultPgn} · SPN {rule.j1939Spn ?? targetDef.defaultSpn} · ×
                        {rule.scale} {targetDef.unit}
                      </div>
                      {rule.notes && <p className="text-[11px] text-slate-400 line-clamp-2">{rule.notes}</p>}
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px]">
                      <span className="font-mono-tabular text-slate-500 truncate max-w-[165px]">
                        {rule.sampleFrameHex || ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => loadProfileRuleIntoEditor(rule, rule.name)}
                        className="text-emerald-300 hover:underline font-semibold cursor-pointer shrink-0"
                      >
                        Load in Editor
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </GlassCard>

      {/* Main Split Directory & Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Rule Directory */}
        <GlassCard className="lg:col-span-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-white">CAN PID Rule Directory</h2>
              <p className="text-xs text-slate-400">
                Select a mapping rule to inspect its byte layout or test raw frames
              </p>
            </div>
            <span className="font-mono-tabular text-xs text-slate-300">{filteredMappings.length} shown</span>
          </div>

          <div className="space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search CAN ID, PGN, SPN, or OEM..."
                className="pl-9 h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <SelectInput
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as any)}
                className="h-9 text-xs"
                aria-label="Filter by J1939 metric category"
              >
                <option value="ALL">All Metrics</option>
                <option value="FUEL">J1939 Fuel (Rate &amp; Level)</option>
                <option value="ODOMETER">J1939 Odometer</option>
                <option value="ENGINE">Auxiliary Engine</option>
              </SelectInput>
              <SelectInput
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="h-9 text-xs"
                aria-label="Filter by status"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active Only</option>
                <option value="PAUSED">Paused Only</option>
              </SelectInput>
            </div>
          </div>

          {isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="h-20 rounded-xl bg-white/[0.03] border border-white/10 animate-pulse" />
              ))}
            </div>
          ) : filteredMappings.length === 0 ? (
            <EmptyState
              icon={Cpu}
              title="No matching CAN PID rules"
              description="Create a custom CAN/OBD-II translation rule or load a manufacturer preset above."
              action={
                canManage ? (
                  <Button size="sm" variant="emerald" onClick={() => loadPresetIntoEditor(CAN_PID_PRESETS[0])}>
                    <Plus className="w-3.5 h-3.5" />
                    <span>Load J1939 Fuel Preset</span>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2 max-h-[680px] overflow-y-auto pr-1">
              {filteredMappings.map((rule) => {
                const isSelected = selectedRuleId === rule.id;
                const targetDef = J1939_TARGET_CATALOG[rule.targetMetric];
                return (
                  <div
                    key={rule.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectRule(rule)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectRule(rule);
                      }
                    }}
                    className={`p-3 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                      isSelected
                        ? 'bg-emerald-500/12 border-emerald-400/45'
                        : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">{rule.name}</div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-tabular text-slate-300 mt-0.5">
                          <span className="text-emerald-300">{rule.manufacturer}</span>
                          <span className="text-slate-500">·</span>
                          <span>
                            {rule.protocolMode === 'J1939_PGN'
                              ? `PGN ${rule.matchIdentifier}`
                              : rule.protocolMode === 'OBD_MODE22'
                                ? `PID ${rule.matchIdentifier}`
                                : `CAN 0x${rule.matchIdentifier}`}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-500" />
                          <span className="text-sky-300">
                            {targetDef?.label.replace('J1939 ', '')} ({targetDef?.unit})
                          </span>
                        </div>
                      </div>
                      <StatusText status={rule.isActive ? 'ACTIVE' : 'PAUSED'} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/10 text-[11px] font-mono-tabular text-slate-400">
                      <span>
                        B[{rule.startByte}..{rule.startByte + rule.byteLength - 1}] ·{' '}
                        {rule.endianness === 'LITTLE_ENDIAN' ? 'LE' : 'BE'}
                        {rule.bitMaskHex ? ` · &${rule.bitMaskHex}` : ''} · ×{rule.scale}
                        {rule.offset !== 0 ? ` ${rule.offset >= 0 ? '+' : ''}${rule.offset}` : ''}
                      </span>
                      <span>{rule.hitCount} hits</span>
                    </div>

                    {canManage && (
                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          disabled={toggleActiveMutation.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleActiveMutation.mutate(rule);
                          }}
                        >
                          {rule.isActive ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                          <span>{rule.isActive ? 'Pause' : 'Activate'}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px] text-rose-300 hover:text-rose-200"
                          disabled={deleteMutation.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteMutation.mutate(rule.id);
                          }}
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </GlassCard>

        {/* Right: Rule Editor, Byte Visualizer & Interactive Tester */}
        <div className="lg:col-span-7 space-y-5">
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
              <div>
                <h2 className="text-base font-bold text-white">
                  {draft.id ? 'Edit CAN PID Mapping Rule' : 'New CAN PID Mapping Rule'}
                </h2>
                <p className="text-xs text-slate-400">
                  Deterministic bit/byte extraction into canonical SAE J1939 fuel and odometer metrics
                </p>
              </div>
              <div className="flex items-center gap-2">
                {draft.id && (
                  <Button size="sm" variant="outline" onClick={handleStartNewRule}>
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>New Rule</span>
                  </Button>
                )}
                {canManage && (
                  <Button
                    size="sm"
                    variant="emerald"
                    disabled={Boolean(validationError) || saveMutation.isPending}
                    onClick={() => saveMutation.mutate()}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{draft.id ? 'Save Changes' : 'Create PID Rule'}</span>
                  </Button>
                )}
              </div>
            </div>

            {validationError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-400/30 text-xs text-rose-300">
                {validationError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <FieldLabel>Rule Name</FieldLabel>
                <Input
                  value={draft.name}
                  onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Isuzu 4HK1 Proprietary Fuel Burn"
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Manufacturer / OEM</FieldLabel>
                <SelectInput
                  value={draft.manufacturer}
                  onChange={(e) => setDraft((p) => ({ ...p, manufacturer: e.target.value }))}
                  disabled={!canManage}
                >
                  <option value="GENERIC_J1939">Generic SAE J1939</option>
                  <option value="ISUZU">Isuzu / Hitachi</option>
                  <option value="SCANIA">Scania / FMS</option>
                  <option value="VOLVO">Volvo / Mack</option>
                  <option value="MERCEDES">Mercedes-Benz Actros</option>
                  <option value="TOYOTA">Toyota / Hino</option>
                  <option value="CUSTOM">Custom OEM</option>
                </SelectInput>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel>Protocol Mode</FieldLabel>
                <SelectInput
                  value={draft.protocolMode}
                  onChange={(e) => setDraft((p) => ({ ...p, protocolMode: e.target.value as CanProtocolMode }))}
                  disabled={!canManage}
                >
                  <option value="J1939_PGN">SAE J1939 PGN</option>
                  <option value="CAN_ID">Raw CAN Arb ID</option>
                  <option value="OBD_MODE22">OBD-II Mode 22 PID</option>
                </SelectInput>
              </div>

              <div>
                <FieldLabel>
                  {draft.protocolMode === 'J1939_PGN'
                    ? 'PGN / 29-bit Hex'
                    : draft.protocolMode === 'OBD_MODE22'
                      ? 'Mode 22 PID Hex'
                      : 'CAN Arb ID (Hex)'}
                </FieldLabel>
                <Input
                  className="font-mono-tabular uppercase"
                  value={draft.matchIdentifier}
                  onChange={(e) => setDraft((p) => ({ ...p, matchIdentifier: e.target.value.toUpperCase() }))}
                  placeholder={
                    draft.protocolMode === 'J1939_PGN'
                      ? 'FEF2'
                      : draft.protocolMode === 'OBD_MODE22'
                        ? '22104A'
                        : '3B4'
                  }
                  disabled={!canManage}
                />
              </div>

              <div className="sm:col-span-2">
                <FieldLabel>Target J1939 Metric</FieldLabel>
                <SelectInput
                  value={draft.targetMetric}
                  onChange={(e) => handleTargetMetricChange(e.target.value as CanTargetMetric)}
                  disabled={!canManage}
                >
                  {Object.values(J1939_TARGET_CATALOG).map((t) => (
                    <option key={t.metric} value={t.metric}>
                      {t.label} (PGN {t.defaultPgn} / SPN {t.defaultSpn} · {t.unit})
                    </option>
                  ))}
                </SelectInput>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel>Target J1939 PGN</FieldLabel>
                <Input
                  type="number"
                  className="font-mono-tabular"
                  value={draft.j1939Pgn}
                  onChange={(e) => setDraft((p) => ({ ...p, j1939Pgn: e.target.value }))}
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Target J1939 SPN</FieldLabel>
                <Input
                  type="number"
                  className="font-mono-tabular"
                  value={draft.j1939Spn}
                  onChange={(e) => setDraft((p) => ({ ...p, j1939Spn: e.target.value }))}
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Start Byte (0–7)</FieldLabel>
                <SelectInput
                  value={draft.startByte}
                  onChange={(e) => setDraft((p) => ({ ...p, startByte: Number(e.target.value) }))}
                  disabled={!canManage}
                >
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((idx) => (
                    <option key={idx} value={idx}>
                      Byte {idx}
                    </option>
                  ))}
                </SelectInput>
              </div>
              <div>
                <FieldLabel>Byte Length (1–4)</FieldLabel>
                <SelectInput
                  value={draft.byteLength}
                  onChange={(e) => setDraft((p) => ({ ...p, byteLength: Number(e.target.value) }))}
                  disabled={!canManage}
                >
                  {[1, 2, 3, 4].map((len) => (
                    <option key={len} value={len}>
                      {len} byte{len > 1 ? 's' : ''} ({len * 8}-bit)
                    </option>
                  ))}
                </SelectInput>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel>Byte Order (Endianness)</FieldLabel>
                <SelectInput
                  value={draft.endianness}
                  onChange={(e) => setDraft((p) => ({ ...p, endianness: e.target.value as CanEndianness }))}
                  disabled={!canManage}
                >
                  <option value="LITTLE_ENDIAN">Little Endian (Intel / J1939)</option>
                  <option value="BIG_ENDIAN">Big Endian (Motorola)</option>
                </SelectInput>
              </div>
              <div>
                <FieldLabel>Bitmask (Hex, optional)</FieldLabel>
                <Input
                  className="font-mono-tabular uppercase"
                  value={draft.bitMaskHex}
                  onChange={(e) => setDraft((p) => ({ ...p, bitMaskHex: e.target.value.toUpperCase() }))}
                  placeholder="e.g. 0FFF"
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Right Bit Shift (0–31)</FieldLabel>
                <Input
                  type="number"
                  min={0}
                  max={31}
                  className="font-mono-tabular"
                  value={draft.bitShift}
                  onChange={(e) => setDraft((p) => ({ ...p, bitShift: Number(e.target.value) || 0 }))}
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Signedness</FieldLabel>
                <SelectInput
                  value={draft.signed ? 'SIGNED' : 'UNSIGNED'}
                  onChange={(e) => setDraft((p) => ({ ...p, signed: e.target.value === 'SIGNED' }))}
                  disabled={!canManage}
                >
                  <option value="UNSIGNED">Unsigned</option>
                  <option value="SIGNED">Signed (2&apos;s Comp)</option>
                </SelectInput>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <FieldLabel>Scale Multiplier</FieldLabel>
                <Input
                  type="number"
                  step="any"
                  className="font-mono-tabular"
                  value={draft.scale}
                  onChange={(e) => setDraft((p) => ({ ...p, scale: e.target.value }))}
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Linear Offset</FieldLabel>
                <Input
                  type="number"
                  step="any"
                  className="font-mono-tabular"
                  value={draft.offset}
                  onChange={(e) => setDraft((p) => ({ ...p, offset: e.target.value }))}
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Min Valid ({J1939_TARGET_CATALOG[draft.targetMetric].unit})</FieldLabel>
                <Input
                  type="number"
                  step="any"
                  className="font-mono-tabular"
                  value={draft.minValid}
                  onChange={(e) => setDraft((p) => ({ ...p, minValid: e.target.value }))}
                  placeholder="0"
                  disabled={!canManage}
                />
              </div>
              <div>
                <FieldLabel>Max Valid ({J1939_TARGET_CATALOG[draft.targetMetric].unit})</FieldLabel>
                <Input
                  type="number"
                  step="any"
                  className="font-mono-tabular"
                  value={draft.maxValid}
                  onChange={(e) => setDraft((p) => ({ ...p, maxValid: e.target.value }))}
                  placeholder="250"
                  disabled={!canManage}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <FieldLabel>Sample Reference CAN Frame</FieldLabel>
                <Input
                  className="font-mono-tabular text-xs"
                  value={draft.sampleFrameHex}
                  onChange={(e) => setDraft((p) => ({ ...p, sampleFrameHex: e.target.value }))}
                  placeholder="18FEF200#4001FFFFFFFFFFFF"
                  disabled={!canManage}
                />
              </div>
              <div className="flex items-end justify-between gap-3">
                <div className="flex-1">
                  <FieldLabel>Notes</FieldLabel>
                  <Input
                    className="text-xs"
                    value={draft.notes}
                    onChange={(e) => setDraft((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="Optional DBC / OEM scaling notes"
                    disabled={!canManage}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-200 pb-2.5 cursor-pointer select-none shrink-0">
                  <input
                    type="checkbox"
                    checked={draft.isActive}
                    onChange={(e) => setDraft((p) => ({ ...p, isActive: e.target.checked }))}
                    disabled={!canManage}
                    className="rounded border-white/25 bg-slate-900 text-emerald-500"
                  />
                  <span>Active</span>
                </label>
              </div>
            </div>

            {/* 8-Byte CAN Payload Lane Visualizer */}
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-white/10 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-white">8-Byte CAN Payload Lane Visualizer</span>
                <span className="font-mono-tabular text-[11px] text-slate-400">
                  {draft.endianness === 'LITTLE_ENDIAN'
                    ? 'Little Endian: low-address byte is LSB'
                    : 'Big Endian: low-address byte is MSB'}
                  {draft.bitMaskHex ? ` · Mask 0x${normalizeBitMaskHex(draft.bitMaskHex)}` : ''}
                  {draft.bitShift > 0 ? ` >> ${draft.bitShift}` : ''}
                </span>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                {[0, 1, 2, 3, 4, 5, 6, 7].map((byteIdx) => {
                  const inWindow =
                    byteIdx >= draft.startByte && byteIdx < draft.startByte + draft.byteLength;
                  const byteVal = primaryFrameBytes[byteIdx];
                  const byteHex =
                    byteVal !== undefined ? byteVal.toString(16).toUpperCase().padStart(2, '0') : '--';
                  const relPos = byteIdx - draft.startByte;
                  const roleTag = !inWindow
                    ? ''
                    : draft.byteLength === 1
                      ? 'VAL'
                      : draft.endianness === 'LITTLE_ENDIAN'
                        ? relPos === 0
                          ? 'LSB'
                          : relPos === draft.byteLength - 1
                            ? 'MSB'
                            : `B${relPos}`
                        : relPos === 0
                          ? 'MSB'
                          : relPos === draft.byteLength - 1
                            ? 'LSB'
                            : `B${relPos}`;

                  return (
                    <div
                      key={byteIdx}
                      className={`p-2 rounded-lg border text-center font-mono-tabular transition-colors ${
                        inWindow
                          ? 'bg-emerald-500/18 border-emerald-400/55 text-emerald-200'
                          : 'bg-white/[0.02] border-white/10 text-slate-400'
                      }`}
                    >
                      <div className="text-[10px] opacity-75">B{byteIdx}</div>
                      <div className="text-sm font-bold mt-0.5">{byteHex}</div>
                      <div className="text-[10px] h-3.5 text-emerald-300">{roleTag}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </GlassCard>

          {/* Interactive Raw CAN Frame Tester */}
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Interactive Raw CAN Frame Tester</h3>
                  <p className="text-[11px] text-slate-400">
                    Test SocketCAN (`18FEF200#...`), space-separated hex, or ELM327 Mode 22 responses in real time
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-white/[0.05] border border-white/12 rounded-lg text-xs">
                {[
                  { id: 'DRAFT', label: 'Current Rule' },
                  { id: 'ALL_ACTIVE', label: 'All Active Org Rules' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setTestMode(m.id as 'DRAFT' | 'ALL_ACTIVE')}
                    className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                      testMode === m.id ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                className="font-mono-tabular text-xs flex-1"
                value={testFrameInput}
                onChange={(e) => setTestFrameInput(e.target.value)}
                placeholder="18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const sample = draft.sampleFrameHex.trim() || '18FEF200#4001FFFFFFFFFFFF';
                  setTestFrameInput(sample);
                }}
              >
                <span>Load Rule Sample</span>
              </Button>
              {canTest && (
                <Button
                  size="sm"
                  variant="emerald"
                  disabled={serverTestMutation.isPending || !testFrameInput.trim()}
                  onClick={() => serverTestMutation.mutate()}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Verify via Server</span>
                </Button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
              <span>Quick multi-frame batch:</span>
              <button
                type="button"
                className="font-mono-tabular text-emerald-300 hover:underline cursor-pointer"
                onClick={() => {
                  setTestMode('ALL_ACTIVE');
                  setTestFrameInput(
                    '18FEF200#4001FFFFFFFFFFFF | 18FEC100#80D02B02FFFFFFFF | 3B4#0000834800000000'
                  );
                }}
              >
                J1939 Fuel + Scania Odometer + Isuzu 0x3B4
              </button>
            </div>

            {/* Live Step-by-Step Decode Breakdown */}
            <div className="space-y-2">
              {livePreview.steps.length === 0 ? (
                <div className="p-3 rounded-lg bg-white/[0.03] border border-white/10 text-xs text-slate-400">
                  Enter a hex CAN frame above to inspect byte extraction, bitmasking, and J1939 translation.
                </div>
              ) : (
                livePreview.steps.map((step, idx) => {
                  const targetDef = J1939_TARGET_CATALOG[step.targetMetric];
                  return (
                    <div
                      key={`${step.ruleId}-${idx}`}
                      className={`p-3 rounded-xl border text-xs space-y-2 ${
                        step.status === 'DECODED'
                          ? 'bg-emerald-500/10 border-emerald-400/35'
                          : step.status === 'OUT_OF_RANGE'
                            ? 'bg-amber-500/10 border-amber-400/35'
                            : 'bg-white/[0.03] border-white/10'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {step.status === 'DECODED' && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          )}
                          <span className="font-semibold text-white truncate">{step.ruleName}</span>
                        </div>
                        <div className="font-mono-tabular font-bold text-sm text-emerald-300">
                          {step.roundedValue !== null ? `${step.roundedValue} ${step.unit}` : step.status}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono-tabular text-slate-300 pt-1.5 border-t border-white/10">
                        <div>
                          <div className="text-slate-400">Extracted Hex</div>
                          <div className="text-white">{step.extractedHex ?? '--'}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">Endian Int</div>
                          <div className="text-white">{step.rawUnsignedInt ?? '--'}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">Masked / Signed</div>
                          <div className="text-white">{step.signedInt ?? '--'}</div>
                        </div>
                        <div>
                          <div className="text-slate-400">J1939 Target</div>
                          <div className="text-sky-300">
                            PGN {step.j1939Pgn ?? targetDef.defaultPgn} · SPN {step.j1939Spn ?? targetDef.defaultSpn}
                          </div>
                        </div>
                      </div>

                      {step.reason && (
                        <div className="text-[11px] text-amber-300">{step.reason}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {serverTestResult && (
              <div className="p-3 rounded-xl bg-slate-950/80 border border-sky-400/30 text-xs space-y-1.5">
                <div className="font-semibold text-sky-300">Server Pipeline Normalized Output</div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular text-[11px] text-slate-200">
                  <div>
                    Fuel Burn:{' '}
                    <span className="text-white">
                      {String(serverTestResult.normalized.fuelRateLph ?? '--')} L/h
                    </span>
                  </div>
                  <div>
                    Fuel Level:{' '}
                    <span className="text-white">
                      {serverTestResult.normalized.fuelLevelPct !== null &&
                      serverTestResult.normalized.fuelLevelPct !== undefined
                        ? `${serverTestResult.normalized.fuelLevelPct}%`
                        : '--'}
                    </span>
                  </div>
                  <div>
                    Odometer:{' '}
                    <span className="text-white">
                      {serverTestResult.normalized.odometerKm !== null &&
                      serverTestResult.normalized.odometerKm !== undefined
                        ? `${Number(serverTestResult.normalized.odometerKm).toLocaleString()} km`
                        : '--'}
                    </span>
                  </div>
                  <div>
                    RPM / Speed:{' '}
                    <span className="text-white">
                      {String(serverTestResult.normalized.rpm ?? 0)} /{' '}
                      {String(serverTestResult.normalized.speedKmh ?? 0)} km/h
                    </span>
                  </div>
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {/* Import & Merge JSON/YAML Profile Modal */}
      <Modal
        open={importModalOpen}
        onOpenChange={setImportModalOpen}
        title="Import CAN PID Profile (JSON / YAML)"
        description="Preview incoming rules against your organization catalog. Duplicate protocol + CAN ID/PGN + metric mappings are automatically skipped."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <FieldLabel>Profile Source / Name</FieldLabel>
              <Input
                value={importSourceLabel}
                onChange={(e) => setImportSourceLabel(e.target.value)}
                placeholder="East African Truck Profile"
                className="h-9 text-xs"
              />
            </div>
            <div className="sm:col-span-3">
              <FieldLabel>Format</FieldLabel>
              <SelectInput
                value={importFormatHint}
                onChange={(e) => setImportFormatHint(e.target.value as 'auto' | 'json' | 'yaml')}
                className="h-9 text-xs"
              >
                <option value="auto">Auto-detect</option>
                <option value="yaml">YAML (.yaml)</option>
                <option value="json">JSON (.json)</option>
              </SelectInput>
            </div>
            <div className="sm:col-span-4 flex items-center justify-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.yaml,.yml"
                onChange={handleImportFileSelected}
                className="hidden"
              />
              <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                <Upload className="w-3.5 h-3.5" />
                <span>Upload File</span>
              </Button>
              {importRawText && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    navigator.clipboard?.writeText(importRawText).then(() => toast.success('Profile copied'));
                  }}
                >
                  <Copy className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <FieldLabel>Paste JSON or YAML CAN PID Profile</FieldLabel>
              <button
                type="button"
                className="text-[11px] font-mono-tabular text-emerald-300 hover:underline cursor-pointer"
                onClick={() => openImportWithPack(activePack)}
              >
                Load {activePack.truckFamily} YAML
              </button>
            </div>
            <textarea
              rows={7}
              value={importRawText}
              onChange={(e) => setImportRawText(e.target.value)}
              placeholder={'schemaVersion: "1.0"\nprofileName: "Scania Corridor Pack"\nrules:\n  - name: "Scania Fuel Rate"\n    protocolMode: J1939_PGN\n    matchIdentifier: "FEF2"\n    targetMetric: fuelRateLph\n    startByte: 0\n    byteLength: 2\n    endianness: LITTLE_ENDIAN\n    scale: 0.05'}
              className="w-full rounded-lg border border-white/15 bg-slate-950/75 px-3 py-2 text-xs font-mono-tabular text-slate-100 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
            />
          </div>

          {parsedImport && !parsedImport.ok && (
            <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200 space-y-1">
              <div className="font-semibold">Validation Errors ({parsedImport.errors.length})</div>
              {parsedImport.errors.slice(0, 5).map((errMsg, idx) => (
                <div key={idx} className="font-mono-tabular text-[11px]">
                  · {errMsg}
                </div>
              ))}
            </div>
          )}

          {importPreview && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-white">
                  Conflict &amp; Merge Preview{' '}
                  <span className="text-slate-400 font-normal">
                    ({parsedImport?.formatDetected.toUpperCase()} · {importPreview.items.length} rule
                    {importPreview.items.length === 1 ? '' : 's'})
                  </span>
                </div>
                <div className="font-mono-tabular text-[11px] flex items-center gap-3">
                  <span className="text-emerald-300">{selectedImportIndices.length} selected to merge</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-amber-300">{importPreview.duplicateCount} duplicates skipped</span>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-xl border border-white/12 divide-y divide-white/10 bg-slate-950/60">
                {importPreview.items.map((item) => {
                  const isNew = item.status === 'NEW';
                  const checked = selectedImportIndices.includes(item.index);
                  const targetDef = J1939_TARGET_CATALOG[item.rule.targetMetric];
                  return (
                    <label
                      key={`${item.index}-${item.conflictKey}`}
                      className={`flex items-start gap-3 p-2.5 text-xs ${
                        isNew ? 'cursor-pointer hover:bg-white/[0.04]' : 'opacity-65 bg-white/[0.01]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!isNew}
                        checked={isNew && checked}
                        onChange={(e) => {
                          if (!isNew) return;
                          setSelectedImportIndices((prev) =>
                            e.target.checked
                              ? [...prev, item.index]
                              : prev.filter((idx) => idx !== item.index)
                          );
                        }}
                        className="mt-0.5 rounded border-white/25 bg-slate-900 text-emerald-500"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-white truncate">{item.rule.name}</span>
                          {isNew ? (
                            <span className="text-[11px] font-semibold text-emerald-300 shrink-0">
                              NEW · WILL MERGE
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-amber-300 shrink-0">
                              DUPLICATE · SKIPPED
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono-tabular text-slate-400">
                          {item.rule.manufacturer} · {item.rule.protocolMode} {item.rule.matchIdentifier} →{' '}
                          {targetDef.label.replace('J1939 ', '')} (×{item.rule.scale} {targetDef.unit})
                        </div>
                        {item.matchedExistingRuleName && (
                          <div className="text-[11px] text-amber-200/80">
                            Matches existing rule: &ldquo;{item.matchedExistingRuleName}&rdquo;
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/10">
            <Button size="sm" variant="outline" onClick={() => setImportModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="emerald"
              disabled={
                !importPreview ||
                selectedImportIndices.length === 0 ||
                importProfileMutation.isPending
              }
              onClick={() => importProfileMutation.mutate()}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {importProfileMutation.isPending
                  ? 'Merging...'
                  : `Merge ${selectedImportIndices.length} New Rule${selectedImportIndices.length === 1 ? '' : 's'}`}
              </span>
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
