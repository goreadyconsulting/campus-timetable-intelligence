"use client";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { initialData } from "@/data/mock";
import type {
  AppData,
  Session,
  Lecturer,
  Room,
  Student,
  Programme,
  Module,
} from "@/types";
import type { EntityName, Mutation } from "@/types/scheduling";
import {
  getRuntimeConfig,
  loadRemoteData,
  requestBackend,
  readBackend,
  confirmedCacheKey,
  type RuntimeConfig,
} from "@/lib/backend";
import { migrateData } from "@/lib/recurrence";
import { resolveDisplayOccurrences, displayConflicts } from "@/lib/demo-replica";

import { campusToday, datePlus, monday } from "@/lib/academic";
import { applyRemotePatch } from "@/lib/supabase-service";

export type BackendStatus =
  | "Local"
  | "Connecting"
  | "Connected"
  | "Syncing"
  | "Unavailable";
const SCOPE = "cti-timetable-scope";
function useDataValue() {
  const [sharedData, setData] = useState<AppData>(() =>
    migrateData(structuredClone(initialData)),
  );
  const [replica, setReplica] = useState<AppData | null>(null);
  const rawData = replica || sharedData;
  const [backendConfig, setConfig] = useState<RuntimeConfig>({
    backendEnabled: false,
    appsScriptUrl: "",
    geminiEnabled: false,
    dataMode: "shared",
  });
  const [backendStatus, setStatus] = useState<BackendStatus>("Connecting");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const confirmed = useRef<AppData | null>(null);
  function acceptData(next: AppData, config = backendConfig) {
    confirmed.current = next;
    setData(next);
    try {
      localStorage.setItem(confirmedCacheKey(config), JSON.stringify(next));
    } catch {}
  }
  const [campus, setCampus] = useState("All campuses"),
    [academicYearId, setAcademicYearId] = useState("AY-2026"),
    [weekStart, setWeekStart] = useState(monday(campusToday()));
  const [notice, setNotice] = useState("");
  const [scopeReady, setScopeReady] = useState(false);
  async function refresh(config = backendConfig) {
    setStatus("Connecting");
    try {
      const next = await loadRemoteData(config, confirmed.current);
      acceptData(next, config);
      setStatus("Connected");
      setError("");
      return next;
    } catch (e) {
      setStatus("Unavailable");
      setError((e as Error).message);
      throw e;
    }
  }
  useEffect(() => {
    let active = true;
    void getRuntimeConfig().then(async (config) => {
      if (!active) return;
      setConfig(config);
      try {
        const value = JSON.parse(
          localStorage.getItem(confirmedCacheKey(config)) || "null",
        );
        if (
          value?.schemaVersion === "5.0.0" &&
          Array.isArray(value.series) &&
          Number.isInteger(value.dataRevision)
        )
          acceptData(value, config);
      } catch {}
      try {
        await refresh(config);
      } catch {}
    });
    const params = new URLSearchParams(location.search);
    let saved: { campus?: string; year?: string } = {};
    try {
      saved = JSON.parse(localStorage.getItem(SCOPE) || "{}") || {};
    } catch {}
    const selectedCampus = params.get("campus") || saved.campus;
    const selectedYear = params.get("year") || saved.year;
    if (typeof selectedCampus === "string" && selectedCampus)
      setCampus(selectedCampus);
    if (typeof selectedYear === "string" && selectedYear)
      setAcademicYearId(selectedYear);
    if (/^\d{4}-\d{2}-\d{2}$/.test(params.get("week") || ""))
      setWeekStart(monday(params.get("week")!));
    setScopeReady(true);
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!scopeReady || replica) return;
    const url = new URL(location.href);
    url.searchParams.set("campus", campus);
    url.searchParams.set("year", academicYearId);
    url.searchParams.set("week", weekStart);
    history.replaceState(null, "", url);
    try {
      localStorage.setItem(
        SCOPE,
        JSON.stringify({ campus, year: academicYearId }),
      );
    } catch {}
  }, [campus, academicYearId, weekStart, scopeReady, replica]);
  const derived = useMemo(() => {
    try {
      const all = resolveDisplayOccurrences(
        rawData,
        datePlus(weekStart, -1),
        datePlus(weekStart, 7),
      );
      const sessions = all.filter(
        (s) =>
          s.date! >= weekStart &&
          s.date! <= datePlus(weekStart, 6) &&
          s.academicYearId === academicYearId &&
          (campus === "All campuses" || s.campus === campus),
      );
      const ids = new Set(sessions.map((s) => s.id));
      return {
        data: {
          ...rawData,
          sessions,
          conflicts: displayConflicts(rawData, all).filter((c) =>
            c.occurrenceIds?.some((id) => ids.has(id)),
          ),
        },
        resolutionError: "",
      };
    } catch (e) {
      return {
        data: { ...rawData, sessions: [], conflicts: [] },
        resolutionError: (e as Error).message,
      };
    }
  }, [rawData, weekStart, campus, academicYearId]);
  async function run(body: Record<string, unknown>) {
    if (replica) throw new Error("The source replica is read-only and isolated from shared data.");
    if (busy.current) throw new Error("A save is already in progress.");
    if (backendStatus !== "Connected")
      throw new Error("Reconnect to shared data before saving.");
    busy.current = true;
    setStatus("Syncing");
    try {
      const result = await requestBackend(backendConfig, body);
      try {
        const next =
          confirmed.current &&
          applyRemotePatch(confirmed.current, result.patch);
        if (next) {
          acceptData(next);
          setStatus("Connected");
          setError("");
        } else await refresh();
        setNotice("Saved to shared data.");
      } catch {
        setNotice(
          "Your change was saved. Reconnect to display the latest data.",
        );
      }
      return result;
    } catch (e) {
      setError((e as Error).message);
      setStatus("Unavailable");
      throw e;
    } finally {
      busy.current = false;
    }
  }
  const mutate = (mutations: Mutation[]) =>
    run({
      action: "mutate",
      expectedDataRevision: rawData.dataRevision,
      mutations,
    });
  const save = (entity: EntityName, record: any, reason = "") => {
    const existing = ((rawData[entity] || []) as any[]).find(
      (r) => r.id === record.id,
    );
    return mutate([
      {
        entity,
        operation: existing ? "update" : "create",
        id: existing?.id,
        expectedRevision: record.revision ?? existing?.revision,
        record,
        reason,
      },
    ]);
  };
  const archive = (entity: EntityName, id: string) => {
    const r = ((rawData[entity] || []) as any[]).find((r) => r.id === id);
    return mutate([
      {
        entity,
        id,
        operation:
          entity === "variants" || entity === "exceptions"
            ? "delete"
            : "archive",
        expectedRevision: r?.revision,
        reason: "Archived from application",
      },
    ]);
  };
  function activateReplica(data:AppData){
    if(!data.demoReplica)throw new Error("Replica metadata is required.");
    setReplica(data);setCampus("All campuses");
    setAcademicYearId(data.academicYears![0].id);
    setWeekStart(monday(data.demoReplica.start));
    setNotice("Local replica active. No data has been uploaded.");
  }
  function exitReplica(){
    setReplica(null);setCampus("All campuses");
    setAcademicYearId(sharedData.academicYears?.[0]?.id||"AY-2026");
    setWeekStart(monday(campusToday()));setNotice("");
  }
  return {
    replicaActive:Boolean(replica), activateReplica, exitReplica,
    rawData,
    data: derived.data,
    resolutionError: derived.resolutionError,
    backendConfig,
    backendStatus: replica ? "Local" as BackendStatus : backendStatus,
    error: replica ? "" : error,
    notice,
    setNotice,
    canWrite: !replica && backendStatus === "Connected",
    scopeReady,
    campus,
    setCampus,
    academicYearId,
    setAcademicYearId,
    weekStart,
    setWeekStart,
    refresh: () => replica ? Promise.resolve(replica) : refresh(),
    syncNow: () => replica ? Promise.resolve(replica) : refresh(),
    mutate,
    save,
    archive,
    run,
    read: (action: string, p: Record<string, string> = {}) =>
      replica ? Promise.reject(new Error("Shared actions are unavailable in the local replica.")) : readBackend(backendConfig, action, p),
  };
}
const Context = createContext<ReturnType<typeof useDataValue> | null>(null);
export function DataProvider({ children }: { children: React.ReactNode }) {
  return <Context.Provider value={useDataValue()}>{children}</Context.Provider>;
}
export function useCampusData() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing DataProvider");
  return value;
}
