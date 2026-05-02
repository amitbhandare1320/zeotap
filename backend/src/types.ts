export type SignalSeverity = 'P0' | 'P1' | 'P2' | 'P3';
export type ComponentType = 'RDBMS' | 'NOSQL' | 'CACHE' | 'API' | 'MCP_HOST' | 'ASYNC_QUEUE';
export type WorkItemStatus = 'OPEN' | 'INVESTIGATING' | 'RESOLVED' | 'CLOSED';
export type RootCauseCategory =
  | 'INFRASTRUCTURE_FAILURE'
  | 'CODE_BUG'
  | 'CONFIGURATION_ERROR'
  | 'CAPACITY_ISSUE'
  | 'EXTERNAL_DEPENDENCY'
  | 'NETWORK_ISSUE'
  | 'SECURITY_INCIDENT'
  | 'UNKNOWN';

export interface Signal {
  id: string;
  componentId: string;
  componentType: ComponentType;
  severity: SignalSeverity;
  message: string;
  metadata: Record<string, unknown>;
  timestamp: Date;
  workItemId?: string;
}

export interface RCA {
  incidentStart: Date;
  incidentEnd: Date;
  rootCauseCategory: RootCauseCategory;
  fixApplied: string;
  preventionSteps: string;
  mttrMinutes?: number;
}

export interface WorkItem {
  id: string;
  componentId: string;
  componentType: ComponentType;
  severity: SignalSeverity;
  status: WorkItemStatus;
  signalCount: number;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt?: Date;
  closedAt?: Date;
  rca?: RCA;
  assignee?: string;
  title: string;
}

export interface DashboardState {
  totalOpen: number;
  totalInvestigating: number;
  totalResolved: number;
  totalClosed: number;
  p0Count: number;
  p1Count: number;
  recentWorkItems: WorkItem[];
  signalsPerSec: number;
  lastUpdated: Date;
}
