import { WorkItem, WorkItemStatus, RCA } from '../types';
import { logger } from '../observability/logger';

/**
 * State Pattern: Each WorkItemStatus is a State with allowed transitions.
 * The StateContext enforces valid transitions and applies side effects.
 */
interface State {
  name: WorkItemStatus;
  allowedTransitions(): WorkItemStatus[];
  onEnter(item: WorkItem): WorkItem;
}

class OpenState implements State {
  name: WorkItemStatus = 'OPEN';
  allowedTransitions(): WorkItemStatus[] { return ['INVESTIGATING']; }
  onEnter(item: WorkItem): WorkItem {
    return { ...item, status: 'OPEN', updatedAt: new Date() };
  }
}

class InvestigatingState implements State {
  name: WorkItemStatus = 'INVESTIGATING';
  allowedTransitions(): WorkItemStatus[] { return ['RESOLVED', 'OPEN']; }
  onEnter(item: WorkItem): WorkItem {
    return { ...item, status: 'INVESTIGATING', updatedAt: new Date() };
  }
}

class ResolvedState implements State {
  name: WorkItemStatus = 'RESOLVED';
  allowedTransitions(): WorkItemStatus[] { return ['CLOSED', 'INVESTIGATING']; }
  onEnter(item: WorkItem): WorkItem {
    return { ...item, status: 'RESOLVED', resolvedAt: new Date(), updatedAt: new Date() };
  }
}

class ClosedState implements State {
  name: WorkItemStatus = 'CLOSED';
  allowedTransitions(): WorkItemStatus[] { return []; }
  onEnter(item: WorkItem): WorkItem {
    return { ...item, status: 'CLOSED', closedAt: new Date(), updatedAt: new Date() };
  }
}

const states: Record<WorkItemStatus, State> = {
  OPEN: new OpenState(),
  INVESTIGATING: new InvestigatingState(),
  RESOLVED: new ResolvedState(),
  CLOSED: new ClosedState(),
};

export class WorkItemStateContext {
  constructor(private item: WorkItem) {}

  transition(target: WorkItemStatus, rca?: RCA): WorkItem {
    const current = states[this.item.status];
    if (!current.allowedTransitions().includes(target)) {
      throw new Error(
        `Invalid transition: ${this.item.status} → ${target}. Allowed: ${current.allowedTransitions().join(', ')}`
      );
    }
    if (target === 'CLOSED') {
      this.validateRCAForClose(rca);
      const mttrMinutes = this.computeMTTR(rca!);
      this.item = { ...this.item, rca: { ...rca!, mttrMinutes } };
    }
    this.item = states[target].onEnter(this.item);
    logger.info(`WorkItem ${this.item.id} transitioned to ${target}`);
    return this.item;
  }

  private validateRCAForClose(rca?: RCA): void {
    if (!rca) throw new Error('RCA is required to close a work item');
    if (!rca.incidentStart) throw new Error('RCA must have incidentStart');
    if (!rca.incidentEnd) throw new Error('RCA must have incidentEnd');
    if (!rca.rootCauseCategory) throw new Error('RCA must have rootCauseCategory');
    if (!rca.fixApplied || rca.fixApplied.trim().length < 10)
      throw new Error('RCA fixApplied must be at least 10 characters');
    if (!rca.preventionSteps || rca.preventionSteps.trim().length < 10)
      throw new Error('RCA preventionSteps must be at least 10 characters');
    if (new Date(rca.incidentEnd) <= new Date(rca.incidentStart))
      throw new Error('RCA incidentEnd must be after incidentStart');
  }

  private computeMTTR(rca: RCA): number {
    const start = new Date(rca.incidentStart).getTime();
    const end = new Date(rca.incidentEnd).getTime();
    return Math.round((end - start) / 60_000);
  }

  getItem(): WorkItem { return this.item; }
}
