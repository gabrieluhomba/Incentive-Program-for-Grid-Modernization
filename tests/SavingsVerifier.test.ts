import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  Cl,
  ClarityValue,
  uintCV,
  someCV,
  noneCV,
  bufferCV,
  stringAsciiCV,
} from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_PROJECT_NOT_FOUND = 101;
const ERR_ALREADY_VERIFIED = 102;
const ERR_INVALID_SAVINGS = 103;
const ERR_ORACLE_SIGNATURE = 104;
const ERR_VERIFIER_LOCKED = 105;
const ERR_INSUFFICIENT_STAKE = 106;
const ERR_MIN_SAVINGS_THRESHOLD = 107;
const ERR_MAX_VERIFICATIONS = 109;

interface Verification {
  "expected-savings": bigint;
  "verified-savings": ClarityValue | null;
  "verification-count": bigint;
  "last-verified-at": ClarityValue | null;
  status: string;
  "oracle-stake": bigint;
  "locked-until": ClarityValue | null;
}

interface VerifierStake {
  amount: bigint;
  "locked-until": bigint;
}

class SavingsVerifierMock {
  state = {
    authorizedOracle: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM" as string,
    totalVerifiedSavings: 0n,
    verificationFee: 10000n,
    projectVerifications: new Map<string, Verification>(),
    verifierStake: new Map<string, VerifierStake>(),
    oracleHistory: new Map<
      string,
      { verifiedAt: number; savings: number; signatureHash: Buffer }
    >(),
    nonce: 0n,
  };
  blockHeight = 1000;
  caller = "ST1TEST";
  stxTransfers: Array<{ amount: bigint; from: string; to: string }> = [];
  tokenMints: Array<{ amount: bigint; to: string }> = [];
  tokenBurns: Array<{ amount: bigint; from: string }> = [];
  rewardDistributions: Array<{ projectId: number; savings: number }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      authorizedOracle: "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM",
      totalVerifiedSavings: 0n,
      verificationFee: 10000n,
      projectVerifications: new Map(),
      verifierStake: new Map(),
      oracleHistory: new Map(),
      nonce: 0n,
    };
    this.blockHeight = 1000;
    this.caller = "ST1TEST";
    this.stxTransfers = [];
    this.tokenMints = [];
    this.tokenBurns = [];
    this.rewardDistributions = [];
  }

  getProjectRegistry() {
    return {
      "get-project": (id: number) => ({
        ok: true,
        value: Cl.tuple({
          "expected-savings": Cl.uint(1000),
          status: Cl.stringAscii("active"),
        }),
      }),
    };
  }

  getCarbonSavingsToken() {
    return {
      mint: (amount: bigint, to: string) => {
        this.tokenMints.push({ amount, to });
        return { ok: true, value: Cl.bool(true) };
      },
      burn: (amount: bigint, from: string) => {
        this.tokenBurns.push({ amount, from });
        return { ok: true, value: Cl.bool(true) };
      },
    };
  }

  getRewardDistributor() {
    return {
      "distribute-project-rewards": (projectId: number, savings: number) => {
        this.rewardDistributions.push({ projectId, savings });
        return { ok: true, value: Cl.bool(true) };
      },
    };
  }

  getGovernanceDAO() {
    return { "get-admin": () => "ST1ADMIN" };
  }

  stakeAsVerifier(amount: bigint): { ok: boolean; value: any } {
    if (amount < 5000000n) return { ok: false, value: ERR_INSUFFICIENT_STAKE };
    const current = this.state.verifierStake.get(this.caller) ?? {
      amount: 0n,
      "locked-until": 0n,
    };
    this.stxTransfers.push({ amount, from: this.caller, to: this.caller });
    this.state.verifierStake.set(this.caller, {
      amount: current.amount + amount,
      "locked-until": current["locked-until"],
    });
    return { ok: true, value: Cl.bool(true) };
  }

  submitVerification(
    projectId: number,
    actualSavings: number,
    signature: Buffer
  ): { ok: boolean; value: any } {
    if (this.caller !== this.state.authorizedOracle)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    const stake = this.state.verifierStake.get(this.caller);
    if (!stake || stake.amount < 5000000n)
      return { ok: false, value: ERR_INSUFFICIENT_STAKE };
    if (stake["locked-until"] > this.blockHeight)
      return { ok: false, value: ERR_VERIFIER_LOCKED };

    const key = projectId.toString();
    const existing = this.state.projectVerifications.get(key);
    if (existing && existing["verified-savings"])
      return { ok: false, value: ERR_ALREADY_VERIFIED };
    if (actualSavings < 10)
      return { ok: false, value: ERR_MIN_SAVINGS_THRESHOLD };
    if (actualSavings > 1000) return { ok: false, value: ERR_INVALID_SAVINGS };
    if (existing && existing["verification-count"] >= 3n)
      return { ok: false, value: ERR_MAX_VERIFICATIONS };

    const newCount = (existing?.["verification-count"] ?? 0n) + 1n;
    this.state.projectVerifications.set(key, {
      "expected-savings": 1000n,
      "verified-savings": Cl.some(Cl.uint(actualSavings)),
      "verification-count": newCount,
      "last-verified-at": Cl.some(Cl.uint(this.blockHeight)),
      status: "verified",
      "oracle-stake": 5000000n,
      "locked-until": Cl.some(Cl.uint(this.blockHeight + 1440)),
    });

    this.state.totalVerifiedSavings += BigInt(actualSavings);
    this.state.verifierStake.set(this.caller, {
      amount: stake.amount,
      "locked-until": this.blockHeight + 1440,
    });

    this.tokenMints.push({
      amount: BigInt(actualSavings) * 1000n,
      to: this.caller,
    });
    this.rewardDistributions.push({ projectId, savings: actualSavings });

    return { ok: true, value: Cl.bool(true) };
  }

  challengeVerification(
    projectId: number,
    reason: string
  ): { ok: boolean; value: any } {
    const key = projectId.toString();
    const verification = this.state.projectVerifications.get(key);
    if (!verification || verification.status !== "verified")
      return { ok: false, value: 108 };
    if (!reason) return { ok: false, value: ERR_INVALID_SAVINGS };

    this.state.projectVerifications.set(key, {
      ...verification,
      status: "challenged",
    });
    return { ok: true, value: Cl.bool(true) };
  }

  resolveChallenge(
    projectId: number,
    uphold: boolean
  ): { ok: boolean; value: any } {
    if (this.caller !== "ST1ADMIN")
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    const key = projectId.toString();
    const verification = this.state.projectVerifications.get(key);
    if (!verification || verification.status !== "challenged")
      return { ok: false, value: 108 };

    if (uphold) {
      this.state.projectVerifications.set(key, {
        ...verification,
        status: "verified",
      });
    } else {
      const savings = verification["verified-savings"]
        ? Number(Cl.asUint(verification["verified-savings"]!))
        : 0;
      this.state.totalVerifiedSavings -= BigInt(savings);
      this.tokenBurns.push({
        amount: BigInt(savings) * 1000n,
        from: this.caller,
      });
      this.state.projectVerifications.set(key, {
        ...verification,
        "verified-savings": null,
        status: "rejected",
        "verification-count": verification["verification-count"] - 1n,
      });
    }
    return { ok: true, value: Cl.bool(true) };
  }

  getVerification(projectId: number): Verification | null {
    return this.state.projectVerifications.get(projectId.toString()) ?? null;
  }

  getTotalVerifiedSavings(): { ok: boolean; value: bigint } {
    return { ok: true, value: this.state.totalVerifiedSavings };
  }
}

describe("SavingsVerifier", () => {
  let contract: SavingsVerifierMock;

  beforeEach(() => {
    contract = new SavingsVerifierMock();
    contract.reset();
    contract.caller = contract.state.authorizedOracle;
  });

  it("stakes as verifier successfully", () => {
    const result = contract.stakeAsVerifier(6000000n);
    expect(result.ok).toBe(true);
    const stake = contract.state.verifierStake.get(contract.caller);
    expect(stake?.amount).toBe(6000000n);
    expect(contract.stxTransfers.length).toBe(1);
  });

  it("rejects stake below threshold", () => {
    const result = contract.stakeAsVerifier(1000000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INSUFFICIENT_STAKE);
  });

  it("rejects verification from unauthorized oracle", () => {
    contract.caller = "ST2FAKE";
    contract.stakeAsVerifier(5000000n);
    const result = contract.submitVerification(
      1,
      500,
      bufferCV(Buffer.alloc(65, 1))
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects savings below minimum", () => {
    contract.stakeAsVerifier(5000000n);
    const result = contract.submitVerification(
      1,
      5,
      bufferCV(Buffer.alloc(65, 1))
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MIN_SAVINGS_THRESHOLD);
  });

  it("rejects savings above expected", () => {
    contract.stakeAsVerifier(5000000n);
    const result = contract.submitVerification(
      1,
      2000,
      bufferCV(Buffer.alloc(65, 1))
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_SAVINGS);
  });

  it("locks verifier after submission", () => {
    contract.stakeAsVerifier(5000000n);
    contract.submitVerification(1, 500, bufferCV(Buffer.alloc(65, 1)));
    const stake = contract.state.verifierStake.get(contract.caller);
    expect(stake?.["locked-until"]).toBe(contract.blockHeight + 1440);
  });

  it("challenges verification successfully", () => {
    contract.stakeAsVerifier(5000000n);
    contract.submitVerification(1, 500, bufferCV(Buffer.alloc(65, 1)));
    contract.caller = "ST3CHALLENGER";
    const result = contract.challengeVerification(1, "Data mismatch");
    expect(result.ok).toBe(true);
    expect(contract.getVerification(1)?.status).toBe("challenged");
  });

  it("resolves challenge - uphold", () => {
    contract.stakeAsVerifier(5000000n);
    contract.submitVerification(1, 500, bufferCV(Buffer.alloc(65, 1)));
    contract.challengeVerification(1, "Test");
    contract.caller = "ST1ADMIN";
    const result = contract.resolveChallenge(1, true);
    expect(result.ok).toBe(true);
    expect(contract.getVerification(1)?.status).toBe("verified");
  });
});
