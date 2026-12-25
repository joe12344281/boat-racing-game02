import {
  Difficulty,
  DifficultyRecord,
  GhostRecording,
  GhostSampleTuple,
  MedalTargets,
  MedalTier,
} from './types';

export const RECORDS_STORAGE_KEY = 'hydroveloce.records.v1';
export const RECORDS_SCHEMA_VERSION = 1;

export const GHOST_SAMPLE_HZ = 12;
export const GHOST_SAMPLE_INTERVAL = 1 / GHOST_SAMPLE_HZ;
export const GHOST_MAX_LAP_DURATION = 120; // seconds
export const GHOST_MAX_SAMPLES = Math.ceil(GHOST_MAX_LAP_DURATION * GHOST_SAMPLE_HZ) + 1;

/**
 * 3-lap completion target times (seconds), calibrated to the ~1,318m circuit
 * (3,955m total) and rival pace per difficulty.
 */
export const MEDAL_TARGETS: Record<Difficulty, MedalTargets> = {
  normal: {
    gold: 75,
    silver: 85,
    bronze: 100,
  },
  hard: {
    gold: 68,
    silver: 78,
    bronze: 92,
  },
};

const VALID_MEDALS: ReadonlySet<MedalTier> = new Set(['none', 'bronze', 'silver', 'gold']);

export function medalRank(tier: MedalTier): number {
  switch (tier) {
    case 'gold':
      return 3;
    case 'silver':
      return 2;
    case 'bronze':
      return 1;
    default:
      return 0;
  }
}

export function higherMedal(a: MedalTier, b: MedalTier): MedalTier {
  return medalRank(a) >= medalRank(b) ? a : b;
}

export function evaluateMedal(raceTime: number, difficulty: Difficulty): MedalTier {
  if (!Number.isFinite(raceTime) || raceTime <= 0) return 'none';
  const targets = MEDAL_TARGETS[difficulty];
  if (raceTime <= targets.gold) return 'gold';
  if (raceTime <= targets.silver) return 'silver';
  if (raceTime <= targets.bronze) return 'bronze';
  return 'none';
}

interface StoredRecordsPayload {
  version: typeof RECORDS_SCHEMA_VERSION;
  ghostEnabled: boolean;
  records: Record<Difficulty, DifficultyRecord>;
}

function createEmptyDifficultyRecord(): DifficultyRecord {
  return {
    bestLapTime: null,
    bestRaceTime: null,
    bestLapSplits: null,
    bestMedal: 'none',
    ghost: null,
  };
}

function createDefaultPayload(): StoredRecordsPayload {
  return {
    version: RECORDS_SCHEMA_VERSION,
    ghostEnabled: true,
    records: {
      normal: createEmptyDifficultyRecord(),
      hard: createEmptyDifficultyRecord(),
    },
  };
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function validateSplits(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 24) return null;
  const result: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (!isPositiveFinite(v)) return null;
    result.push(Math.round(v * 1000) / 1000);
  }
  return result;
}

function validateGhost(raw: unknown): GhostRecording | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!isPositiveFinite(obj.lapTime) || obj.lapTime > GHOST_MAX_LAP_DURATION * 2) return null;
  if (!isPositiveFinite(obj.sampleHz) || obj.sampleHz < 1 || obj.sampleHz > 60) return null;
  if (!Array.isArray(obj.samples) || obj.samples.length < 2 || obj.samples.length > GHOST_MAX_SAMPLES) {
    return null;
  }

  const samples: GhostSampleTuple[] = [];
  let prevT = -1;
  for (let i = 0; i < obj.samples.length; i++) {
    const entry = obj.samples[i];
    if (!Array.isArray(entry) || entry.length !== 7) return null;
    for (let j = 0; j < 7; j++) {
      if (typeof entry[j] !== 'number' || !Number.isFinite(entry[j])) return null;
    }
    const t = entry[0] as number;
    if (t < 0 || t < prevT || t > GHOST_MAX_LAP_DURATION + 1) return null;
    prevT = t;
    samples.push([
      entry[0] as number,
      entry[1] as number,
      entry[2] as number,
      entry[3] as number,
      entry[4] as number,
      entry[5] as number,
      entry[6] as number,
    ]);
  }

  return {
    lapTime: Math.round(obj.lapTime * 1000) / 1000,
    sampleHz: obj.sampleHz,
    samples,
  };
}

function validateDifficultyRecord(raw: unknown): DifficultyRecord {
  if (!raw || typeof raw !== 'object') return createEmptyDifficultyRecord();
  const obj = raw as Record<string, unknown>;

  const bestLapTime = isPositiveFinite(obj.bestLapTime)
    ? Math.round(obj.bestLapTime * 1000) / 1000
    : null;
  const bestRaceTime = isPositiveFinite(obj.bestRaceTime)
    ? Math.round(obj.bestRaceTime * 1000) / 1000
    : null;
  const bestLapSplits = validateSplits(obj.bestLapSplits);
  const bestMedal: MedalTier =
    typeof obj.bestMedal === 'string' && VALID_MEDALS.has(obj.bestMedal as MedalTier)
      ? (obj.bestMedal as MedalTier)
      : 'none';
  const ghost = validateGhost(obj.ghost);

  return {
    bestLapTime,
    bestRaceTime,
    bestLapSplits,
    bestMedal,
    ghost,
  };
}

function parseStoredPayload(rawJson: string): StoredRecordsPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== RECORDS_SCHEMA_VERSION) return null;

  const ghostEnabled = typeof obj.ghostEnabled === 'boolean' ? obj.ghostEnabled : true;
  const rawRecords = obj.records;
  if (!rawRecords || typeof rawRecords !== 'object') return null;
  const recMap = rawRecords as Record<string, unknown>;

  return {
    version: RECORDS_SCHEMA_VERSION,
    ghostEnabled,
    records: {
      normal: validateDifficultyRecord(recMap.normal),
      hard: validateDifficultyRecord(recMap.hard),
    },
  };
}

export interface LapRecordResult {
  isNewBestLap: boolean;
  previousBestLap: number | null;
  delta: number | null;
}

export interface RaceFinishRecordResult {
  earnedMedal: MedalTier;
  isNewBestRace: boolean;
  previousBestRace: number | null;
  raceDelta: number | null;
  isNewBestMedal: boolean;
}

export class RecordsStore {
  private payload: StoredRecordsPayload;
  private readonly storageKey: string;

  constructor(storageKey = RECORDS_STORAGE_KEY) {
    this.storageKey = storageKey;
    this.payload = this.load();
  }

  private load(): StoredRecordsPayload {
    try {
      const raw = window.localStorage.getItem(this.storageKey);
      if (!raw) return createDefaultPayload();
      const validated = parseStoredPayload(raw);
      if (!validated) {
        this.safeRemove();
        return createDefaultPayload();
      }
      return validated;
    } catch {
      return createDefaultPayload();
    }
  }

  private save(): void {
    try {
      window.localStorage.setItem(this.storageKey, JSON.stringify(this.payload));
    } catch {
      // Gracefully fall back to in-memory persistence if storage is blocked or full
    }
  }

  private safeRemove(): void {
    try {
      window.localStorage.removeItem(this.storageKey);
    } catch {
      // Ignore storage errors in restricted environments
    }
  }

  public getRecord(difficulty: Difficulty): Readonly<DifficultyRecord> {
    return this.payload.records[difficulty];
  }

  public hasAnyRecords(): boolean {
    const check = (r: DifficultyRecord) =>
      r.bestLapTime !== null ||
      r.bestRaceTime !== null ||
      r.bestMedal !== 'none' ||
      r.ghost !== null;
    return check(this.payload.records.normal) || check(this.payload.records.hard);
  }

  public isGhostEnabled(): boolean {
    return this.payload.ghostEnabled;
  }

  public setGhostEnabled(enabled: boolean): void {
    this.payload.ghostEnabled = enabled;
    this.save();
  }

  public recordLap(
    difficulty: Difficulty,
    lapTime: number,
    splits: number[],
    ghostSamples: GhostSampleTuple[]
  ): LapRecordResult {
    const rec = this.payload.records[difficulty];
    const previousBestLap = rec.bestLapTime;
    const roundedLap = Math.round(lapTime * 1000) / 1000;
    const delta = previousBestLap !== null ? roundedLap - previousBestLap : null;
    const isNewBestLap = previousBestLap === null || roundedLap < previousBestLap;

    if (isNewBestLap) {
      rec.bestLapTime = roundedLap;
      rec.bestLapSplits = splits.map((s) => Math.round(s * 1000) / 1000);
      if (ghostSamples.length >= 2) {
        rec.ghost = {
          lapTime: roundedLap,
          sampleHz: GHOST_SAMPLE_HZ,
          samples: ghostSamples.slice(0, GHOST_MAX_SAMPLES),
        };
      }
      this.save();
    }

    return {
      isNewBestLap,
      previousBestLap,
      delta,
    };
  }

  public recordRaceFinish(difficulty: Difficulty, raceTime: number): RaceFinishRecordResult {
    const rec = this.payload.records[difficulty];
    const previousBestRace = rec.bestRaceTime;
    const roundedRace = Math.round(raceTime * 1000) / 1000;
    const raceDelta = previousBestRace !== null ? roundedRace - previousBestRace : null;
    const isNewBestRace = previousBestRace === null || roundedRace < previousBestRace;

    const earnedMedal = evaluateMedal(roundedRace, difficulty);
    const prevMedal = rec.bestMedal;
    const isNewBestMedal = medalRank(earnedMedal) > medalRank(prevMedal);

    let changed = false;
    if (isNewBestRace) {
      rec.bestRaceTime = roundedRace;
      changed = true;
    }
    if (isNewBestMedal) {
      rec.bestMedal = higherMedal(prevMedal, earnedMedal);
      changed = true;
    }
    if (changed) {
      this.save();
    }

    return {
      earnedMedal,
      isNewBestRace,
      previousBestRace,
      raceDelta,
      isNewBestMedal,
    };
  }

  public clearAll(): void {
    const keepGhostPref = this.payload.ghostEnabled;
    this.payload = createDefaultPayload();
    this.payload.ghostEnabled = keepGhostPref;
    this.save();
  }
}
