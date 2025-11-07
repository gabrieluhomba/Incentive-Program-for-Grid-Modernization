import { describe, it, expect, beforeEach } from "vitest";
import {
  Cl,
  stringUtf8CV,
  uintCV,
  listCV,
  someCV,
  noneCV,
} from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_PROJECT_EXISTS = 101;
const ERR_PROJECT_NOT_FOUND = 102;
const ERR_INVALID_STATUS = 103;
const ERR_INVALID_SAVINGS = 104;
const ERR_INVALID_BUDGET = 106;
const ERR_MAX_PROJECTS = 108;
const ERR_UPDATE_NOT_ALLOWED = 109;

interface Project {
  title: string;
  description: string;
  "expected-savings": bigint;
  "budget-required": bigint;
  "timeline-months": bigint;
  location: string;
  proposer: string;
  status: string;
  "created-at": bigint;
  "updated-at": bigint;
  "verification-count": bigint;
}

class ProjectRegistryMock {
  state = {
    nextProjectId: 0n,
    maxProjects: 1000n,
    admin: "ST1ADMIN",
    projects: new Map<bigint, Project>(),
    projectsByProposer: new Map<string, bigint[]>(),
  };
  blockHeight = 1000;
  caller = "ST1PROPOSER";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextProjectId: 0n,
      maxProjects: 1000n,
      admin: "ST1ADMIN",
      projects: new Map(),
      projectsByProposer: new Map(),
    };
    this.blockHeight = 1000;
    this.caller = "ST1PROPOSER";
  }

  setAdmin(newAdmin: string): { ok: boolean; value: any } {
    if (this.caller !== this.state.admin)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.admin = newAdmin;
    return { ok: true, value: Cl.bool(true) };
  }

  setMaxProjects(newMax: bigint): { ok: boolean; value: any } {
    if (this.caller !== this.state.admin)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newMax <= 0n) return { ok: false, value: ERR_INVALID_BUDGET };
    this.state.maxProjects = newMax;
    return { ok: true, value: Cl.bool(true) };
  }

  registerProject(
    title: string,
    description: string,
    expectedSavings: bigint,
    budgetRequired: bigint,
    timelineMonths: bigint,
    location: string
  ): { ok: boolean; value: any } {
    const id = this.state.nextProjectId;
    if (id >= this.state.maxProjects)
      return { ok: false, value: ERR_MAX_PROJECTS };
    if (!title || title.length > 200) return { ok: false, value: 113 };
    if (description.length > 1000) return { ok: false, value: 113 };
    if (expectedSavings < 10n) return { ok: false, value: ERR_INVALID_SAVINGS };
    if (budgetRequired < 1000000n)
      return { ok: false, value: ERR_INVALID_BUDGET };
    if (timelineMonths < 1n || timelineMonths > 60n)
      return { ok: false, value: 105 };
    if (!location || location.length > 200) return { ok: false, value: 107 };

    const project: Project = {
      title,
      description,
      "expected-savings": expectedSavings,
      "budget-required": budgetRequired,
      "timeline-months": timelineMonths,
      location,
      proposer: this.caller,
      status: "pending",
      "created-at": BigInt(this.blockHeight),
      "updated-at": BigInt(this.blockHeight),
      "verification-count": 0n,
    };

    this.state.projects.set(id, project);
    const list = this.state.projectsByProposer.get(this.caller) || [];
    if (list.length >= 200) return { ok: false, value: ERR_MAX_PROJECTS };
    this.state.projectsByProposer.set(this.caller, [...list, id]);
    this.state.nextProjectId += 1n;

    return { ok: true, value: Cl.uint(id) };
  }

  updateProjectStatus(
    projectId: bigint,
    newStatus: string
  ): { ok: boolean; value: any } {
    const project = this.state.projects.get(projectId);
    if (!project) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (this.caller !== this.state.admin && this.caller !== project.proposer)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    const valid = [
      "pending",
      "approved",
      "implementing",
      "completed",
      "rejected",
    ].includes(newStatus);
    if (!valid) return { ok: false, value: ERR_INVALID_STATUS };
    if (project.status === "completed" || project.status === "rejected")
      return { ok: false, value: ERR_UPDATE_NOT_ALLOWED };

    this.state.projects.set(projectId, {
      ...project,
      status: newStatus,
      "updated-at": BigInt(this.blockHeight),
    });
    return { ok: true, value: Cl.bool(true) };
  }

  updateProjectDetails(
    projectId: bigint,
    title: string,
    description: string,
    expectedSavings: bigint,
    budgetRequired: bigint,
    timelineMonths: bigint,
    location: string
  ): { ok: boolean; value: any } {
    const project = this.state.projects.get(projectId);
    if (!project) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (this.caller !== project.proposer)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (project.status !== "pending")
      return { ok: false, value: ERR_UPDATE_NOT_ALLOWED };
    if (!title || title.length > 200) return { ok: false, value: 113 };
    if (description.length > 1000) return { ok: false, value: 113 };
    if (expectedSavings < 10n) return { ok: false, value: ERR_INVALID_SAVINGS };
    if (budgetRequired < 1000000n)
      return { ok: false, value: ERR_INVALID_BUDGET };
    if (timelineMonths < 1n || timelineMonths > 60n)
      return { ok: false, value: 105 };
    if (!location || location.length > 200) return { ok: false, value: 107 };

    this.state.projects.set(projectId, {
      ...project,
      title,
      description,
      "expected-savings": expectedSavings,
      "budget-required": budgetRequired,
      "timeline-months": timelineMonths,
      location,
      "updated-at": BigInt(this.blockHeight),
    });
    return { ok: true, value: Cl.bool(true) };
  }

  incrementVerificationCount(projectId: bigint): { ok: boolean; value: any } {
    const project = this.state.projects.get(projectId);
    if (!project) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (project.status !== "completed")
      return { ok: false, value: ERR_INVALID_STATUS };

    this.state.projects.set(projectId, {
      ...project,
      "verification-count": project["verification-count"] + 1n,
      "updated-at": BigInt(this.blockHeight),
    });
    return { ok: true, value: Cl.bool(true) };
  }

  getProject(projectId: bigint): Project | null {
    return this.state.projects.get(projectId) ?? null;
  }

  getProjectsByProposer(proposer: string): bigint[] | null {
    return this.state.projectsByProposer.get(proposer) ?? null;
  }

  getProjectCount(): { ok: boolean; value: bigint } {
    return { ok: true, value: this.state.nextProjectId };
  }
}

describe("ProjectRegistry", () => {
  let contract: ProjectRegistryMock;

  beforeEach(() => {
    contract = new ProjectRegistryMock();
    contract.reset();
    contract.caller = "ST1PROPOSER";
  });

  it("registers project successfully", () => {
    const result = contract.registerProject(
      "Smart Grid Upgrade",
      "Install sensors and AI optimization",
      500n,
      5000000n,
      12n,
      "Austin, Texas"
    );
    expect(result.ok).toBe(true);
    expect(result.value).toEqual(Cl.uint(0));
    const project = contract.getProject(0n);
    expect(project?.title).toBe("Smart Grid Upgrade");
    expect(project?.status).toBe("pending");
    expect(project?.["expected-savings"]).toBe(500n);
  });

  it("rejects savings below minimum", () => {
    const result = contract.registerProject(
      "Test",
      "Desc",
      5n,
      1000000n,
      6n,
      "City"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_SAVINGS);
  });

  it("rejects budget below threshold", () => {
    const result = contract.registerProject(
      "Test",
      "Desc",
      100n,
      500000n,
      6n,
      "City"
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_BUDGET);
  });

  it("enforces max projects limit", () => {
    contract.state.maxProjects = 1n;
    contract.registerProject("P1", "D", 100n, 1000000n, 6n, "L");
    const result = contract.registerProject("P2", "D", 100n, 1000000n, 6n, "L");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_PROJECTS);
  });

  it("updates status by admin", () => {
    contract.registerProject("P", "D", 100n, 1000000n, 6n, "L");
    contract.caller = "ST1ADMIN";
    const result = contract.updateProjectStatus(0n, "approved");
    expect(result.ok).toBe(true);
    expect(contract.getProject(0n)?.status).toBe("approved");
  });

  it("updates status by proposer", () => {
    contract.registerProject("P", "D", 100n, 1000000n, 6n, "L");
    const result = contract.updateProjectStatus(0n, "implementing");
    expect(result.ok).toBe(true);
    expect(contract.getProject(0n)?.status).toBe("implementing");
  });

  it("rejects status update after completion", () => {
    contract.registerProject("P", "D", 100n, 1000000n, 6n, "L");
    contract.caller = "ST1ADMIN";
    contract.updateProjectStatus(0n, "completed");
    const result = contract.updateProjectStatus(0n, "approved");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_UPDATE_NOT_ALLOWED);
  });

  it("tracks projects by proposer", () => {
    contract.registerProject("P1", "D", 100n, 1000000n, 6n, "L");
    contract.registerProject("P2", "D", 200n, 2000000n, 12n, "L");
    const list = contract.getProjectsByProposer("ST1PROPOSER");
    expect(list).toEqual([0n, 1n]);
  });

  it("increments verification count only when completed", () => {
    contract.registerProject("P", "D", 100n, 1000000n, 6n, "L");
    contract.caller = "ST1ADMIN";
    contract.updateProjectStatus(0n, "completed");
    contract.caller = "ST1VERIFIER";
    const result = contract.incrementVerificationCount(0n);
    expect(result.ok).toBe(true);
    expect(contract.getProject(0n)?.["verification-count"]).toBe(1n);
  });

  it("rejects verification count increment if not completed", () => {
    contract.registerProject("P", "D", 100n, 1000000n, 6n, "L");
    const result = contract.incrementVerificationCount(0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_STATUS);
  });

  it("changes admin successfully", () => {
    contract.caller = "ST1ADMIN";
    const result = contract.setAdmin("ST2NEWADMIN");
    expect(result.ok).toBe(true);
    expect(contract.state.admin).toBe("ST2NEWADMIN");
  });

  it("returns correct project count", () => {
    contract.registerProject("P1", "D", 100n, 1000000n, 6n, "L");
    contract.registerProject("P2", "D", 200n, 2000000n, 12n, "L");
    const result = contract.getProjectCount();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(2n);
  });
});
