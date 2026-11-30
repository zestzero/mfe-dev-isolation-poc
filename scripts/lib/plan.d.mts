export interface ConfigApp {
  id: string;
  federationName: string;
  role: "host" | "remote";
  offset: number;
  exposes?: string;
  template: string;
  githubUrl: string;
  node: string;
}

export interface WorkspaceConfig {
  basePort: number;
  portStride: number;
  httpPort: number;
  httpsPort: number;
  domainSuffix: string;
  caddyVersion: string;
  caddyImage: string;
  apps: ConfigApp[];
  features: { name: string; index: number }[];
}

export interface PlannedApp {
  id: string;
  federationName: string;
  role: "host" | "remote";
  offset: number;
  exposes: string | null;
  template: string;
  githubUrl: string;
  node: string;
  image: string;
  port: number;
  domain: string;
  origin: string;
  remoteEntryUrl: string;
}

export interface PlannedFeature {
  name: string;
  index: number;
  apps: PlannedApp[];
  byId: Record<string, PlannedApp>;
  host: PlannedApp;
  remotes: PlannedApp[];
}

export function repoRoot(): string;
export function loadConfig(root?: string): WorkspaceConfig;
export function validateConfig(config: WorkspaceConfig): void;
export function remoteEnvKey(appId: string): string;
export function featurePlan(config: WorkspaceConfig): PlannedFeature[];
export function envText(config: WorkspaceConfig, feature: PlannedFeature, app: PlannedApp): string;
export function worktreeDir(root: string, featureName: string): string;
export function appDir(root: string, featureName: string, appId: string): string;
export function saveConfig(root: string, config: WorkspaceConfig): void;
