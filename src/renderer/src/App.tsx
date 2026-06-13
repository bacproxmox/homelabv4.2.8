import {
  Activity,
  BadgeCheck,
  Box,
  Brain,
  Cable,
  CheckCircle2,
  ClipboardList,
  Cloud,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FolderOpen,
  Github,
  HardDrive,
  HeartPulse,
  KeyRound,
  LifeBuoy,
  ListChecks,
  MonitorCog,
  Package,
  Paintbrush,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Upload,
  Wrench
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import bundledOllamaCatalog from '../../../agent/manifests/ollama-model-catalog.json';
import bundledScriptCatalog from '../../../agent/manifests/script-catalog.json';
import type {
  AgentRequestOptions,
  AgentHealth,
  AgentPayloadMetadata,
  AiOllamaStatus,
  BootstrapPayloadSource,
  BrandingPack,
  ChiaWindowsGuiSetupResult,
  ConnectionProfile,
  ConnectionSecret,
  BootstrapProgressEvent,
  GithubPackageSelection,
  GithubRepoPublishResult,
  GithubRepoVersion,
  GuidedStep,
  HardwareInventory,
  HomelabSecretsProfile,
  HomelabSecretsUploadResult,
  OllamaCatalog,
  RunInfo,
  ScriptCatalog,
  ScriptCatalogGroup,
  ScriptCatalogItem,
  ScriptCategory,
  ScriptState,
  StabilityGateStatus,
  StepState,
  SupportBundle,
  SupportBundleDownloadResult,
  TrueNasIsoSelection,
  TrueNasIsoUploadProgressEvent
} from '../../shared/types';

const bundledAiCatalog = bundledOllamaCatalog as OllamaCatalog;

type TabKey = 'connection' | 'install' | 'vms' | 'ai' | 'scripts' | 'hardware' | 'secrets' | 'health' | 'repair' | 'branding' | 'packages' | 'support';
type ScriptCategoryFilter = ScriptCategory | 'all';

type RemotePayloadStatus = AgentPayloadMetadata & {
  manifest?: AgentPayloadMetadata;
};

const tabs: Array<{ key: TabKey; label: string; icon: typeof Cable }> = [
  { key: 'connection', label: 'Connection', icon: Cable },
  { key: 'install', label: 'Install', icon: ClipboardList },
  { key: 'vms', label: "VM's", icon: MonitorCog },
  { key: 'ai', label: 'AI', icon: Brain },
  { key: 'scripts', label: 'Scripts', icon: ListChecks },
  { key: 'hardware', label: 'Hardware', icon: Cpu },
  { key: 'secrets', label: 'Secrets', icon: KeyRound },
  { key: 'health', label: 'Health', icon: HeartPulse },
  { key: 'repair', label: 'Repair', icon: Wrench },
  { key: 'branding', label: 'Branding', icon: Paintbrush },
  { key: 'packages', label: 'Packages', icon: Package },
  { key: 'support', label: 'Support', icon: LifeBuoy }
];

const runTerminalStatuses = new Set<RunInfo['status']>(['done', 'failed', 'cancelled']);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

const fallbackProfile: ConnectionProfile = {
  id: 'default-proxmox',
  name: 'Bacmaster Proxmox',
  host: '192.168.50.100',
  port: 22,
  username: 'root',
  agentPort: 48114,
  repoUrl: 'https://github.com/bacproxmox/homelabv4.git',
  repoRef: 'main',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
};

function formatBootstrapPayloadSource(source: BootstrapPayloadSource): string {
  if (source.kind === 'packaged') {
    return 'Packaged payload';
  }
  if (source.kind === 'local-folder') {
    const fileName = source.localPath.split(/[\\/]/).filter(Boolean).at(-1);
    return `Local folder: ${fileName ?? source.localPath}`;
  }
  const fileName = source.localPath.split(/[\\/]/).filter(Boolean).at(-1);
  return `Local archive: ${fileName ?? source.localPath}`;
}

function assetPath(path: string | undefined, fallback = './branding/source/bacmaster-logo.png'): string {
  if (!path) return fallback;
  return path.startsWith('/') ? `.${path}` : path;
}

function homelabSecretsReady(secrets: HomelabSecretsProfile | null): boolean {
  if (!secrets) return false;
  const required = [
    secrets.users.bacmasterPass,
    secrets.users.tulumbaPass,
    secrets.users.mediaPass,
    secrets.users.backupPass,
    secrets.users.atlonPass,
    secrets.users.elifezelPass,
    secrets.truenas.adminPassword
  ];
  return required.every((value) => value.trim()) && chiaMnemonicWordCount(secrets.chia.mnemonic) === 24;
}

function supportBundleFromRunLog(log: string): SupportBundle | null {
  const match = /Support bundle:\s*(\/root\/(?:homelabv4-support|homelab-support)-[^\s]+?\.tar\.gz)/i.exec(log);
  if (!match) return null;
  const path = match[1];
  return {
    path,
    fileName: path.split('/').pop() ?? 'homelabv4-support.tar.gz',
    sizeBytes: 0,
    modifiedAt: new Date().toISOString()
  };
}

function isReconnectableAgentError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Agent tunnel is not open|Reopen Tunnel|connection.*closed|Connection refused|fetch failed|aborted/i.test(message);
}

type VmDefinition = {
  id: number;
  title: string;
  ip: string;
  role: string;
};

const vmDefinitions: VmDefinition[] = [
  { id: 101, title: 'VM101 TrueNAS', ip: '192.168.50.101', role: "Bacmaster's NAS, tank/private datasets, NFS/SMB" },
  { id: 102, title: 'VM102 Docker ARR', ip: '192.168.50.102', role: 'Sonarr, Radarr, Prowlarr, qBittorrent, Bazarr, Seerr' },
  { id: 103, title: 'VM103 Network', ip: '192.168.50.103', role: 'Cloudflared, Uptime Kuma, monitoring' },
  { id: 104, title: 'VM104 Nextcloud', ip: '192.168.50.104', role: 'BacsCloud and Nextcloud config' },
  { id: 105, title: 'VM105 Home Assistant', ip: '192.168.50.105', role: 'BacHome automation' },
  { id: 106, title: 'VM106 Docker Media', ip: '192.168.50.106', role: 'Jellyfin, Immich, Ollama/OpenWebUI, Lidarr' },
  { id: 107, title: 'VM107 Chia Farmer', ip: '192.168.50.107', role: 'Chia farmer, GPU, plot disks, Windows GUI remote' },
  { id: 110, title: 'VM110 PBS Backup', ip: '192.168.50.110', role: 'Proxmox Backup Server and backup automation' }
];

function inferVmId(item: ScriptCatalogItem): number | undefined {
  if (item.vmId) return item.vmId;
  const haystack = [item.id, item.title, item.target, ...(item.tags ?? [])].join(' ');
  const match = /\bvm?(\d{3})\b/i.exec(haystack);
  return match ? Number(match[1]) : undefined;
}

function resolveScriptDependencyChain(itemIds: string[], catalog: ScriptCatalog): string[] {
  const byId = new Map(catalog.items.map((item) => [item.id, item]));
  const seen = new Set<string>();

  function visit(itemId: string): void {
    if (seen.has(itemId)) return;
    const item = byId.get(itemId);
    if (!item) return;
    for (const dependencyId of item.dependsOn ?? []) {
      visit(dependencyId);
    }
    seen.add(itemId);
  }

  for (const itemId of itemIds) {
    visit(itemId);
  }

  return Array.from(seen).sort((leftId, rightId) => {
    const left = byId.get(leftId);
    const right = byId.get(rightId);
    return (left?.defaultOrder ?? 9999) - (right?.defaultOrder ?? 9999) || (left?.title ?? leftId).localeCompare(right?.title ?? rightId);
  });
}

function chainRequiresTrueNasIso(itemIds: string[], catalog: ScriptCatalog): boolean {
  const byId = new Map(catalog.items.map((item) => [item.id, item]));
  return itemIds.some((itemId) => byId.get(itemId)?.requires?.includes('truenas-auto-iso') || itemId === 'vm.vm101_truenas');
}

function App(): JSX.Element {
  const [activeTab, setActiveTab] = useState<TabKey>('connection');
  const [profile, setProfile] = useState<ConnectionProfile>(fallbackProfile);
  const [secret, setSecret] = useState<ConnectionSecret>({});
  const [secretsProfile, setSecretsProfile] = useState<HomelabSecretsProfile | null>(null);
  const [secretsUpload, setSecretsUpload] = useState<HomelabSecretsUploadResult | null>(null);
  const [bootstrapPayloadSource, setBootstrapPayloadSource] = useState<BootstrapPayloadSource>({ kind: 'packaged' });
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null);
  const [statusLine, setStatusLine] = useState('Agent tunnel is not open.');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<GuidedStep[]>([]);
  const [stepState, setStepState] = useState<StepState[]>([]);
  const [scriptState, setScriptState] = useState<ScriptState[]>([]);
  const [scriptCatalog, setScriptCatalog] = useState<ScriptCatalog>(bundledScriptCatalog as ScriptCatalog);
  const [scriptCategory, setScriptCategory] = useState<ScriptCategoryFilter>('all');
  const [scriptSearch, setScriptSearch] = useState('');
  const [runs, setRuns] = useState<RunInfo[]>([]);
  const [hardware, setHardware] = useState<HardwareInventory | null>(null);
  const [stabilityGate, setStabilityGate] = useState<StabilityGateStatus | null>(null);
  const [brandingPacks, setBrandingPacks] = useState<BrandingPack[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedRunLog, setSelectedRunLog] = useState('');
  const [trueNasIso, setTrueNasIso] = useState<TrueNasIsoSelection | null>(null);
  const [trueNasIsoOverride, setTrueNasIsoOverride] = useState(false);
  const [trueNasIsoUploadProgress, setTrueNasIsoUploadProgress] = useState<TrueNasIsoUploadProgressEvent | null>(null);
  const [trueNasIsoUploadLog, setTrueNasIsoUploadLog] = useState('');
  const trueNasIsoUploadLogRef = useRef<HTMLPreElement>(null);
  const [vmSelections, setVmSelections] = useState<Record<number, string[]>>({});
  const [chiaGuiSetup, setChiaGuiSetup] = useState<ChiaWindowsGuiSetupResult | null>(null);
  const [aiStatus, setAiStatus] = useState<AiOllamaStatus | null>(null);
  const [selectedAiModels, setSelectedAiModels] = useState<string[]>([]);
  const [githubOwner, setGithubOwner] = useState('bacproxmox');
  const [githubToken, setGithubToken] = useState('');
  const [githubTokenSaved, setGithubTokenSaved] = useState(false);
  const [githubRepos, setGithubRepos] = useState<GithubRepoVersion[]>([]);
  const [selectedGithubRepo, setSelectedGithubRepo] = useState<GithubRepoVersion | null>(null);
  const [githubPackage, setGithubPackage] = useState<GithubPackageSelection | null>(null);
  const [githubRepoName, setGithubRepoName] = useState('homelabv4.2');
  const [githubBranch, setGithubBranch] = useState('main');
  const [githubRepoDescription, setGithubRepoDescription] = useState('Homelabv4 source package published from Windows panel.');
  const [githubRepoPrivate, setGithubRepoPrivate] = useState(false);
  const [githubReplaceContents, setGithubReplaceContents] = useState(true);
  const [githubPublishResult, setGithubPublishResult] = useState<GithubRepoPublishResult | null>(null);
  const [supportBundles, setSupportBundles] = useState<SupportBundle[]>([]);
  const [supportDownload, setSupportDownload] = useState<SupportBundleDownloadResult | null>(null);
  const [bootstrapProgress, setBootstrapProgress] = useState<BootstrapProgressEvent | null>(null);
  const [bootstrapLog, setBootstrapLog] = useState('');
  const bootstrapLogRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    void window.homelab.loadProfile().then((saved) => {
      if (saved) setProfile(saved);
    });
    void window.homelab.loadGithubSettings().then((settings) => {
      setGithubOwner(settings.owner || 'bacproxmox');
      setGithubTokenSaved(Boolean(settings.tokenSaved));
    });
    void window.homelab.loadHomelabSecrets().then((saved) => {
      setSecretsProfile(saved);
      if (saved.truenas.adminPassword) {
        setSecret((current) => ({ ...current, trueNasAdminPassword: saved.truenas.adminPassword }));
      }
    });
    void window.homelab.readBundledBrandingPacks().then(setBrandingPacks).catch(() => undefined);
  }, []);

  useEffect(() => {
    return window.homelab.onBootstrapProgress((event) => {
      setBootstrapProgress(event);
      const line = event.logLine ?? event.message;
      setBootstrapLog((current) => `${current ? `${current}\n` : ''}[${new Date(event.timestamp).toLocaleTimeString()}] ${line}`);
      if (event.status === 'failed') {
        setStatusLine(`Bootstrap failed: ${event.message}`);
      } else if (event.status === 'done') {
        setStatusLine(`Bootstrap completed: ${event.message}`);
      }
    });
  }, []);

  useEffect(() => {
    return window.homelab.onTrueNasIsoUploadProgress((event) => {
      setTrueNasIsoUploadProgress(event);
      setTrueNasIsoUploadLog((current) => `${current ? `${current}\n` : ''}[${new Date(event.timestamp).toLocaleTimeString()}] ${event.message}`);
    });
  }, []);

  useEffect(() => {
    if (!bootstrapLogRef.current) return;
    bootstrapLogRef.current.scrollTop = bootstrapLogRef.current.scrollHeight;
  }, [bootstrapLog]);

  useEffect(() => {
    if (!trueNasIsoUploadLogRef.current) return;
    trueNasIsoUploadLogRef.current.scrollTop = trueNasIsoUploadLogRef.current.scrollHeight;
  }, [trueNasIsoUploadLog]);

  const stepStatusById = useMemo(() => new Map(stepState.map((s) => [s.id, s.status])), [stepState]);
  const scriptStatusById = useMemo(() => new Map(scriptState.map((s) => [s.id, s.status])), [scriptState]);
  const fullInstallGroup = useMemo(() => scriptCatalog.groups.find((group) => group.id === 'full-install') ?? null, [scriptCatalog]);
  const quickInstallGroup = useMemo(() => scriptCatalog.groups.find((group) => group.id === 'quick-install') ?? null, [scriptCatalog]);
  const parallelQuickInstallGroup = useMemo(() => scriptCatalog.groups.find((group) => group.id === 'parallel-quick-install') ?? null, [scriptCatalog]);
  const chiaDbBootstrapItem = useMemo(() => scriptCatalog.items.find((item) => item.id === 'service.chia_db_bootstrap_start') ?? null, [scriptCatalog]);
  const activeRun = useMemo(() => runs.find((run) => run.status === 'running' || run.status === 'queued') ?? null, [runs]);
  const failedStep = useMemo(() => steps.find((step) => stepStatusById.get(step.id) === 'failed') ?? null, [steps, stepStatusById]);
  const runningStep = useMemo(() => steps.find((step) => stepStatusById.get(step.id) === 'running') ?? null, [steps, stepStatusById]);
  const nextStep = useMemo(
    () => steps.find((step) => !['done', 'skipped', 'warn'].includes(stepStatusById.get(step.id) ?? 'pending')) ?? null,
    [steps, stepStatusById]
  );
  const secretsReady = useMemo(() => homelabSecretsReady(secretsProfile), [secretsProfile]);

  const completedWeight = useMemo(() => {
    const total = steps.reduce((sum, step) => sum + step.weight, 0);
    const done = steps.reduce((sum, step) => {
      const status = stepStatusById.get(step.id);
      return status === 'done' || status === 'skipped' || status === 'warn' ? sum + step.weight : sum;
    }, 0);
    return total > 0 ? Math.round((done / total) * 100) : 0;
  }, [steps, stepStatusById]);

  const completedStepCount = useMemo(() => {
    return steps.filter((step) => {
      const status = stepStatusById.get(step.id);
      return status === 'done' || status === 'skipped' || status === 'warn';
    }).length;
  }, [steps, stepStatusById]);

  useEffect(() => {
    if (!agentHealth?.ok) return undefined;
    const shouldPoll = activeTab === 'install' || activeTab === 'scripts' || activeTab === 'vms' || activeTab === 'ai' || Boolean(activeRun);
    if (!shouldPoll) return undefined;
    const interval = window.setInterval(() => {
      void refreshAgent().catch(() => undefined);
    }, activeRun ? 2500 : 6500);
    return () => window.clearInterval(interval);
  }, [activeRun, activeTab, agentHealth?.ok, selectedRunId]);

  useEffect(() => {
    if (activeTab !== 'ai' || !agentHealth?.ok) return;
    void refreshAiStatus().catch(() => undefined);
  }, [activeTab, agentHealth?.ok]);

  async function runAction<T>(label: string, action: () => Promise<T>, completedMessage?: string): Promise<T | undefined> {
    setBusy(true);
    setStatusLine(`${label}...`);
    try {
      const result = await action();
      setStatusLine(completedMessage ?? `${label} completed.`);
      return result;
    } catch (error) {
      setStatusLine(error instanceof Error ? error.message : String(error));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function agentRequest<T>(path: string, options?: AgentRequestOptions): Promise<T> {
    try {
      return await window.homelab.agentRequest<T>(path, options);
    } catch (error) {
      if (!isReconnectableAgentError(error)) {
        throw error;
      }
      await window.homelab.openTunnel(profile, secret);
      setStatusLine('Agent tunnel reconnected.');
      return window.homelab.agentRequest<T>(path, options);
    }
  }

  async function refreshAgent(): Promise<void> {
    const health = await agentRequest<AgentHealth>('/api/v1/health');
    setAgentHealth(health);
    const manifest = await agentRequest<{ steps: GuidedStep[] }>('/api/v1/manifest');
    setSteps(manifest.steps);
    const catalog = await agentRequest<ScriptCatalog>('/api/v1/script-catalog');
    setScriptCatalog(catalog);
    const state = await agentRequest<{
      steps: StepState[];
      scripts?: ScriptState[];
      runs: RunInfo[];
      installProfile?: { truenasIso?: TrueNasIsoSelection };
      stabilityGate?: StabilityGateStatus;
    }>(
      '/api/v1/state'
    );
    setStepState(state.steps);
    setScriptState(state.scripts ?? []);
    setRuns(state.runs);
    setStabilityGate(state.stabilityGate ?? null);
    const preferredRun = (selectedRunId ? state.runs.find((run) => run.id === selectedRunId) : null) ?? state.runs.find((run) => run.status === 'running' || run.status === 'queued') ?? state.runs[0];
    if (preferredRun) {
      setSelectedRunId(preferredRun.id);
      await refreshRunLog(preferredRun.id, { quiet: true });
    } else {
      setSelectedRunId(null);
      setSelectedRunLog('');
    }
    if (state.installProfile?.truenasIso) {
      setTrueNasIso(state.installProfile.truenasIso);
      setTrueNasIsoOverride(Boolean(state.installProfile.truenasIso.uploaded) || state.installProfile.truenasIso.warnings.length === 0);
    }
    try {
      const packs = await agentRequest<{ packs: BrandingPack[] }>('/api/v1/branding/packs');
      setBrandingPacks(packs.packs);
    } catch (error) {
      setStatusLine(`Branding packs refresh skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (activeTab === 'ai') {
      await refreshAiStatus();
    }
  }

  async function startRun(target: string): Promise<RunInfo> {
    const run = await agentRequest<RunInfo>('/api/v1/runs', {
      method: 'POST',
      body: { target }
    });
    trackRun(run);
    return run;
  }

  function trackRun(run: RunInfo): void {
    setRuns((current) => [run, ...current.filter((item) => item.id !== run.id)]);
    setSelectedRunId(run.id);
    setSelectedRunLog(`Run created: ${run.title || run.target}\nRemote log: ${run.logPath}\nWaiting for first output...`);
    void refreshRunLog(run.id);
  }

  async function startScript(item: ScriptCatalogItem): Promise<void> {
    if (item.id === 'vm.vm101_truenas' && !trueNasIso?.uploaded) {
      setStatusLine('Upload the TrueNAS auto-install ISO before running VM101.');
      return;
    }
    const run = await agentRequest<RunInfo>('/api/v1/script-catalog/runs', {
      method: 'POST',
      body: { id: item.id }
    });
    trackRun(run);
  }

  async function refreshAiStatus(): Promise<void> {
    const status = await agentRequest<AiOllamaStatus>('/api/v1/ai/ollama/status', { timeoutMs: 100_000 });
    setAiStatus(status);
    setSelectedAiModels((current) => {
      if (current.length > 0) return current;
      const initial = status.missingDefaultModels.length ? status.missingDefaultModels : status.missingCreatorModels;
      return initial;
    });
  }

  async function repairAiOllamaMount(): Promise<void> {
    const run = await agentRequest<RunInfo>('/api/v1/ai/ollama/repair-mount', { method: 'POST' });
    trackRun(run);
  }

  async function pullAiModels(models: string[], packId?: string): Promise<void> {
    const run = await agentRequest<RunInfo>('/api/v1/ai/ollama/models/pull', {
      method: 'POST',
      body: { models, packId }
    });
    trackRun(run);
  }

  async function updateInstalledAiModels(): Promise<void> {
    const run = await agentRequest<RunInfo>('/api/v1/ai/ollama/models/update-installed', { method: 'POST' });
    trackRun(run);
  }

  function toggleAiModel(model: string, checked: boolean): void {
    setSelectedAiModels((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(model);
      } else {
        next.delete(model);
      }
      return Array.from(next);
    });
  }

  async function assertAgentPayloadFresh(source?: BootstrapPayloadSource): Promise<void> {
    const local = await window.homelab.localAgentPayload(source ?? bootstrapPayloadSource);
    let remote: RemotePayloadStatus;
    try {
      remote = await agentRequest<RemotePayloadStatus>('/api/v1/payload', { timeoutMs: 120_000 });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const message = `Agent payload too old or not reachable. Local payload v${local.version} (${shortHash(local.payloadHash)}). ${detail}`;
      setStatusLine(message);
      throw new Error(message);
    }
    const remoteHash = remote.manifest?.payloadHash || remote.payloadHash;
    const remoteVersion = remote.manifest?.version || remote.version || 'unknown';
    if (!remoteHash || remoteHash !== local.payloadHash) {
      const message = `Agent payload outdated. Local v${local.version} (${shortHash(local.payloadHash)}) vs remote v${remoteVersion} (${shortHash(remoteHash)}).`;
      setStatusLine(message);
      throw new Error(message);
    }
  }

  async function startScriptGroup(group: ScriptCatalogGroup): Promise<void> {
    const vm101AlreadyDone = ['done', 'skipped'].includes(scriptStatusById.get('vm.vm101_truenas') ?? '');
    if (group.itemIds.includes('vm.vm101_truenas') && !trueNasIso?.uploaded && !(group.skipCompleted && vm101AlreadyDone)) {
      setStatusLine('Upload the TrueNAS auto-install ISO before running a group that includes VM101.');
      return;
    }
    if (group.id === 'full-install' || group.id === 'quick-install') {
      await assertAgentPayloadFresh(bootstrapPayloadSource);
    }
    const run = await agentRequest<RunInfo>(`/api/v1/script-catalog/groups/${group.id}/run`, {
      method: 'POST'
    });
    trackRun(run);
  }

  async function startCustomScriptChain(itemIds: string[], title: string): Promise<void> {
    const resolvedItemIds = resolveScriptDependencyChain(itemIds, scriptCatalog);
    if (resolvedItemIds.length === 0) {
      setStatusLine('Select at least one script.');
      return;
    }
    if (chainRequiresTrueNasIso(resolvedItemIds, scriptCatalog) && !trueNasIso?.uploaded) {
      setStatusLine('Upload the TrueNAS auto-install ISO before running VM101 or TrueNAS config.');
      return;
    }
    const run = await window.homelab.runCustomScriptGroup(resolvedItemIds, title);
    trackRun(run);
  }

  function setVmSelection(vmId: number, itemIds: string[]): void {
    const resolved = resolveScriptDependencyChain(itemIds, scriptCatalog);
    setVmSelections((current) => ({ ...current, [vmId]: resolved }));
  }

  function toggleVmScript(vmId: number, itemId: string, checked: boolean): void {
    const current = vmSelections[vmId] ?? [];
    if (checked) {
      setVmSelection(vmId, [...current, itemId]);
      return;
    }
    setVmSelections((state) => ({ ...state, [vmId]: current.filter((entry) => entry !== itemId) }));
  }

  function selectVmRequiredChain(vmId: number): void {
    const current = vmSelections[vmId] ?? [];
    if (current.length === 0) {
      const first = scriptCatalog.items
        .filter((item) => inferVmId(item) === vmId)
        .sort((left, right) => left.defaultOrder - right.defaultOrder)[0];
      setVmSelection(vmId, first ? [first.id] : []);
      return;
    }
    setVmSelection(vmId, current);
  }

  function clearVmSelection(vmId: number): void {
    setVmSelections((current) => ({ ...current, [vmId]: [] }));
  }

  async function runVmSelection(vm: VmDefinition): Promise<void> {
    await startCustomScriptChain(vmSelections[vm.id] ?? [], `${vm.title} selected scripts`);
  }

  async function configureChiaWindowsGui(): Promise<void> {
    const result = await window.homelab.configureChiaWindowsGui(profile, secret);
    setChiaGuiSetup(result);
    setStatusLine(`Windows Chia GUI configured for ${result.remoteHost}:${result.daemonPort}.`);
  }

  async function runChiaDiagnoseStart(): Promise<void> {
    const item = scriptCatalog.items.find((entry) => entry.id === 'service.chia_diagnose_start');
    if (!item) {
      setStatusLine('Chia diagnose/start script is not available in the catalog.');
      return;
    }
    await startScript(item);
  }

  async function startFullInstall(): Promise<void> {
    if (!fullInstallGroup) {
      throw new Error('Full install group is not available in the script catalog.');
    }
    await startScriptGroup(fullInstallGroup);
  }

  async function startQuickInstall(): Promise<void> {
    if (!quickInstallGroup) {
      throw new Error('Quick install group is not available in the script catalog.');
    }
    await startScriptGroup(quickInstallGroup);
  }

  async function startParallelQuickInstall(): Promise<void> {
    if (!parallelQuickInstallGroup) {
      throw new Error('Parallel Hizli Kur group is not available in the script catalog.');
    }
    if (!stabilityGate?.parallelEligible) {
      throw new Error(`Parallel Hizli Kur is blocked by Stability Gate: ${(stabilityGate?.reasons ?? ['not-run']).join(', ')}`);
    }
    await startScriptGroup(parallelQuickInstallGroup);
  }

  async function runStabilityGate(): Promise<void> {
    const item = scriptCatalog.items.find((entry) => entry.id === 'health.stability_gate');
    if (!item) {
      throw new Error('Stability Gate script is not available in the catalog.');
    }
    await startScript(item);
  }

  async function resetInstallState(): Promise<void> {
    const state = await window.homelab.resetInstallState(profile, secret);
    setStepState(state.steps);
    setScriptState(state.scripts);
    setRuns(state.runs);
    setSelectedRunId(null);
    setSelectedRunLog(
      `Install state was reset${state.fallback === 'ssh' ? ' through SSH fallback' : ''}. Previous run logs are still available in Runs & Logs.`
    );
    await refreshAgent();
  }

  async function refreshSupportBundles(): Promise<void> {
    const result = await window.homelab.listSupportBundles(profile, secret);
    setSupportBundles(result.bundles);
  }

  async function waitForRunCompletion(runId: string, timeoutMs = 5 * 60 * 1000): Promise<RunInfo> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await delay(2500);
      const state = await agentRequest<{ runs: RunInfo[] }>('/api/v1/state');
      setRuns(state.runs);
      const run = state.runs.find((item) => item.id === runId);
      if (run) {
        setSelectedRunId(run.id);
        void refreshRunLog(run.id);
        if (runTerminalStatuses.has(run.status)) {
          return run;
        }
      }
    }
    throw new Error('Support bundle did not finish within 5 minutes.');
  }

  async function createSupportBundle(): Promise<void> {
    const knownBundlePaths = new Set(supportBundles.map((bundle) => bundle.path));
    const run = await startRun('tasks/support/create-support-bundle.sh');
    const completedRun = await waitForRunCompletion(run.id);
    if (completedRun.status !== 'done') {
      throw new Error(`Create support bundle ${completedRun.status}.`);
    }

    const finalLog = await agentRequest<{ text: string }>(`/api/v1/runs/${run.id}/logs`)
      .then((result) => result.text)
      .catch(() => selectedRunLog);
    setSelectedRunLog(finalLog);

    let refreshedBundles: SupportBundle[] = [];
    let listError: unknown;
    try {
      const refreshed = await window.homelab.listSupportBundles(profile, secret);
      refreshedBundles = refreshed.bundles;
    } catch (error) {
      listError = error;
    }

    const logBundle = supportBundleFromRunLog(finalLog);
    const bundle =
      refreshedBundles.find((item) => !knownBundlePaths.has(item.path)) ??
      (logBundle ? refreshedBundles.find((item) => item.path === logBundle.path) : undefined) ??
      logBundle ??
      refreshedBundles[0];
    if (!bundle) {
      const detail = listError instanceof Error ? ` ${listError.message}` : '';
      throw new Error(`Support bundle completed, but no bundle was listed or found in the run log.${detail}`);
    }

    const visibleBundles =
      logBundle && !refreshedBundles.some((item) => item.path === logBundle.path) ? [logBundle, ...refreshedBundles] : refreshedBundles;
    setSupportBundles(visibleBundles.length > 0 ? visibleBundles : [bundle]);

    const result = await window.homelab.downloadSupportBundleToRemoteLogs(profile, secret, bundle, {
      runId: run.id,
      runLog: finalLog
    });
    setSupportDownload(result);
    await refreshSupportBundles().catch(() => undefined);
  }

  async function downloadSupportBundle(bundle: SupportBundle): Promise<void> {
    const result = await window.homelab.downloadSupportBundle(profile, secret, bundle);
    if (result) {
      setSupportDownload(result);
    }
  }

  async function openRemoteLogs(): Promise<void> {
    await window.homelab.openRemoteLogsFolder();
  }

  async function runGuidedStep(step: GuidedStep): Promise<void> {
    if (step.id === 'truenas' && !trueNasIso?.uploaded) {
      setStatusLine('Select and upload a TrueNAS auto-install ISO before running VM101.');
      return;
    }
    await startRun(step.target);
  }

  async function selectTrueNasIso(): Promise<void> {
    const selected = await window.homelab.selectTrueNasIso();
    if (!selected) return;
    setTrueNasIso(selected);
    setTrueNasIsoOverride(selected.warnings.length === 0);
  }

  async function uploadTrueNasIso(): Promise<void> {
    if (!trueNasIso) {
      throw new Error('Select a TrueNAS ISO first.');
    }
    if (trueNasIso.warnings.length > 0 && !trueNasIsoOverride) {
      throw new Error('Review the ISO warnings and enable manual override before upload.');
    }
    const uploaded = await window.homelab.uploadTrueNasIso(profile, secret, trueNasIso);
    setTrueNasIso(uploaded);
    setTrueNasIsoOverride(true);
  }

  function updateSecretsProfile(next: HomelabSecretsProfile): void {
    setSecretsProfile(next);
    if (next.truenas.adminPassword) {
      setSecret((current) => ({ ...current, trueNasAdminPassword: next.truenas.adminPassword }));
    }
  }

  async function saveHomelabSecrets(): Promise<void> {
    if (!secretsProfile) {
      throw new Error('Secrets profile is still loading.');
    }
    const saved = await window.homelab.saveHomelabSecrets(secretsProfile);
    updateSecretsProfile(saved);
  }

  async function uploadHomelabSecrets(): Promise<void> {
    if (!secretsProfile) {
      throw new Error('Secrets profile is still loading.');
    }
    const uploaded = await window.homelab.uploadHomelabSecrets(profile, secret, secretsProfile);
    setSecretsUpload(uploaded);
    const saved = await window.homelab.loadHomelabSecrets();
    updateSecretsProfile(saved);
  }

  function selectGithubRepo(repo: GithubRepoVersion): void {
    setSelectedGithubRepo(repo);
    setGithubOwner(repo.owner);
    setGithubRepoName(repo.repo);
    setGithubRepoDescription(`${repo.versionLabel} source package published from Windows panel.`);
  }

  async function saveGithubSettings(): Promise<void> {
    const saved = await window.homelab.saveGithubSettings({
      owner: githubOwner,
      token: githubToken || undefined
    });
    setGithubOwner(saved.owner);
    setGithubToken('');
    setGithubTokenSaved(Boolean(saved.tokenSaved));
  }

  async function scanGithubRepos(): Promise<void> {
    const repos = await window.homelab.listGithubHomelabRepos({
      owner: githubOwner,
      token: githubToken || undefined
    });
    setGithubRepos(repos);
    if (!selectedGithubRepo && repos[0]) {
      selectGithubRepo(repos[0]);
    }
  }

  function inferReleaseFromPackage(fileName: string): void {
    const match = /(homelabv\d+(?:\.\d+){0,3}(?:-r\d+)?)/i.exec(fileName);
    if (!match) return;
    const repoName = match[1].toLowerCase();
    setGithubRepoName(repoName);
    setGithubRepoDescription(`Homelab${repoName.slice('homelab'.length)} source package published from Windows panel.`);
  }

  async function selectGithubPackage(): Promise<void> {
    const selected = await window.homelab.selectGithubPackage();
    if (!selected) return;
    setGithubPackage(selected);
    inferReleaseFromPackage(selected.fileName);
    setGithubPublishResult(null);
  }

  async function publishGithubPackageToRepo(): Promise<void> {
    if (!githubPackage) {
      throw new Error('Select a .zip package file first.');
    }
    if (!githubPackage.fileName.toLowerCase().endsWith('.zip')) {
      throw new Error('Creating/updating a GitHub source repo requires a .zip package.');
    }
    const result = await window.homelab.publishGithubRepoFromPackage({
      owner: githubOwner,
      repo: githubRepoName,
      token: githubToken || undefined,
      packagePath: githubPackage.localPath,
      branch: githubBranch,
      description: githubRepoDescription,
      private: githubRepoPrivate,
      replaceContents: githubReplaceContents,
      stripSingleRootDirectory: true,
      commitMessage: `Publish ${githubPackage.fileName}`
    });
    setGithubToken('');
    setGithubTokenSaved(true);
    setGithubPublishResult(result);
  }

  async function refreshRunLog(runId: string, options?: { quiet?: boolean }): Promise<void> {
    try {
      const log = await agentRequest<{ text: string }>(`/api/v1/runs/${runId}/logs`, { timeoutMs: 10_000 });
      setSelectedRunId(runId);
      const run = runs.find((entry) => entry.id === runId);
      setSelectedRunLog(log.text || `Run selected: ${run?.title ?? runId}\nRemote log: ${run?.logPath ?? 'waiting for agent log path'}\nWaiting for first output...`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setSelectedRunId(runId);
      setStatusLine(`Log refresh failed: ${message}`);
      if (!options?.quiet && !selectedRunLog) {
        setSelectedRunLog(`Log refresh failed.\n${message}`);
      }
    }
  }

  async function quickCheckAgent(): Promise<boolean> {
    try {
      await window.homelab.openTunnel(profile, secret);
      const health = await agentRequest<AgentHealth>('/api/v1/health');
      setAgentHealth(health);
      if (health.ok) {
        await refreshAgent();
      }
      return health.ok;
    } catch {
      return false;
    }
  }

  function clearBootstrapLog(): void {
    setBootstrapLog('');
    setBootstrapProgress(null);
  }

  async function bootstrapAgentWithProgress(options?: { cleanFirst?: boolean; payloadSource?: BootstrapPayloadSource }): Promise<void> {
    if (options?.cleanFirst) {
      await window.homelab.cleanRemoteAgent(profile, secret);
      setAgentHealth(null);
      setStatusLine('Remote agent cleaned. Starting bootstrap...');
    }
    clearBootstrapLog();
    const selectedSource = options?.payloadSource ?? bootstrapPayloadSource;
    const allowGithubFallback = selectedSource.kind === 'packaged';
    const result = await window.homelab.bootstrapAgent(profile, secret, {
      source: selectedSource,
      allowGithubFallback
    });
    if (!result.ok) {
      throw new Error(result.output);
    }
    setStatusLine('Bootstrap completed.');
  }

  async function selectBootstrapPayloadSource(): Promise<void> {
    const next = await window.homelab.selectBootstrapPayloadSource();
    if (!next) {
      return;
    }
    setBootstrapPayloadSource(next);
    setStatusLine(`Bootstrap source set to ${formatBootstrapPayloadSource(next)}.`);
  }

  async function resetBootstrapPayloadSourceToPackaged(): Promise<void> {
    setBootstrapPayloadSource({ kind: 'packaged' });
    setStatusLine('Bootstrap source set to packaged payload.');
  }

  async function loadRemoteTrueNasIso(): Promise<TrueNasIsoSelection | null> {
    try {
      const state = await agentRequest<{ installProfile?: { truenasIso?: TrueNasIsoSelection } }>('/api/v1/state');
      const remoteIso = state.installProfile?.truenasIso ?? null;
      if (remoteIso) {
        setTrueNasIso(remoteIso);
        setTrueNasIsoOverride(Boolean(remoteIso.uploaded) || remoteIso.warnings.length === 0);
      }
      return remoteIso;
    } catch {
      return trueNasIso;
    }
  }

  async function smartFreshInstall(): Promise<void> {
    setStatusLine('Smart install: testing SSH...');
    const ssh = await window.homelab.testSsh(profile, secret);
    if (!ssh.ok) {
      throw new Error(`SSH test failed. ${ssh.output}`);
    }

    setStatusLine('Smart install: checking existing agent...');
    let agentReady = await quickCheckAgent();
    if (!agentReady) {
      setStatusLine('Smart install: bootstrapping agent payload...');
      await bootstrapAgentWithProgress();
      setStatusLine('Smart install: opening agent tunnel...');
      agentReady = await quickCheckAgent();
      if (!agentReady) {
        throw new Error('Agent bootstrap finished, but the agent health check did not respond.');
      }
    }

    setStatusLine('Smart install: verifying agent payload version...');
    try {
      await assertAgentPayloadFresh(bootstrapPayloadSource);
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Agent payload outdated') || error.message.toLowerCase().includes('payload outdated'))
      ) {
        setStatusLine('Smart install: detected outdated payload, bootstrapping again...');
        await bootstrapAgentWithProgress({ cleanFirst: true });
        setStatusLine('Smart install: reopening agent tunnel after bootstrap...');
        agentReady = await quickCheckAgent();
        if (!agentReady) {
          throw new Error('Agent bootstrap finished, but the agent health check did not respond.');
        }
        await assertAgentPayloadFresh(bootstrapPayloadSource);
      } else {
        throw error;
      }
    }

    setStatusLine('Smart install: checking Windows secrets...');
    const savedSecrets = secretsProfile ?? (await window.homelab.loadHomelabSecrets());
    updateSecretsProfile(savedSecrets);
    if (!homelabSecretsReady(savedSecrets)) {
      setActiveTab('secrets');
      throw new Error('Secrets profile is incomplete. Fill Secrets, save it, then press Smart Install again.');
    }

    setStatusLine('Smart install: uploading secrets to Proxmox...');
    const uploadedSecrets = await window.homelab.uploadHomelabSecrets(profile, secret, savedSecrets);
    setSecretsUpload(uploadedSecrets);

    setStatusLine('Smart install: checking TrueNAS ISO...');
    const remoteIso = await loadRemoteTrueNasIso();
    if (!remoteIso?.uploaded) {
      setActiveTab('install');
      throw new Error('TrueNAS ISO is not uploaded yet. Select/upload the ISO, then press Smart Install again.');
    }

    setActiveTab('install');
    setStatusLine('Smart install: starting full install...');
    await startFullInstall();
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <img src={assetPath('/branding/source/bacmaster-logo.png')} alt="Bacmaster" />
          <div>
            <strong>Homelabv4</strong>
            <span>Windows Control Panel</span>
          </div>
        </div>
        <nav className="nav-list">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button key={tab.key} className={activeTab === tab.key ? 'active' : ''} onClick={() => setActiveTab(tab.key)}>
                <Icon size={18} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
        <button className="sidebar-primary" disabled={busy} onClick={() => void runAction('Smart install', smartFreshInstall, 'Full Homelab install started. Watch Runs & Logs for live output.')}>
          <Play size={18} />
          <span>Smart Install</span>
        </button>
        <div className="agent-tile">
          <span className={agentHealth?.ok ? 'pulse ok' : 'pulse'} />
          <div>
            <strong>{agentHealth?.ok ? 'Agent online' : 'Agent offline'}</strong>
            <span>{agentHealth?.hostname ?? profile.host}</span>
            {agentHealth?.payloadManifest?.payloadHash && <small>payload {shortHash(agentHealth.payloadManifest.payloadHash)}</small>}
          </div>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <span className="eyebrow">Bacmaster Homelab</span>
            <h1>{tabs.find((tab) => tab.key === activeTab)?.label}</h1>
          </div>
          <div className="status-strip">
            <Activity size={16} />
            <span>{statusLine}</span>
          </div>
        </header>

        {activeTab === 'connection' && (
          <section className="panel-grid two">
            <div className="section-panel">
              <h2>Proxmox Connection</h2>
              <div className="form-grid">
                <label>
                  Host
                  <input value={profile.host} onChange={(event) => setProfile({ ...profile, host: event.target.value })} />
                </label>
                <label>
                  SSH Port
                  <input
                    type="number"
                    value={profile.port}
                    onChange={(event) => setProfile({ ...profile, port: Number(event.target.value) || 22 })}
                  />
                </label>
                <label>
                  Agent Port
                  <input
                    type="number"
                    value={profile.agentPort}
                    onChange={(event) => setProfile({ ...profile, agentPort: Number(event.target.value) || 48114 })}
                  />
                </label>
                <label>
                  Root Password
                  <input
                    type="password"
                    value={secret.password ?? ''}
                    onChange={(event) => setSecret({ ...secret, password: event.target.value })}
                    placeholder="Stored with OS-backed encryption"
                  />
                </label>
                <label className="span-2">
                  Repository
                  <input value={profile.repoUrl} onChange={(event) => setProfile({ ...profile, repoUrl: event.target.value })} />
                </label>
                <label>
                  Ref
                  <input value={profile.repoRef} onChange={(event) => setProfile({ ...profile, repoRef: event.target.value })} />
                </label>
              </div>
              <div className="actions">
                <button onClick={() => void runAction('Save profile', () => window.homelab.saveProfile(profile, secret))}>
                  <ShieldCheck size={17} />
                  Save
                </button>
                <button onClick={() => void runAction('Test SSH', () => window.homelab.testSsh(profile, secret))}>
                  <TerminalSquare size={17} />
                  Test SSH
                </button>
                <button onClick={() => void runAction('Bootstrap agent', () => bootstrapAgentWithProgress())}>
                  <Download size={17} />
                  Bootstrap Agent
                </button>
                <button onClick={() => void selectBootstrapPayloadSource()}>
                  <FolderOpen size={17} />
                  Select Bootstrap Payload
                </button>
                <button onClick={() => void resetBootstrapPayloadSourceToPackaged()}>
                  <HardDrive size={17} />
                  Use Packaged Payload
                </button>
                <button
                  className="danger-action"
                  onClick={() =>
                    void runAction('Clean remote agent', async () => {
                      await window.homelab.cleanRemoteAgent(profile, secret);
                      setAgentHealth(null);
                      setStatusLine('Remote agent cleaned. Run Bootstrap Agent next.');
                    })
                  }
                >
                  <RotateCcw size={17} />
                  Clean Remote Agent
                </button>
                <button
                  onClick={() =>
                    void runAction('Clean and bootstrap agent', async () => {
                      await bootstrapAgentWithProgress({ cleanFirst: true });
                    })
                  }
                >
                  <RotateCcw size={17} />
                  <Download size={17} />
                  Clean and Bootstrap Agent
                </button>
                <div className="small-note">
                  <span>Bootstrap source:</span>
                  <strong>{formatBootstrapPayloadSource(bootstrapPayloadSource)}</strong>
                </div>
                <button
                  onClick={() =>
                    void runAction('Open tunnel', async () => {
                      await window.homelab.openTunnel(profile, secret);
                      await refreshAgent();
                    })
                  }
                >
                  <Cable size={17} />
                  Open Tunnel
                </button>
              </div>
            </div>
            <div className="section-panel quiet">
              <div className="section-head">
                <div>
                  <h2>Bootstrap Monitor</h2>
                  <p>
                    {bootstrapProgress
                      ? `${bootstrapProgress.percent}% - ${bootstrapProgress.stage} - ${bootstrapProgress.status}`
                      : 'No bootstrap running. Start bootstrap to see live progress.'}
                  </p>
                </div>
                <div className="actions">
                  <button onClick={() => clearBootstrapLog()}>
                    <RotateCcw size={15} />
                    Clear log
                  </button>
                </div>
              </div>
              <div className="progress-track large">
                <span style={{ width: `${bootstrapProgress?.percent ?? 0}%` }} />
              </div>
              <p>{bootstrapProgress?.message ?? 'Bootstrap logs appear here after start.'}</p>
              <div className="install-metrics bootstrap-metrics">
                <div>
                  <span>Stage</span>
                  <strong>{bootstrapProgress?.stage ?? 'idle'}</strong>
                </div>
                <div>
                  <span>Files</span>
                  <strong>
                    {bootstrapProgress?.filesUploaded ?? 0} / {bootstrapProgress?.totalFiles ?? 0}
                  </strong>
                </div>
                <div>
                  <span>Transfer</span>
                  <strong>
                    {formatBytes(bootstrapProgress?.bytesUploaded ?? 0)} / {formatBytes(bootstrapProgress?.totalBytes ?? 0)}
                  </strong>
                </div>
              </div>
              <pre ref={bootstrapLogRef} className="terminal-output bootstrap-log">
                {bootstrapLog || 'Bootstrap log lines will appear here.'}
              </pre>
            </div>
          </section>
        )}

        {activeTab === 'install' && (
          <section className="panel-grid">
            <div className="install-stack">
              <FullInstallPanel
                completedWeight={completedWeight}
                completedStepCount={completedStepCount}
                totalStepCount={steps.length}
                isoReady={Boolean(trueNasIso?.uploaded)}
                secretsReady={secretsReady}
                busy={busy}
                activeRun={activeRun}
                failedStep={failedStep}
                runningStep={runningStep}
                nextStep={nextStep}
                stabilityGate={stabilityGate}
                onStart={() => runAction('Start full install', startFullInstall, 'Full Homelab install started. Watch Runs & Logs for live output.')}
                onQuickStart={() => runAction('Hizli Kur', startQuickInstall, 'Hizli Kur started. Completed scripts will be skipped.')}
                onParallelStart={() => runAction('Parallel Hizli Kur', startParallelQuickInstall, 'Parallel Hizli Kur started with Stability Gate approval.')}
                onRunStabilityGate={() => runAction('Run Stability Gate', runStabilityGate, 'Stability Gate started. Watch Runs & Logs for the result.')}
                onRefresh={() => runAction('Refresh agent state', refreshAgent)}
                onReset={() => runAction('Reset install state', resetInstallState)}
              />
              <TrueNasIsoPanel
                iso={trueNasIso}
                secret={secret}
                overrideWarnings={trueNasIsoOverride}
                uploadProgress={trueNasIsoUploadProgress}
                uploadLog={trueNasIsoUploadLog}
                uploadLogRef={trueNasIsoUploadLogRef}
                busy={busy}
                onSecretChange={(nextSecret) => {
                  setSecret(nextSecret);
                  if (secretsProfile && nextSecret.trueNasAdminPassword !== undefined) {
                    updateSecretsProfile({
                      ...secretsProfile,
                      truenas: { ...secretsProfile.truenas, adminPassword: nextSecret.trueNasAdminPassword }
                    });
                  }
                }}
                onOverrideChange={setTrueNasIsoOverride}
                onSelect={() => runAction('Select TrueNAS ISO', selectTrueNasIso)}
                onUpload={() => runAction('Upload TrueNAS ISO', uploadTrueNasIso)}
              />
              <ChiaDeferredPanel
                item={chiaDbBootstrapItem}
                status={scriptState.find((state) => state.id === 'service.chia_db_bootstrap_start')?.status ?? 'pending'}
                busy={busy}
                onRun={() => {
                  if (!chiaDbBootstrapItem) return;
                  return runAction('Copy Chia DB from tank & Start', () => startScript(chiaDbBootstrapItem));
                }}
              />
              <div className="section-panel">
                <div className="section-head">
                  <div>
                    <h2>Guided Install</h2>
                    <p>{completedWeight}% complete</p>
                  </div>
                  <button onClick={() => void runAction('Refresh agent state', refreshAgent)}>
                    <RotateCcw size={17} />
                    Refresh
                  </button>
                </div>
                <div className="progress-track">
                  <span style={{ width: `${completedWeight}%` }} />
                </div>
                <div className="step-list">
                  {steps.map((step) => {
                    const status = stepState.find((item) => item.id === step.id)?.status ?? 'pending';
                    return (
                      <div className="step-row" key={step.id}>
                        <span className={`state-dot ${status}`} />
                        <div>
                          <strong>{step.title}</strong>
                          <span>{step.target}</span>
                        </div>
                        {step.destructive && <em>Fresh wipe</em>}
                        {step.id === 'truenas' && <em>{trueNasIso?.uploaded ? 'auto ISO ready' : 'ISO required'}</em>}
                        <button onClick={() => void runAction(`Run ${step.id}`, () => runGuidedStep(step))}>
                          <Play size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <RunConsole
              runs={runs}
              selectedRunId={selectedRunId}
              log={selectedRunLog}
              onRefreshLog={refreshRunLog}
              onClear={() =>
                runAction('Clear runs and logs', async () => {
                  await window.homelab.clearRunsAndLogs(profile, secret);
                  setRuns([]);
                  setSelectedRunId(null);
                  setSelectedRunLog('');
                })
              }
            />
          </section>
        )}

        {activeTab === 'vms' && (
          <section className="panel-grid">
            <VmsPanel
              catalog={scriptCatalog}
              states={scriptState}
              selections={vmSelections}
              busy={busy}
              trueNasIsoUploaded={Boolean(trueNasIso?.uploaded)}
              chiaGuiSetup={chiaGuiSetup}
              onToggleScript={toggleVmScript}
              onSelectRequiredChain={selectVmRequiredChain}
              onClearSelection={clearVmSelection}
              onRunSelection={(vm) => runAction(`Run ${vm.title} selection`, () => runVmSelection(vm))}
              onConfigureChiaGui={() => runAction('Configure Windows Chia GUI', configureChiaWindowsGui)}
              onChiaDiagnoseStart={() => runAction('Start/Diagnose Chia services', runChiaDiagnoseStart)}
            />
            <RunConsole
              runs={runs}
              selectedRunId={selectedRunId}
              log={selectedRunLog}
              onRefreshLog={refreshRunLog}
              onClear={() =>
                runAction('Clear runs and logs', async () => {
                  await window.homelab.clearRunsAndLogs(profile, secret);
                  setRuns([]);
                  setSelectedRunId(null);
                  setSelectedRunLog('');
                })
              }
            />
          </section>
        )}

        {activeTab === 'ai' && (
          <section className="panel-grid">
            <AiPanel
              status={aiStatus}
              selectedModels={selectedAiModels}
              busy={busy}
              onRefresh={() => runAction('Check 20TB Tank Ollama Mount', refreshAiStatus)}
              onRepairMount={() => runAction('Repair Tank Ollama Mount', repairAiOllamaMount)}
              onPullCreator={() => runAction("Pull Bacmaster's AI Creator models", () => pullAiModels([], 'bacmaster-ai-creator-full'))}
              onPullDefault={() => runAction('Pull Homelab default Ollama models', () => pullAiModels([], 'homelab-default'))}
              onPullSelected={() => runAction('Pull selected Ollama models', () => pullAiModels(selectedAiModels))}
              onUpdateInstalled={() => runAction('Update installed Ollama models', updateInstalledAiModels)}
              onToggleModel={toggleAiModel}
            />
            <RunConsole
              runs={runs}
              selectedRunId={selectedRunId}
              log={selectedRunLog}
              onRefreshLog={refreshRunLog}
              onClear={() =>
                runAction('Clear runs and logs', async () => {
                  await window.homelab.clearRunsAndLogs(profile, secret);
                  setRuns([]);
                  setSelectedRunId(null);
                  setSelectedRunLog('');
                })
              }
            />
          </section>
        )}

        {activeTab === 'scripts' && (
          <section className="panel-grid">
            <ScriptCenter
              catalog={scriptCatalog}
              states={scriptState}
              category={scriptCategory}
              search={scriptSearch}
              busy={busy}
              onCategoryChange={setScriptCategory}
              onSearchChange={setScriptSearch}
              onRefresh={() => runAction('Refresh script catalog', refreshAgent)}
              onRunItem={(item) => runAction(`Run ${item.title}`, () => startScript(item))}
              onRunGroup={(group) => runAction(`Run ${group.title}`, () => startScriptGroup(group))}
            />
            <RunConsole
              runs={runs}
              selectedRunId={selectedRunId}
              log={selectedRunLog}
              onRefreshLog={refreshRunLog}
              onClear={() =>
                runAction('Clear runs and logs', async () => {
                  await window.homelab.clearRunsAndLogs(profile, secret);
                  setRuns([]);
                  setSelectedRunId(null);
                  setSelectedRunLog('');
                })
              }
            />
          </section>
        )}

        {activeTab === 'hardware' && (
          <section className="panel-grid two">
            <div className="section-panel">
              <div className="section-head">
                <div>
                  <h2>Hardware Inventory</h2>
                  <p>NVMe, SATA, GPU and passthrough discovery.</p>
                </div>
                <button
                  onClick={() =>
                    void runAction('Collect hardware inventory', async () => {
                      const inventory = await agentRequest<HardwareInventory>('/api/v1/inventory/hardware');
                      setHardware(inventory);
                    })
                  }
                >
                  <HardDrive size={17} />
                  Collect
                </button>
              </div>
              <pre className="terminal-output">{hardware ? hardware.lsblk : 'No inventory collected yet.'}</pre>
            </div>
            <div className="section-panel">
              <h2>Passthrough Signals</h2>
              <pre className="terminal-output compact">{hardware ? `${hardware.nvme}\n\n${hardware.pci}\n\n${hardware.storage}\n\nVM Resources\n${hardware.vmResources}` : 'Open the tunnel, then collect inventory.'}</pre>
            </div>
          </section>
        )}

        {activeTab === 'secrets' && (
          <SecretsPanel
            secrets={secretsProfile}
            uploadResult={secretsUpload}
            busy={busy}
            onChange={updateSecretsProfile}
            onSave={() => runAction('Save secrets', saveHomelabSecrets)}
            onUpload={() => runAction('Upload secrets', uploadHomelabSecrets)}
          />
        )}

        {activeTab === 'health' && (
          <ActionPanel
            icon={HeartPulse}
            title="Health Checks"
            text="Run the allowlisted full health task on the Proxmox agent."
            actionLabel="Run Full Health"
            onAction={() => runAction('Run health check', () => startRun('tasks/health/full-health.sh'))}
          />
        )}

        {activeTab === 'repair' && (
          <ActionPanel
            icon={Wrench}
            title="Repair Center"
            text="GPU passthrough, Chia disks, NFS mounts, Cloudflared and service repairs are modeled as allowlisted agent targets."
            actionLabel="Run GPU Repair"
            onAction={() => runAction('Run GPU repair', () => startRun('tasks/repair/gpu-passthrough.sh'))}
          />
        )}

        {activeTab === 'branding' && (
          <section className="section-panel">
            <div className="section-head">
              <div>
                <h2>Bacmaster Branding Packs</h2>
                <p>Apply, inspect and restore service themes from the same Windows panel.</p>
              </div>
              <button onClick={() => void runAction('Refresh branding packs', refreshAgent)}>
                <RotateCcw size={17} />
                Refresh
              </button>
            </div>
            <div className="branding-grid">
              {brandingPacks.map((pack) => (
                <article className="brand-card" key={pack.id}>
                  <div className="brand-preview">
                    <img src={assetPath(pack.assets.wideLogo ?? pack.assets.transparentLogo ?? pack.assets.icon)} alt={pack.displayName} />
                  </div>
                  <div className="brand-body">
                    <span style={{ color: pack.accentColor }}>{pack.service}</span>
                    <strong>{pack.displayName}</strong>
                    <p>{pack.description}</p>
                    <div className="chip-row">
                      <em className={`risk ${pack.riskLevel}`}>{pack.riskLevel}</em>
                      <em>{pack.implementation}</em>
                      {pack.reapplyAfterUpdate && <em>reapply after update</em>}
                    </div>
                    <div className="actions small">
                      <button onClick={() => void runAction(`${pack.displayName} status`, () => startRun(pack.targets.status))}>
                        <BadgeCheck size={15} />
                        Status
                      </button>
                      <button onClick={() => void runAction(`${pack.displayName} apply`, () => startRun(pack.targets.apply))}>
                        <Paintbrush size={15} />
                        Apply
                      </button>
                      <button onClick={() => void runAction(`${pack.displayName} restore`, () => startRun(pack.targets.restore))}>
                        <RotateCcw size={15} />
                        Restore
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {activeTab === 'packages' && (
          <section className="panel-grid">
            <GithubPackagesPanel
              owner={githubOwner}
              token={githubToken}
              tokenSaved={githubTokenSaved}
              repos={githubRepos}
              selectedRepo={selectedGithubRepo}
              packageFile={githubPackage}
              repoName={githubRepoName}
              branch={githubBranch}
              repoDescription={githubRepoDescription}
              repoPrivate={githubRepoPrivate}
              replaceContents={githubReplaceContents}
              publishResult={githubPublishResult}
              busy={busy}
              onOwnerChange={setGithubOwner}
              onTokenChange={setGithubToken}
              onRepoNameChange={setGithubRepoName}
              onBranchChange={setGithubBranch}
              onRepoDescriptionChange={setGithubRepoDescription}
              onRepoPrivateChange={setGithubRepoPrivate}
              onReplaceContentsChange={setGithubReplaceContents}
              onSaveSettings={() => runAction('Save GitHub settings', saveGithubSettings)}
              onScan={() => runAction('Scan GitHub versions', scanGithubRepos)}
              onSelectRepo={selectGithubRepo}
              onSelectPackage={() => runAction('Select package', selectGithubPackage)}
              onPublish={() => runAction('Publish package to GitHub repo', publishGithubPackageToRepo)}
            />
            <div className="section-panel quiet">
              <h2>Package Publishing Flow</h2>
              <ol className="process-list">
                <li>Scan `github.com/bacproxmox/homelabv*` repositories.</li>
                <li>Select an existing version repo or type a new repo name like `homelabv4.2`.</li>
                <li>Select `homelabv4.2.zip`.</li>
                <li>Create the repo if missing and commit the ZIP contents to `main`.</li>
                <li>Use the published repo URL as the bootstrap source when needed.</li>
              </ol>
            </div>
          </section>
        )}

        {activeTab === 'support' && (
          <section className="panel-grid">
            <SupportPanel
              bundles={supportBundles}
              downloadResult={supportDownload}
              busy={busy}
              onCreate={() => runAction('Create support bundle', createSupportBundle)}
              onRefresh={() => runAction('Refresh support bundles', refreshSupportBundles)}
              onDownload={(bundle) => runAction('Download support bundle', () => downloadSupportBundle(bundle))}
              onOpenRemoteLogs={() => runAction('Open Remote-Logs', openRemoteLogs)}
            />
            <RunConsole
              runs={runs}
              selectedRunId={selectedRunId}
              log={selectedRunLog}
              onRefreshLog={refreshRunLog}
              onClear={() =>
                runAction('Clear runs and logs', async () => {
                  await window.homelab.clearRunsAndLogs(profile, secret);
                  setRuns([]);
                  setSelectedRunId(null);
                  setSelectedRunLog('');
                })
              }
            />
          </section>
        )}
      </main>
    </div>
  );
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function shortHash(hash?: string): string {
  if (!hash) return 'missing';
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}...${hash.slice(-8)}`;
}

function chiaMnemonicWordCount(value: string): number {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function SupportPanel({
  bundles,
  downloadResult,
  busy,
  onCreate,
  onRefresh,
  onDownload,
  onOpenRemoteLogs
}: {
  bundles: SupportBundle[];
  downloadResult: SupportBundleDownloadResult | null;
  busy: boolean;
  onCreate: () => void | Promise<unknown>;
  onRefresh: () => void | Promise<unknown>;
  onDownload: (bundle: SupportBundle) => void | Promise<unknown>;
  onOpenRemoteLogs: () => void | Promise<unknown>;
}): JSX.Element {
  return (
    <div className="section-panel support-panel">
      <div className="section-head">
        <div>
          <h2>Support Bundle</h2>
          <p>Logs, agent state, VM configs and hardware inventory.</p>
        </div>
        <div className="actions inline">
          <button disabled={busy} onClick={() => void onRefresh()}>
            <RotateCcw size={17} />
            Refresh
          </button>
          <button disabled={busy} onClick={() => void onOpenRemoteLogs()}>
            <FolderOpen size={17} />
            Open Remote-Logs
          </button>
          <button className="primary-action" disabled={busy} onClick={() => void onCreate()}>
            <LifeBuoy size={17} />
            Create Bundle
          </button>
        </div>
      </div>

      <div className="support-note">
        <strong>Remote locations</strong>
        <code>/opt/homelabv4/logs/*.log</code>
        <code>/root/homelabv4-support-*.tar.gz</code>
        <strong>Local archive</strong>
        <code>Documents\Homelabv4\Remote-Logs</code>
      </div>

      {downloadResult && (
        <div className="success-block">
          <strong>Downloaded</strong>
          <span>{downloadResult.localPath}</span>
          {downloadResult.summaryPath && (
            <>
              <strong>Summary</strong>
              <span>{downloadResult.summaryPath}</span>
            </>
          )}
        </div>
      )}

      <div className="support-list">
        {bundles.length === 0 && <p>No support bundles listed yet. Create one, then refresh.</p>}
        {bundles.map((bundle) => (
          <div className="support-row" key={bundle.path}>
            <div>
              <strong>{bundle.fileName}</strong>
              <span>{bundle.path}</span>
              <em>{formatBytes(bundle.sizeBytes)} â€¢ {new Date(bundle.modifiedAt).toLocaleString()}</em>
            </div>
            <button disabled={busy} onClick={() => void onDownload(bundle)}>
              <Download size={16} />
              Download
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function FullInstallPanel({
  completedWeight,
  completedStepCount,
  totalStepCount,
  isoReady,
  secretsReady,
  busy,
  activeRun,
  failedStep,
  runningStep,
  nextStep,
  stabilityGate,
  onStart,
  onQuickStart,
  onParallelStart,
  onRunStabilityGate,
  onRefresh,
  onReset
}: {
  completedWeight: number;
  completedStepCount: number;
  totalStepCount: number;
  isoReady: boolean;
  secretsReady: boolean;
  busy: boolean;
  activeRun: RunInfo | null;
  failedStep: GuidedStep | null;
  runningStep: GuidedStep | null;
  nextStep: GuidedStep | null;
  stabilityGate: StabilityGateStatus | null;
  onStart: () => void | Promise<unknown>;
  onQuickStart: () => void | Promise<unknown>;
  onParallelStart: () => void | Promise<unknown>;
  onRunStabilityGate: () => void | Promise<unknown>;
  onRefresh: () => void | Promise<unknown>;
  onReset: () => void | Promise<unknown>;
}): JSX.Element {
  const isRunning = Boolean(activeRun);
  const blocked = !isoReady;
  const statusLabel = failedStep ? 'Needs attention' : isRunning ? 'Running' : completedWeight >= 100 ? 'Complete' : 'Ready';
  const focusStep = failedStep ?? runningStep ?? nextStep;
  const canStart = !busy && !isRunning && !blocked;
  const parallelEligible = Boolean(stabilityGate?.parallelEligible);
  const gateLabel = stabilityGate
    ? parallelEligible
      ? `Parallel OK, max ${stabilityGate.maxParallel || 2}`
      : `Parallel blocked: ${(stabilityGate.reasons ?? [stabilityGate.cause]).join(', ')}`
    : 'Stability Gate not run';

  return (
    <div className="section-panel full-install-panel">
      <div className="section-head">
        <div>
          <h2>Full Homelab Install</h2>
          <p>{completedStepCount}/{totalStepCount || 0} steps, {completedWeight}% complete</p>
        </div>
        <div className="actions inline">
          <button disabled={busy} onClick={() => void onRefresh()}>
            <RotateCcw size={17} />
            Refresh
          </button>
          <button className="danger-action" disabled={busy} onClick={() => void onReset()}>
            <RotateCcw size={17} />
            Reset State
          </button>
          <button className="primary-action" disabled={!canStart} onClick={() => void onStart()}>
            <Play size={17} />
            {isRunning ? 'Running' : 'Start Full Install'}
          </button>
          <button className="primary-action" disabled={!canStart} onClick={() => void onQuickStart()}>
            <BadgeCheck size={17} />
            Hizli Kur
          </button>
          <button disabled={busy || isRunning} onClick={() => void onRunStabilityGate()}>
            <Activity size={17} />
            Stability Gate
          </button>
          <button className="primary-action" disabled={!canStart || !parallelEligible} onClick={() => void onParallelStart()}>
            <Play size={17} />
            Parallel Hizli Kur
          </button>
        </div>
      </div>

      <div className="progress-track large">
        <span style={{ width: `${completedWeight}%` }} />
      </div>

      <div className="install-metrics">
        <div>
          <span>Status</span>
          <strong>{statusLabel}</strong>
        </div>
        <div>
          <span>Current</span>
          <strong>{focusStep?.title ?? 'Waiting for manifest'}</strong>
        </div>
        <div>
          <span>Run</span>
          <strong>{activeRun?.title ?? 'No active run'}</strong>
        </div>
        <div>
          <span>Stability</span>
          <strong>{gateLabel}</strong>
        </div>
      </div>

      {blocked && (
        <div className="warning-block compact-warning">
          <strong>TrueNAS ISO is required</strong>
          <p>Select and upload the Bacmasters-NAS ISO before starting the full install.</p>
        </div>
      )}
      {!secretsReady && (
        <div className="warning-block compact-warning">
          <strong>Secrets are incomplete</strong>
          <p>Fill and upload the Secrets profile before a fresh full install.</p>
        </div>
      )}
      {failedStep && (
        <div className="warning-block compact-warning failed-warning">
          <strong>{failedStep.title} failed</strong>
          <p>{activeRun?.needsRepair ? `${activeRun.needsRepair.title}: ${activeRun.needsRepair.reason}` : 'The latest run log is shown in the Runs & Logs panel.'}</p>
        </div>
      )}
      {activeRun?.needsRepair && !failedStep && (
        <div className="warning-block compact-warning failed-warning">
          <strong>Needs repair</strong>
          <p>{activeRun.needsRepair.title}: {activeRun.needsRepair.reason}</p>
        </div>
      )}
    </div>
  );
}

function TrueNasIsoPanel({
  iso,
  secret,
  overrideWarnings,
  uploadProgress,
  uploadLog,
  uploadLogRef,
  busy,
  onSecretChange,
  onOverrideChange,
  onSelect,
  onUpload
}: {
  iso: TrueNasIsoSelection | null;
  secret: ConnectionSecret;
  overrideWarnings: boolean;
  uploadProgress: TrueNasIsoUploadProgressEvent | null;
  uploadLog: string;
  uploadLogRef: MutableRefObject<HTMLPreElement | null>;
  busy: boolean;
  onSecretChange: (secret: ConnectionSecret) => void;
  onOverrideChange: (enabled: boolean) => void;
  onSelect: () => void | Promise<unknown>;
  onUpload: () => void | Promise<unknown>;
}): JSX.Element {
  const hasWarnings = Boolean(iso?.warnings.length);
  const canUpload = Boolean(iso && secret.trueNasAdminPassword && (!hasWarnings || overrideWarnings));
  const status = iso?.uploaded ? 'Uploaded and SHA256 verified' : iso ? 'Selected on Windows' : 'No ISO selected';
  const defaults = [
    ['VM', '101 / truenas'],
    ['SSH', 'truenas_admin@192.168.50.101'],
    ['MAC', '02:23:14:00:01:01'],
    ['Boot', '64GB disk, 16GB RAM, 4 cores']
  ];

  return (
    <div className="section-panel truenas-iso-panel">
      <div className="section-head">
        <div>
          <h2>TrueNAS Auto ISO</h2>
          <p>{status}</p>
        </div>
        <div className="actions inline">
          <button disabled={busy} onClick={() => void onSelect()}>
            <HardDrive size={17} />
            Select ISO
          </button>
          <button disabled={busy || !canUpload} onClick={() => void onUpload()}>
            <Download size={17} />
            Upload
          </button>
        </div>
      </div>

      <div className="truenas-defaults">
        {defaults.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <div className="truenas-secret-row">
        <label>
          TrueNAS Admin Password
          <input
            type="password"
            value={secret.trueNasAdminPassword ?? ''}
            onChange={(event) => onSecretChange({ ...secret, trueNasAdminPassword: event.target.value })}
            placeholder="Must match the password embedded in the auto-install ISO"
          />
        </label>
        <div className="iso-status-badge">
          {iso?.uploaded ? <CheckCircle2 size={17} /> : <Box size={17} />}
          <span>{iso?.uploaded ? 'Ready for VM101 auto install' : 'Waiting for verified upload'}</span>
        </div>
      </div>

      {iso && (
        <div className="iso-detail-grid">
          <div>
            <span>File</span>
            <strong>{iso.fileName}</strong>
          </div>
          <div>
            <span>Size</span>
            <strong>{formatBytes(iso.sizeBytes)}</strong>
          </div>
          <div>
            <span>SHA256</span>
            <strong>{iso.sha256.slice(0, 12)}...{iso.sha256.slice(-10)}</strong>
          </div>
          <div>
            <span>Manifest</span>
            <strong>{iso.manifest ? `${iso.manifest.brand ?? 'Unknown'} ${iso.manifest.sourceVersion ?? ''}` : 'Missing'}</strong>
          </div>
        </div>
      )}

      {(uploadProgress || uploadLog) && (
        <div className="upload-progress-card">
          <div className="mini-head">
            <strong>{uploadProgress ? `${uploadProgress.percent}% - ${uploadProgress.stage}` : 'ISO upload log'}</strong>
            <span>
              {formatBytes(uploadProgress?.bytesUploaded ?? 0)} / {formatBytes(uploadProgress?.totalBytes ?? 0)}
            </span>
          </div>
          <div className="progress-track">
            <span style={{ width: `${uploadProgress?.percent ?? 0}%` }} />
          </div>
          <pre ref={uploadLogRef} className="terminal-output compact upload-log">
            {uploadLog || 'Upload log lines will appear here.'}
          </pre>
        </div>
      )}

      {hasWarnings && (
        <div className="warning-block">
          <strong>ISO warnings</strong>
          <ul>
            {iso?.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <label className="checkline">
            <input type="checkbox" checked={overrideWarnings} onChange={(event) => onOverrideChange(event.target.checked)} />
            <span>Allow manual override for this ISO</span>
          </label>
        </div>
      )}

      <div className="fallback-box">
        <strong>Manual fallback</strong>
        <ol>
          <li>Open Proxmox VM101 Console.</li>
          <li>Finish the Bacmasters-NAS / TrueNAS installer manually.</li>
          <li>Make sure SSH is enabled and `truenas_admin` uses the password saved here.</li>
          <li>Run `qm set 101 --delete ide2; qm set 101 --boot order=scsi0; qm start 101` on Proxmox.</li>
          <li>Return to Homelabv4 and run the TrueNAS guided step again.</li>
        </ol>
      </div>
    </div>
  );
}

function ChiaDeferredPanel({
  item,
  status,
  busy,
  onRun
}: {
  item: ScriptCatalogItem | null;
  status: ScriptState['status'];
  busy: boolean;
  onRun: () => void | Promise<unknown>;
}): JSX.Element {
  return (
    <div className="section-panel">
      <div className="section-head">
        <div>
          <h2>Chia Deferred Start</h2>
          <p>Full install prepares VM107, plot mounts and Chia config. DB copy and farmer start run only from this action.</p>
        </div>
        <button className="primary-action" disabled={busy || !item} onClick={() => void onRun()}>
          <Play size={17} />
          Copy Chia DB from tank & Start
        </button>
      </div>
      <div className="install-metrics">
        <div>
          <span>Status</span>
          <strong><span className={`state-dot inline-dot ${status}`} /> {status}</strong>
        </div>
        <div>
          <span>Source</span>
          <strong>/mnt/tank/chia-db</strong>
        </div>
        <div>
          <span>Target</span>
          <strong>VM107 chia-farmer</strong>
        </div>
      </div>
    </div>
  );
}

function AiPanel({
  status,
  selectedModels,
  busy,
  onRefresh,
  onRepairMount,
  onPullCreator,
  onPullDefault,
  onPullSelected,
  onUpdateInstalled,
  onToggleModel
}: {
  status: AiOllamaStatus | null;
  selectedModels: string[];
  busy: boolean;
  onRefresh: () => void | Promise<unknown>;
  onRepairMount: () => void | Promise<unknown>;
  onPullCreator: () => void | Promise<unknown>;
  onPullDefault: () => void | Promise<unknown>;
  onPullSelected: () => void | Promise<unknown>;
  onUpdateInstalled: () => void | Promise<unknown>;
  onToggleModel: (model: string, checked: boolean) => void;
}): JSX.Element {
  const catalog = status?.catalog ?? bundledAiCatalog;
  const installed = new Set(status?.installedModels ?? []);
  const selected = new Set(selectedModels);
  const creatorPack = catalog.packs.find((pack) => pack.id === 'bacmaster-ai-creator-full');
  const defaultPack = catalog.packs.find((pack) => pack.id === 'homelab-default');
  const gate = status?.stabilityGate;
  const parallelReasons = gate?.parallelEligible ? [] : gate?.reasons ?? [];
  const containerHealthy = Boolean(status?.ollamaApiOk && status?.ollamaContainerStatus.toLowerCase().includes('up'));
  const mountHealthy = Boolean(status?.mountOk && status?.mountWritable && status?.composeUsesTank);
  const gpuReady = Boolean(status?.gpu.renderD128);

  return (
    <div className="section-panel ai-panel">
      <div className="section-head">
        <div>
          <h2>BacmastersAI Ollama</h2>
          <p>VM106 tank mount, hb-ollama health, OpenWebUI and model library.</p>
        </div>
        <div className="actions inline">
          <button disabled={busy} onClick={() => void onRefresh()}>
            <RotateCcw size={17} />
            Check 20TB Tank Ollama Mount
          </button>
          <button disabled={busy} onClick={() => void onRepairMount()}>
            <HardDrive size={17} />
            Repair Tank Ollama Mount
          </button>
        </div>
      </div>

      {status?.error && (
        <div className="warning-block compact-warning failed-warning">
          <strong>AI status check failed</strong>
          <p>{status.error}</p>
        </div>
      )}

      <div className="ai-status-grid">
        <div>
          <span className={`state-dot ${status?.sshOk ? 'done' : 'failed'}`} />
          <strong>VM106 SSH</strong>
          <em>{status?.sshOk ? status.vmHost : 'not reachable'}</em>
        </div>
        <div>
          <span className={`state-dot ${status?.dockerOk ? 'done' : 'failed'}`} />
          <strong>Docker</strong>
          <em>{status?.dockerOk ? 'ready' : 'not ready'}</em>
        </div>
        <div>
          <span className={`state-dot ${containerHealthy ? 'done' : 'failed'}`} />
          <strong>hb-ollama</strong>
          <em>{status?.ollamaContainerStatus ?? 'unknown'}</em>
        </div>
        <div>
          <span className={`state-dot ${status?.openWebuiHttpOk ? 'done' : 'warn'}`} />
          <strong>OpenWebUI</strong>
          <em>{status?.openWebuiContainerStatus ?? 'unknown'}</em>
        </div>
        <div>
          <span className={`state-dot ${mountHealthy ? 'done' : 'failed'}`} />
          <strong>/mnt/ollama</strong>
          <em>{status?.mountSource || 'not mounted'}</em>
        </div>
        <div>
          <span className={`state-dot ${gpuReady ? 'done' : 'warn'}`} />
          <strong>Intel iGPU</strong>
          <em>{gpuReady ? 'GPU ready' : 'CPU fallback active'}</em>
        </div>
      </div>

      {parallelReasons.length > 0 && (
        <div className="warning-block compact-warning">
          <strong>Parallel Hizli Kur disabled</strong>
          <p>{parallelReasons.join(', ')}</p>
        </div>
      )}

      <div className="ai-detail-grid">
        <div>
          <span>Compose volume</span>
          <strong>{status?.composeVolume || 'not detected'}</strong>
        </div>
        <div>
          <span>Disk usage</span>
          <strong>{status?.disk ? status.disk.split('\n').slice(-1)[0] : 'not collected'}</strong>
        </div>
        <div>
          <span>Models</span>
          <strong>{status?.modelCount ?? 0} installed</strong>
        </div>
        <div>
          <span>Checked</span>
          <strong>{status?.checkedAt ? new Date(status.checkedAt).toLocaleString() : 'not yet'}</strong>
        </div>
      </div>

      {!gpuReady && (
        <div className="warning-block compact-warning">
          <strong>GPU repair needed</strong>
          <p>VM106 sees the Intel GPU path but /dev/dri/renderD128 is not ready. Run GPU passthrough repair; Ollama/Jellyfin/Immich can stay on CPU fallback until it is fixed.</p>
        </div>
      )}

      <div className="ai-model-actions">
        <button className="primary-action" disabled={busy} onClick={() => void onPullCreator()}>
          <Sparkles size={17} />
          Bacmaster's AI Creator Modullerini indir
        </button>
        <button disabled={busy} onClick={() => void onPullDefault()}>
          <Download size={17} />
          Homelab default pack
        </button>
        <button disabled={busy || selectedModels.length === 0} onClick={() => void onPullSelected()}>
          <Database size={17} />
          Pull selected
        </button>
        <button disabled={busy || (status?.modelCount ?? 0) === 0} onClick={() => void onUpdateInstalled()}>
          <RotateCcw size={17} />
          Update installed
        </button>
      </div>

      {creatorPack?.warning && (
        <div className="warning-block compact-warning">
          <strong>{creatorPack.title}</strong>
          <p>{creatorPack.warning}</p>
          <p>Missing: {(status?.missingCreatorModels ?? creatorPack.models).join(', ') || 'none'}</p>
        </div>
      )}

      <div className="model-list">
        <div className="mini-head">
          <strong>Model Library</strong>
          <span>Default: {defaultPack?.models.join(', ') ?? 'not registered'}</span>
        </div>
        {catalog.models.map((model) => {
          const isInstalled = installed.has(model.name);
          return (
            <label className="model-row" key={model.name}>
              <input type="checkbox" checked={selected.has(model.name)} onChange={(event) => onToggleModel(model.name, event.target.checked)} />
              <span className={`state-dot ${isInstalled ? 'done' : 'queued'}`} />
              <div>
                <strong>{model.name}</strong>
                <span>{model.family} / {model.sizeLabel} / {model.tags.join(', ')}</span>
              </div>
              <em>{isInstalled ? 'installed' : 'missing'}</em>
              <a href={model.sourceUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={14} />
              </a>
            </label>
          );
        })}
      </div>

      <div className="ai-log-grid">
        <div>
          <strong>Installed models</strong>
          <pre className="terminal-output ai-log">{(status?.installedModels ?? []).join('\n') || 'No installed models reported.'}</pre>
        </div>
        <div>
          <strong>hb-ollama log tail</strong>
          <pre className="terminal-output ai-log">{status?.containerLogsTail || 'No container log tail collected yet.'}</pre>
        </div>
      </div>
    </div>
  );
}

function VmsPanel({
  catalog,
  states,
  selections,
  busy,
  trueNasIsoUploaded,
  chiaGuiSetup,
  onToggleScript,
  onSelectRequiredChain,
  onClearSelection,
  onRunSelection,
  onConfigureChiaGui,
  onChiaDiagnoseStart
}: {
  catalog: ScriptCatalog;
  states: ScriptState[];
  selections: Record<number, string[]>;
  busy: boolean;
  trueNasIsoUploaded: boolean;
  chiaGuiSetup: ChiaWindowsGuiSetupResult | null;
  onToggleScript: (vmId: number, itemId: string, checked: boolean) => void;
  onSelectRequiredChain: (vmId: number) => void;
  onClearSelection: (vmId: number) => void;
  onRunSelection: (vm: VmDefinition) => void | Promise<unknown>;
  onConfigureChiaGui: () => void | Promise<unknown>;
  onChiaDiagnoseStart: () => void | Promise<unknown>;
}): JSX.Element {
  const stateById = new Map(states.map((state) => [state.id, state.status]));
  const itemById = new Map(catalog.items.map((item) => [item.id, item]));
  const itemsByVm = new Map<number, ScriptCatalogItem[]>();
  for (const vm of vmDefinitions) {
    itemsByVm.set(vm.id, []);
  }
  for (const item of catalog.items) {
    const vmId = inferVmId(item);
    if (!vmId || !itemsByVm.has(vmId)) continue;
    itemsByVm.get(vmId)?.push(item);
  }
  for (const [vmId, items] of itemsByVm) {
    itemsByVm.set(
      vmId,
      items.sort((left, right) => left.defaultOrder - right.defaultOrder || left.title.localeCompare(right.title))
    );
  }

  return (
    <div className="section-panel vms-panel">
      <div className="section-head">
        <div>
          <h2>VM Script Matrix</h2>
          <p>Select one VM task, automatically include its required chain, then run it as one ordered job.</p>
        </div>
      </div>

      <div className="vm-card-grid">
        {vmDefinitions.map((vm) => {
          const items = itemsByVm.get(vm.id) ?? [];
          const selected = selections[vm.id] ?? [];
          const selectedSet = new Set(selected);
          const selectedTitles = selected
            .map((itemId) => itemById.get(itemId))
            .filter((item): item is ScriptCatalogItem => Boolean(item))
            .sort((left, right) => left.defaultOrder - right.defaultOrder)
            .map((item) => item.title);
          const vmHasTrueNasRequirement = chainRequiresTrueNasIso(selected, catalog);

          return (
            <article className="vm-card" key={vm.id}>
              <div className="vm-card-head">
                <div>
                  <strong>{vm.title}</strong>
                  <span>{vm.ip}</span>
                </div>
                <em>{items.length} scripts</em>
              </div>
              <p>{vm.role}</p>

              {vm.id === 101 && !trueNasIsoUploaded && (
                <div className="warning-block compact-warning">
                  <strong>TrueNAS ISO required</strong>
                  <p>Upload Bacmasters-NAS ISO before running VM101 or TrueNAS Config.</p>
                </div>
              )}

              <div className="vm-script-list">
                {items.length === 0 && <span className="muted-line">No VM-specific scripts in catalog yet.</span>}
                {items.map((item) => {
                  const status = stateById.get(item.id) ?? 'pending';
                  return (
                    <label className="vm-script-row" key={item.id}>
                      <input
                        type="checkbox"
                        checked={selectedSet.has(item.id)}
                        onChange={(event) => onToggleScript(vm.id, item.id, event.target.checked)}
                      />
                      <span className={`state-dot ${status}`} />
                      <div>
                        <strong>{item.title}</strong>
                        <span>{item.component ?? item.phase ?? item.category}</span>
                      </div>
                    </label>
                  );
                })}
              </div>

              {selectedTitles.length > 0 && (
                <div className="selected-chain">
                  <strong>Selected chain</strong>
                  <span>{selectedTitles.join(' -> ')}</span>
                </div>
              )}

              {vm.id === 107 && (
                <div className="vm-special-actions">
                  <button disabled={busy} onClick={() => void onConfigureChiaGui()}>
                    <MonitorCog size={15} />
                    Configure Windows Chia GUI
                  </button>
                  <button disabled={busy} onClick={() => void onChiaDiagnoseStart()}>
                    <Play size={15} />
                    Start/Diagnose Chia services
                  </button>
                  {chiaGuiSetup && (
                    <div className="success-block compact-success">
                      <strong>Windows GUI</strong>
                      <span>{chiaGuiSetup.localConfigPath}</span>
                      <span>{chiaGuiSetup.remoteHost}:{chiaGuiSetup.daemonPort} {chiaGuiSetup.portOpen ? 'reachable' : 'configured, port not open yet'}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="actions small">
                <button disabled={busy || items.length === 0} onClick={() => onSelectRequiredChain(vm.id)}>
                  <ListChecks size={15} />
                  Select required chain
                </button>
                <button disabled={busy || selected.length === 0 || (vmHasTrueNasRequirement && !trueNasIsoUploaded)} onClick={() => void onRunSelection(vm)}>
                  <Play size={15} />
                  Run selected
                </button>
                <button disabled={busy || selected.length === 0} onClick={() => onClearSelection(vm.id)}>
                  <RotateCcw size={15} />
                  Clear selection
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function ScriptCenter({
  catalog,
  states,
  category,
  search,
  busy,
  onCategoryChange,
  onSearchChange,
  onRefresh,
  onRunItem,
  onRunGroup
}: {
  catalog: ScriptCatalog;
  states: ScriptState[];
  category: ScriptCategoryFilter;
  search: string;
  busy: boolean;
  onCategoryChange: (category: ScriptCategoryFilter) => void;
  onSearchChange: (search: string) => void;
  onRefresh: () => void | Promise<unknown>;
  onRunItem: (item: ScriptCatalogItem) => void | Promise<unknown>;
  onRunGroup: (group: ScriptCatalogGroup) => void | Promise<unknown>;
}): JSX.Element {
  const stateById = new Map(states.map((state) => [state.id, state]));
  const categories: ScriptCategoryFilter[] = ['all', 'install', 'vm', 'service', 'config', 'branding', 'health', 'repair', 'maintenance', 'support', 'additional'];
  const normalizedSearch = search.trim().toLowerCase();
  const filteredItems = catalog.items
    .filter((item) => category === 'all' || item.category === category)
    .filter((item) => {
      if (!normalizedSearch) return true;
      const haystack = [item.title, item.description, item.target, item.category, ...(item.tags ?? [])].join(' ').toLowerCase();
      return haystack.includes(normalizedSearch);
    })
    .sort((a, b) => a.defaultOrder - b.defaultOrder || a.title.localeCompare(b.title));
  const showGroups = category === 'all' && !normalizedSearch;
  const categoryCounts = new Map<ScriptCategoryFilter, number>(categories.map((entry) => [entry, entry === 'all' ? catalog.items.length : 0]));
  for (const item of catalog.items) {
    categoryCounts.set(item.category, (categoryCounts.get(item.category) ?? 0) + 1);
  }

  return (
    <div className="section-panel script-center">
      <div className="section-head">
        <div>
          <h2>Script Center</h2>
          <p>{catalog.items.length} scripts, {catalog.groups.length} run groups</p>
        </div>
        <button onClick={() => void onRefresh()}>
          <RotateCcw size={17} />
          Refresh
        </button>
      </div>

      <div className="script-toolbar">
        <input value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Search VM106, Jellyfin, branding, repair..." />
        <div className="category-tabs">
          {categories.map((entry) => (
            <button key={entry} className={category === entry ? 'active' : ''} onClick={() => onCategoryChange(entry)}>
              {entry}
              <span>{categoryCounts.get(entry) ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {showGroups && (
        <div className="script-groups">
          {catalog.groups.map((group) => (
            <div className="script-group-row" key={group.id}>
              <div>
                <strong>{group.title}</strong>
                <span>{group.description}</span>
              </div>
              <em className={`risk ${group.riskLevel}`}>{group.riskLevel}</em>
              <button disabled={busy} onClick={() => void onRunGroup(group)}>
                <Play size={15} />
                Run Group
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="script-list">
        {filteredItems.length === 0 && <p>No scripts match the current filter.</p>}
        {filteredItems.map((item) => {
          const status = stateById.get(item.id)?.status ?? 'pending';
          return (
            <div className="script-row" key={item.id}>
              <span className={`state-dot ${status}`} />
              <div className="script-main">
                <strong>{item.title}</strong>
                <span>{item.description}</span>
                <code>{item.target}</code>
              </div>
              <div className="script-meta">
                <em>{item.category}</em>
                <em className={`risk ${item.riskLevel}`}>{item.riskLevel}</em>
                <em>{item.implementation}</em>
              </div>
              <button disabled={busy} onClick={() => void onRunItem(item)}>
                <Play size={15} />
                Run
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GithubPackagesPanel({
  owner,
  token,
  tokenSaved,
  repos,
  selectedRepo,
  packageFile,
  repoName,
  branch,
  repoDescription,
  repoPrivate,
  replaceContents,
  publishResult,
  busy,
  onOwnerChange,
  onTokenChange,
  onRepoNameChange,
  onBranchChange,
  onRepoDescriptionChange,
  onRepoPrivateChange,
  onReplaceContentsChange,
  onSaveSettings,
  onScan,
  onSelectRepo,
  onSelectPackage,
  onPublish
}: {
  owner: string;
  token: string;
  tokenSaved: boolean;
  repos: GithubRepoVersion[];
  selectedRepo: GithubRepoVersion | null;
  packageFile: GithubPackageSelection | null;
  repoName: string;
  branch: string;
  repoDescription: string;
  repoPrivate: boolean;
  replaceContents: boolean;
  publishResult: GithubRepoPublishResult | null;
  busy: boolean;
  onOwnerChange: (owner: string) => void;
  onTokenChange: (token: string) => void;
  onRepoNameChange: (name: string) => void;
  onBranchChange: (branch: string) => void;
  onRepoDescriptionChange: (description: string) => void;
  onRepoPrivateChange: (isPrivate: boolean) => void;
  onReplaceContentsChange: (replace: boolean) => void;
  onSaveSettings: () => void | Promise<unknown>;
  onScan: () => void | Promise<unknown>;
  onSelectRepo: (repo: GithubRepoVersion) => void;
  onSelectPackage: () => void | Promise<unknown>;
  onPublish: () => void | Promise<unknown>;
}): JSX.Element {
  const canPublish = Boolean(packageFile && packageFile.fileName.toLowerCase().endsWith('.zip') && repoName.trim() && branch.trim() && (token || tokenSaved));

  return (
    <div className="section-panel github-packages">
      <div className="section-head">
        <div>
          <h2>GitHub Packages</h2>
          <p>Create version repos and commit Homelab ZIP contents.</p>
        </div>
        <div className="actions inline">
          <button disabled={busy} onClick={() => void onScan()}>
            <Github size={17} />
            Scan Versions
          </button>
        </div>
      </div>

      <div className="github-settings">
        <label>
          GitHub Owner
          <input value={owner} onChange={(event) => onOwnerChange(event.target.value)} placeholder="bacproxmox" />
        </label>
        <label>
          Token
          <input
            type="password"
            value={token}
            onChange={(event) => onTokenChange(event.target.value)}
            placeholder={tokenSaved ? 'Token saved in Windows protected storage' : 'GitHub PAT with repo creation and contents write'}
          />
        </label>
        <button disabled={busy} onClick={() => void onSaveSettings()}>
          <ShieldCheck size={17} />
          Save
        </button>
      </div>

      <div className="github-layout">
        <div className="github-version-list">
          <div className="mini-head">
            <strong>Detected Versions</strong>
            <span>{repos.length} repos</span>
          </div>
          {repos.length === 0 && <p>Scan `github.com/{owner}/homelabv*` to list available versions.</p>}
          {repos.map((repo) => (
            <button key={repo.fullName} className={selectedRepo?.fullName === repo.fullName ? 'active' : ''} onClick={() => onSelectRepo(repo)}>
              <div>
                <strong>{repo.versionLabel}</strong>
                <span>{repo.fullName}</span>
              </div>
              <em>{repo.private ? 'private' : 'public'}</em>
            </button>
          ))}
        </div>

        <div className="github-publish-card">
          <div className="mini-head">
            <strong>Repository Source Publish</strong>
            {selectedRepo && (
              <a href={selectedRepo.htmlUrl}>
                <ExternalLink size={14} />
                Selected repo
              </a>
            )}
          </div>

          <div className="form-grid">
            <label>
              Repository Name
              <input value={repoName} onChange={(event) => onRepoNameChange(event.target.value)} placeholder="homelabv4.2" />
            </label>
            <label>
              Branch
              <input value={branch} onChange={(event) => onBranchChange(event.target.value)} placeholder="main" />
            </label>
            <label className="span-2">
              Description
              <input value={repoDescription} onChange={(event) => onRepoDescriptionChange(event.target.value)} />
            </label>
          </div>

          <div className="github-checks">
            <label className="checkline">
              <input type="checkbox" checked={repoPrivate} onChange={(event) => onRepoPrivateChange(event.target.checked)} />
              <span>Keep/create repository as private</span>
            </label>
            <label className="checkline">
              <input type="checkbox" checked={replaceContents} onChange={(event) => onReplaceContentsChange(event.target.checked)} />
              <span>Replace repository contents with ZIP contents</span>
            </label>
          </div>

          <div className="package-file-card">
            <div>
              <Package size={20} />
              <div>
                <strong>{packageFile?.fileName ?? 'No package selected'}</strong>
                <span>{packageFile ? `${formatBytes(packageFile.sizeBytes)} / ${packageFile.sha256.slice(0, 12)}...${packageFile.sha256.slice(-10)}` : 'ZIP package with repository source files'}</span>
              </div>
            </div>
            <button disabled={busy} onClick={() => void onSelectPackage()}>
              <Package size={15} />
              Select Package
            </button>
          </div>

          {packageFile?.warnings.length ? (
            <div className="warning-block">
              <strong>Package warnings</strong>
              <ul>
                {packageFile.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="actions">
            <button disabled={busy || !canPublish} onClick={() => void onPublish()}>
              <Upload size={17} />
              Create / Update Repo
            </button>
          </div>

          {publishResult && (
            <div className="upload-result">
              <CheckCircle2 size={18} />
              <div>
                <strong>{publishResult.repoFullName} {publishResult.createdRepo ? 'created' : 'updated'}</strong>
                <span>{publishResult.uploadedFiles} files / {formatBytes(publishResult.totalBytes)} / {publishResult.private ? 'private' : 'public'} / {publishResult.commitSha.slice(0, 12)}</span>
                <a href={publishResult.commitUrl}>
                  <ExternalLink size={14} />
                  Open commit
                </a>
              </div>
            </div>
          )}

          {publishResult?.warnings.length ? (
            <div className="warning-block">
              <strong>Publish warnings</strong>
              <ul>
                {publishResult.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SecretsPanel({
  secrets,
  uploadResult,
  busy,
  onChange,
  onSave,
  onUpload
}: {
  secrets: HomelabSecretsProfile | null;
  uploadResult: HomelabSecretsUploadResult | null;
  busy: boolean;
  onChange: (secrets: HomelabSecretsProfile) => void;
  onSave: () => void | Promise<unknown>;
  onUpload: () => void | Promise<unknown>;
}): JSX.Element {
  if (!secrets) {
    return <PlaceholderPanel icon={KeyRound} title="Secrets Vault" text="Loading saved Homelab secrets profile." />;
  }

  function updateSection<K extends keyof HomelabSecretsProfile>(section: K, patch: Partial<HomelabSecretsProfile[K]>): void {
    if (!secrets) return;
    onChange({
      ...secrets,
      [section]: {
        ...(secrets[section] as Record<string, unknown>),
        ...patch
      }
    } as HomelabSecretsProfile);
  }

  const mnemonicWords = chiaMnemonicWordCount(secrets.chia.mnemonic);
  const requiredComplete = [
    secrets.users.bacmasterPass,
    secrets.users.tulumbaPass,
    secrets.users.mediaPass,
    secrets.users.backupPass,
    secrets.users.atlonPass,
    secrets.users.elifezelPass,
    secrets.truenas.adminPassword
  ].every((value) => value.trim());
  const chiaReady = mnemonicWords === 24;

  return (
    <section className="section-panel secrets-panel">
      <div className="section-head">
        <div>
          <h2>Secrets Vault</h2>
          <p>Generate v3-compatible env files and sync them to `/root/homelab-secrets`.</p>
        </div>
        <div className="actions inline">
          <button disabled={busy} onClick={() => void onSave()}>
            <ShieldCheck size={17} />
            Save to Windows
          </button>
          <button className="primary-action" disabled={busy || !requiredComplete} onClick={() => void onUpload()}>
            <Upload size={17} />
            Upload to Proxmox
          </button>
        </div>
      </div>

      <div className="secret-status-grid">
        <div>
          <span className={`state-dot ${requiredComplete ? 'done' : 'failed'}`} />
          <div>
            <strong>Core env</strong>
            <span>{requiredComplete ? 'users.env ready' : 'missing required passwords'}</span>
          </div>
        </div>
        <div>
          <span className={`state-dot ${chiaReady ? 'done' : 'warn'}`} />
          <div>
            <strong>Chia mnemonic</strong>
            <span>{mnemonicWords}/24 words</span>
          </div>
        </div>
        <div>
          <span className={`state-dot ${uploadResult?.ok ? 'done' : 'queued'}`} />
          <div>
            <strong>Remote sync</strong>
            <span>{uploadResult?.ok ? `${uploadResult.files.length} files uploaded` : 'not uploaded this session'}</span>
          </div>
        </div>
      </div>

      <div className="secrets-layout">
        <div className="secret-card">
          <h3>Core Users</h3>
          <div className="form-grid">
            <label>
              Bacmaster Password
              <input
                type="password"
                value={secrets.users.bacmasterPass}
                onChange={(event) => updateSection('users', { bacmasterPass: event.target.value })}
              />
            </label>
            <label>
              Tulumba Password
              <input
                type="password"
                value={secrets.users.tulumbaPass}
                onChange={(event) => updateSection('users', { tulumbaPass: event.target.value })}
              />
            </label>
            <label>
              Media Password
              <input
                type="password"
                value={secrets.users.mediaPass}
                onChange={(event) => updateSection('users', { mediaPass: event.target.value })}
              />
            </label>
            <label>
              Backup Password
              <input
                type="password"
                value={secrets.users.backupPass}
                onChange={(event) => updateSection('users', { backupPass: event.target.value })}
              />
            </label>
            <label>
              Jellyfin atlon Password
              <input
                type="password"
                value={secrets.users.atlonPass}
                onChange={(event) => updateSection('users', { atlonPass: event.target.value })}
              />
            </label>
            <label>
              Jellyfin elifezel Password
              <input
                type="password"
                value={secrets.users.elifezelPass}
                onChange={(event) => updateSection('users', { elifezelPass: event.target.value })}
              />
            </label>
            <label>
              Immich Admin Email
              <input value={secrets.users.immichAdminEmail} onChange={(event) => updateSection('users', { immichAdminEmail: event.target.value })} />
            </label>
            <label>
              Immich Second Email
              <input
                value={secrets.users.immichSecondUserEmail}
                onChange={(event) => updateSection('users', { immichSecondUserEmail: event.target.value })}
              />
            </label>
            <label className="span-2">
              OpenWebUI Admin Email
              <input
                value={secrets.users.openWebuiAdminEmail}
                onChange={(event) => updateSection('users', { openWebuiAdminEmail: event.target.value })}
              />
            </label>
          </div>
        </div>

        <div className="secret-card">
          <h3>TrueNAS</h3>
          <div className="form-grid">
            <label className="span-2">
              truenas_admin Password
              <input
                type="password"
                value={secrets.truenas.adminPassword}
                onChange={(event) => updateSection('truenas', { adminPassword: event.target.value })}
              />
            </label>
            <label>
              Host
              <input value={secrets.truenas.host} onChange={(event) => updateSection('truenas', { host: event.target.value })} />
            </label>
            <label>
              Gateway
              <input value={secrets.truenas.gateway} onChange={(event) => updateSection('truenas', { gateway: event.target.value })} />
            </label>
            <label>
              DNS 1
              <input value={secrets.truenas.dns1} onChange={(event) => updateSection('truenas', { dns1: event.target.value })} />
            </label>
            <label>
              DNS 3
              <input value={secrets.truenas.dns3} onChange={(event) => updateSection('truenas', { dns3: event.target.value })} />
            </label>
          </div>
        </div>

        <div className="secret-card span-2">
          <h3>Chia</h3>
          <div className="form-grid">
            <label className="span-2">
              24-word Mnemonic
              <textarea
                value={secrets.chia.mnemonic}
                onChange={(event) => updateSection('chia', { mnemonic: event.target.value })}
                rows={4}
                spellCheck={false}
              />
            </label>
            <label>
              Key Label
              <input value={secrets.chia.keyLabel} onChange={(event) => updateSection('chia', { keyLabel: event.target.value })} />
            </label>
            <label>
              DB Mode
              <select
                value={secrets.chia.dbBootstrapMode}
                onChange={(event) => updateSection('chia', { dbBootstrapMode: event.target.value as HomelabSecretsProfile['chia']['dbBootstrapMode'] })}
              >
                <option value="official_torrent">official_torrent</option>
                <option value="fresh">fresh</option>
                <option value="url">url</option>
                <option value="manual">manual</option>
              </select>
            </label>
            <label className="span-2">
              DB Download URL
              <input value={secrets.chia.dbDownloadUrl} onChange={(event) => updateSection('chia', { dbDownloadUrl: event.target.value })} />
            </label>
            <label>
              DB Cache NFS
              <input value={secrets.chia.dbCacheNfs} onChange={(event) => updateSection('chia', { dbCacheNfs: event.target.value })} />
            </label>
            <label>
              Expected Plot Disks
              <input value={secrets.chia.expectedPlotDisks} onChange={(event) => updateSection('chia', { expectedPlotDisks: event.target.value })} />
            </label>
          </div>
        </div>

        <div className="secret-card">
          <h3>SMTP</h3>
          <div className="form-grid">
            <label>
              SMTP From
              <input value={secrets.smtp.from} onChange={(event) => updateSection('smtp', { from: event.target.value })} />
            </label>
            <label>
              SMTP Host
              <input value={secrets.smtp.host} onChange={(event) => updateSection('smtp', { host: event.target.value })} />
            </label>
            <label>
              Nextcloud App Password
              <input
                type="password"
                value={secrets.smtp.zohoNextcloudAppPass}
                onChange={(event) => updateSection('smtp', { zohoNextcloudAppPass: event.target.value })}
              />
            </label>
            <label>
              Immich App Password
              <input
                type="password"
                value={secrets.smtp.zohoImmichAppPass}
                onChange={(event) => updateSection('smtp', { zohoImmichAppPass: event.target.value })}
              />
            </label>
            <label>
              Seerr App Password
              <input
                type="password"
                value={secrets.smtp.zohoSeerrAppPass}
                onChange={(event) => updateSection('smtp', { zohoSeerrAppPass: event.target.value })}
              />
            </label>
            <label>
              Uptime Kuma App Password
              <input
                type="password"
                value={secrets.smtp.zohoUptimeKumaAppPass}
                onChange={(event) => updateSection('smtp', { zohoUptimeKumaAppPass: event.target.value })}
              />
            </label>
            <label className="span-2">
              TrueNAS App Password
              <input
                type="password"
                value={secrets.smtp.zohoTruenasAppPass}
                onChange={(event) => updateSection('smtp', { zohoTruenasAppPass: event.target.value })}
              />
            </label>
          </div>
        </div>

        <div className="secret-card">
          <h3>Google & AI</h3>
          <div className="form-grid">
            <label className="span-2">
              Google Client ID
              <input value={secrets.google.clientId} onChange={(event) => updateSection('google', { clientId: event.target.value })} />
            </label>
            <label className="span-2">
              Google Client Secret
              <input
                type="password"
                value={secrets.google.clientSecret}
                onChange={(event) => updateSection('google', { clientSecret: event.target.value })}
              />
            </label>
            <label className="span-2">
              Nextcloud Allowed Domains
              <input
                value={secrets.google.nextcloudRegistrationAllowedDomains}
                onChange={(event) => updateSection('google', { nextcloudRegistrationAllowedDomains: event.target.value })}
              />
            </label>
            <label className="checkline span-2">
              <input
                type="checkbox"
                checked={secrets.google.nextcloudRegistrationEnabled}
                onChange={(event) => updateSection('google', { nextcloudRegistrationEnabled: event.target.checked })}
              />
              <span>Nextcloud registration enabled</span>
            </label>
            <label className="checkline span-2">
              <input
                type="checkbox"
                checked={secrets.ollama.pullModels}
                onChange={(event) => updateSection('ollama', { pullModels: event.target.checked })}
              />
              <span>Pull Ollama models during install</span>
            </label>
            <label className="span-2">
              Ollama Models
              <input value={secrets.ollama.models} onChange={(event) => updateSection('ollama', { models: event.target.value })} />
            </label>
          </div>
        </div>

        <div className="secret-card span-2">
          <h3>Global Defaults</h3>
          <div className="form-grid">
            <label>
              Domain
              <input value={secrets.global.domain} onChange={(event) => updateSection('global', { domain: event.target.value })} />
            </label>
            <label>
              Timezone
              <input value={secrets.global.timezone} onChange={(event) => updateSection('global', { timezone: event.target.value })} />
            </label>
            <label>
              VM Storage
              <input value={secrets.global.vmStorage} onChange={(event) => updateSection('global', { vmStorage: event.target.value })} />
            </label>
            <label>
              Media/Chia Storage
              <input
                value={secrets.global.mediaVmStorage}
                onChange={(event) =>
                  updateSection('global', {
                    mediaVmStorage: event.target.value,
                    chiaVmStorage: event.target.value
                  })
                }
              />
            </label>
            <label>
              Cloudflare Tunnel
              <input value={secrets.cloudflare.tunnelName} onChange={(event) => updateSection('cloudflare', { tunnelName: event.target.value })} />
            </label>
            <label>
              LAN DNS
              <input value={secrets.global.lanDns} onChange={(event) => updateSection('global', { lanDns: event.target.value })} />
            </label>
          </div>
        </div>
      </div>

      {uploadResult && (
        <div className="success-block">
          <strong>Uploaded to Proxmox</strong>
          <span>{uploadResult.uploadedAt}</span>
          <div className="secret-file-list">
            {uploadResult.files.map((file) => (
              <code key={file.path}>{file.path}</code>
            ))}
          </div>
        </div>
      )}

      {uploadResult?.warnings.length ? (
        <div className="warning-block">
          <strong>Secrets warnings</strong>
          <ul>
            {uploadResult.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function PlaceholderPanel({ icon: Icon, title, text }: { icon: typeof Cloud; title: string; text: string }): JSX.Element {
  return (
    <section className="section-panel empty-state">
      <Icon size={42} />
      <h2>{title}</h2>
      <p>{text}</p>
    </section>
  );
}

function ActionPanel({
  icon: Icon,
  title,
  text,
  actionLabel,
  onAction
}: {
  icon: typeof MonitorCog;
  title: string;
  text: string;
  actionLabel: string;
  onAction: () => void;
}): JSX.Element {
  return (
    <section className="section-panel empty-state">
      <Icon size={42} />
      <h2>{title}</h2>
      <p>{text}</p>
      <button onClick={onAction}>
        <Play size={17} />
        {actionLabel}
      </button>
    </section>
  );
}

function RunConsole({
  runs,
  selectedRunId,
  log,
  onRefreshLog,
  onClear
}: {
  runs: RunInfo[];
  selectedRunId: string | null;
  log: string;
  onRefreshLog: (runId: string) => Promise<void>;
  onClear: () => void | Promise<unknown>;
}): JSX.Element {
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const element = logRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [log, selectedRunId]);

  return (
    <div className="section-panel">
      <div className="section-head">
        <div>
          <h2>Runs & Logs</h2>
          <p>{runs.length ? `${runs.length} recorded runs` : 'No runs yet'}</p>
        </div>
        <div className="actions inline">
          <button className="danger-action" disabled={runs.length === 0} onClick={() => void onClear()}>
            <RotateCcw size={17} />
            Clear
          </button>
          {selectedRunId && (
            <button onClick={() => void onRefreshLog(selectedRunId)}>
              <RotateCcw size={17} />
              Refresh Log
            </button>
          )}
        </div>
      </div>
      <div className="run-list">
        {runs.length === 0 && <p>No runs yet.</p>}
        {runs.slice(0, 8).map((run) => (
          <button key={run.id} className={selectedRunId === run.id ? 'active' : ''} onClick={() => void onRefreshLog(run.id)}>
            <span className={`state-dot ${run.status}`} />
            <div>
              <strong>{run.title || run.target}</strong>
              <span>{run.status}</span>
            </div>
          </button>
        ))}
      </div>
      <pre ref={logRef} className="terminal-output log">{log || (selectedRunId ? 'Waiting for first log output from the selected run...' : 'Select a run to read its log.')}</pre>
    </div>
  );
}

export default App;
