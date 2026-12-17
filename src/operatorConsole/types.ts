import type { SearchPublishDiagnosticsSummary } from "../diagnostics/rustMuleSurfaceSummaries.js";
import type { ManagedInstanceSurfaceDiagnosticsSnapshot } from "../instances/managedInstanceSurfaceDiagnostics.js";
import type { OperatorSearchDispatchResult } from "./operatorSearchService.js";
import type { LlmInvocationAuditSink } from "../llm/invocationAuditLog.js";
import type { LlmInvocationGate } from "../llm/invocationGate.js";
import type { DiagnosticTargetRef, ManagedInstanceAnalysisResult, ManagedInstanceDiagnosticSnapshot, ManagedInstancePresetActionResult, ManagedInstancePresetDefinition, ManagedInstanceRecord, ObserverCycleOutcome, OperatorEventEntry, RuntimeState, AppliedManagedInstancePreset, ApplyManagedInstancePresetInput, ManagedInstanceSharedOverview, ManagedSharedFixture, ManagedDiscoverabilityCheckResult, ManagedDiscoverabilityRecord, ManagedDiscoverabilitySummary, SearchHealthRecord, SearchHealthRecordFilters, SearchHealthSummary, LlmInvocationRecord, LlmInvocationSummary } from "../types/contracts.js";

export interface ListedFile {
  name: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface AuthState {
  ok: boolean;
}

export interface StreamChunk {
  nextOffset: number;
  lines: string[];
  partial: string;
}

export interface ManagedInstanceControl {
  listInstances(): Promise<ManagedInstanceRecord[]>;
  createPlannedInstance(input: { id: string; apiPort?: number }): Promise<ManagedInstanceRecord>;
  startInstance(id: string): Promise<ManagedInstanceRecord>;
  stopInstance(id: string, reason?: string): Promise<ManagedInstanceRecord>;
  restartInstance(id: string): Promise<ManagedInstanceRecord>;
}

export interface ManagedInstanceDiagnostics {
  getSnapshot(id: string): Promise<ManagedInstanceDiagnosticSnapshot>;
}

export interface ManagedInstanceSurfaceDiagnostics {
  getSummary(id: string): Promise<{
    instanceId: string;
    observedAt: string;
    summary: SearchPublishDiagnosticsSummary;
    highlights: {
      searches: string[];
      sharedActions: string[];
      downloads: string[];
    };
  }>;
  getSnapshot(id: string): Promise<ManagedInstanceSurfaceDiagnosticsSnapshot>;
}

export interface ManagedInstancePresets {
  listPresets(): ManagedInstancePresetDefinition[];
  applyPreset(input: ApplyManagedInstancePresetInput): Promise<AppliedManagedInstancePreset>;
  startPreset(prefix: string): Promise<ManagedInstancePresetActionResult>;
  stopPreset(prefix: string): Promise<ManagedInstancePresetActionResult>;
  restartPreset(prefix: string): Promise<ManagedInstancePresetActionResult>;
}

export type ConsoleManagedInstanceRecord = Omit<ManagedInstanceRecord, "runtime"> & {
  runtime: Omit<ManagedInstanceRecord["runtime"], "logPath">;
};

export interface ManagedInstanceComparisonResponse {
  left: {
    instance: ConsoleManagedInstanceRecord;
    snapshot: ManagedInstanceDiagnosticSnapshot;
  };
  right: {
    instance: ConsoleManagedInstanceRecord;
    snapshot: ManagedInstanceDiagnosticSnapshot;
  };
}

export interface ManagedInstanceAnalysis {
  analyze(id: string): Promise<ManagedInstanceAnalysisResult>;
}

export interface ManagedInstanceSharing {
  getOverview(id: string): Promise<ManagedInstanceSharedOverview>;
  ensureFixture(
    id: string,
    input?: { fixtureId?: string },
  ): Promise<ManagedSharedFixture>;
  reindex(id: string): Promise<ManagedInstanceSharedOverview>;
  republishSources(id: string): Promise<ManagedInstanceSharedOverview>;
  republishKeywords(id: string): Promise<ManagedInstanceSharedOverview>;
}

export interface ManagedInstanceDiscoverability {
  runControlledCheck(input: {
    publisherInstanceId: string;
    searcherInstanceId: string;
    fixtureId?: string;
    timeoutMs?: number;
    pollIntervalMs?: number;
  }): Promise<ManagedDiscoverabilityCheckResult>;
}

export interface OperatorSearches {
  startSearch(input: {
    mode: "managed_instance" | "active_target";
    instanceId?: string;
    query?: string;
    keywordIdHex?: string;
  }): Promise<OperatorSearchDispatchResult>;
}

export interface DiscoverabilityResultsStore {
  listRecent(limit?: number): Promise<ManagedDiscoverabilityRecord[]>;
  summarizeRecent(limit?: number): Promise<ManagedDiscoverabilitySummary>;
  append(result: ManagedDiscoverabilityCheckResult): Promise<void>;
}

export interface SearchHealthResultsStore {
  listRecent(limit?: number, filters?: SearchHealthRecordFilters): Promise<SearchHealthRecord[]>;
  summarizeRecent(limit?: number, filters?: SearchHealthRecordFilters): Promise<SearchHealthSummary>;
  appendControlledDiscoverability(result: ManagedDiscoverabilityCheckResult): Promise<void>;
}

export interface LlmInvocationResultsStore {
  listRecent(limit?: number): Promise<LlmInvocationRecord[]>;
  summarizeRecent(limit?: number): Promise<LlmInvocationSummary>;
}

export interface DiagnosticTargetControl {
  getActiveTarget(): Promise<DiagnosticTargetRef>;
  setActiveTarget(target: DiagnosticTargetRef): Promise<DiagnosticTargetRef>;
}

export interface ObserverControl {
  getStatus(): {
    started: boolean;
    cycleInFlight: boolean;
    intervalMs: number;
    currentCycleStartedAt?: string;
    currentCycleTarget?: DiagnosticTargetRef;
  };
  triggerRunNow(): { accepted: boolean; reason?: string };
}

export interface OperatorEventsStore {
  listRecent(limit?: number): Promise<OperatorEventEntry[]>;
  append(input: {
    type: OperatorEventEntry["type"];
    message: string;
    target?: DiagnosticTargetRef;
    outcome?: ObserverCycleOutcome;
    actor?: string;
  }): Promise<void>;
  appendMany?(inputs: {
    type: OperatorEventEntry["type"];
    message: string;
    target?: DiagnosticTargetRef;
    outcome?: ObserverCycleOutcome;
    actor?: string;
  }[]): Promise<void>;
}

export interface OperatorConsoleConfig {
  dashboard?: import("../investigations/service.js").Investigations;
  dashboardOnly?: boolean;
  authToken?: string;
  host?: string;
  port?: number;
  rustMuleLogPath: string;
  llmLogDir: string;
  proposalDir: string;
  getAppLogs: (n?: number) => string[];
  getRuntimeState?: () => Promise<RuntimeState>;
  subscribeToAppLogs?: (listener: (line: string) => void) => () => void;
  rustMuleStreamPollMs?: number;
  managedInstances?: ManagedInstanceControl;
  managedInstanceDiagnostics?: ManagedInstanceDiagnostics;
  managedInstanceSurfaceDiagnostics?: ManagedInstanceSurfaceDiagnostics;
  managedInstanceAnalysis?: ManagedInstanceAnalysis;
  managedInstanceSharing?: ManagedInstanceSharing;
  managedInstanceDiscoverability?: ManagedInstanceDiscoverability;
  operatorSearches?: OperatorSearches;
  managedInstancePresets?: ManagedInstancePresets;
  diagnosticTarget?: DiagnosticTargetControl;
  observerControl?: ObserverControl;
  operatorEvents?: OperatorEventsStore;
  discoverabilityResults?: DiscoverabilityResultsStore;
  searchHealthResults?: SearchHealthResultsStore;
  llmInvocationResults?: LlmInvocationResultsStore;
  humanInvocationGate?: LlmInvocationGate;
  invocationAudit?: LlmInvocationAuditSink;
}

export interface SafeReadResult {
  name: string;
  sizeBytes: number;
  truncated: boolean;
  content: string;
}
