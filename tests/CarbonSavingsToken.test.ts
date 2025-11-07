import { describe, it, expect, beforeEach } from "vitest";
import { Cl, uintCV, someCV, bufferCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_INSUFFICIENT_BALANCE = 101;
const ERR_INVALID_AMOUNT = 102;
const ERR_TOKEN_LOCKED = 103;
const ERR_MINT_NOT_ALLOWED = 104;
const ERR_MAX_SUPPLY_EXCEEDED = 107;
const ERR_INVALID_RECIPIENT = 108;

const MAX_SUPPLY = 100000000000000n;

interface TokenLock {
  amount: bigint;
  "locked-until": bigint;
}

class CarbonSavingsTokenMock {
  state = {
    balances: new Map<string, bigint>(),
    totalSupply: 0n,
    totalMinted: 0n,
    tokenAdmin: "ST1ADMIN",
    mintAllowed: true,
    burnAllowed: true,
    approvedMinters: new Set<string>(),
    approvedBurners: new Set<string>(),
    tokenLocks: new Map<string, TokenLock>(),
  };
  blockHeight = 1000;
  caller = "ST1USER";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      balances: new Map([["ST1ADMIN", 0n]]),
      totalSupply: 0n,
      totalMinted: 0n,
      tokenAdmin: "ST1ADMIN",
      mintAllowed: true,
      burnAllowed: true,
      approvedMinters: new Set(),
      approvedBurners: new Set(),
      tokenLocks: new Map(),
    };
    this.blockHeight = 1000;
    this.caller = "ST1USER";
  }

  getBalance(account: string): bigint {
    return this.state.balances.get(account) ?? 0n;
  }

  getTotalSupply(): bigint {
    return this.state.totalSupply;
  }

  transfer(
    amount: bigint,
    sender: string,
    recipient: string,
    memo: Buffer | null
  ): { ok: boolean; value: any } {
    if (this.caller !== sender) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (this.getBalance(sender) < amount)
      return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    if (sender === recipient)
      return { ok: false, value: ERR_INVALID_RECIPIENT };

    const senderLock = this.state.tokenLocks.get(sender);
    if (senderLock && this.blockHeight < senderLock["locked-until"])
      return { ok: false, value: ERR_TOKEN_LOCKED };
    const recipientLock = this.state.tokenLocks.get(recipient);
    if (recipientLock && this.blockHeight < recipientLock["locked-until"])
      return { ok: false, value: ERR_TOKEN_LOCKED };

    this.state.balances.set(sender, this.getBalance(sender) - amount);
    this.state.balances.set(recipient, this.getBalance(recipient) + amount);
    return { ok: true, value: Cl.bool(true) };
  }

  mint(amount: bigint, recipient: string): { ok: boolean; value: any } {
    const isAdmin = this.caller === this.state.tokenAdmin;
    const isApproved = this.state.approvedMinters.has(this.caller);
    if (!this.state.mintAllowed || !(isAdmin || isApproved))
      return { ok: false, value: ERR_MINT_NOT_ALLOWED };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (this.caller === recipient)
      return { ok: false, value: ERR_INVALID_RECIPIENT };

    const newTotal = this.state.totalSupply + amount;
    if (newTotal > MAX_SUPPLY)
      return { ok: false, value: ERR_MAX_SUPPLY_EXCEEDED };

    this.state.balances.set(recipient, this.getBalance(recipient) + amount);
    this.state.totalSupply = newTotal;
    this.state.totalMinted += amount;
    return { ok: true, value: Cl.bool(true) };
  }

  burn(amount: bigint, sender: string): { ok: boolean; value: any } {
    const isAdmin = this.caller === this.state.tokenAdmin;
    const isApproved = this.state.approvedBurners.has(this.caller);
    if (!this.state.burnAllowed || !(isAdmin || isApproved))
      return { ok: false, value: 105 };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (this.caller !== sender) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.getBalance(sender) < amount)
      return { ok: false, value: ERR_INSUFFICIENT_BALANCE };

    const lock = this.state.tokenLocks.get(sender);
    if (lock && this.blockHeight < lock["locked-until"])
      return { ok: false, value: ERR_TOKEN_LOCKED };

    this.state.balances.set(sender, this.getBalance(sender) - amount);
    this.state.totalSupply -= amount;
    return { ok: true, value: Cl.bool(true) };
  }

  lockTokens(
    amount: bigint,
    durationBlocks: bigint
  ): { ok: boolean; value: any } {
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (this.getBalance(this.caller) < amount)
      return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    if (durationBlocks <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };

    const current = this.state.tokenLocks.get(this.caller) ?? {
      amount: 0n,
      "locked-until": 0n,
    };
    this.state.tokenLocks.set(this.caller, {
      amount: current.amount + amount,
      "locked-until": this.blockHeight + Number(durationBlocks),
    });
    return { ok: true, value: Cl.bool(true) };
  }

  unlockTokens(): { ok: boolean; value: any } {
    const lock = this.state.tokenLocks.get(this.caller);
    if (!lock) return { ok: false, value: ERR_TOKEN_LOCKED };
    if (this.blockHeight < lock["locked-until"])
      return { ok: false, value: ERR_TOKEN_LOCKED };

    this.state.tokenLocks.delete(this.caller);
    return { ok: true, value: Cl.bool(true) };
  }

  setAdmin(newAdmin: string): { ok: boolean; value: any } {
    if (this.caller !== this.state.tokenAdmin)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.tokenAdmin = newAdmin;
    return { ok: true, value: Cl.bool(true) };
  }

  approveMinter(
    minter: string,
    approved: boolean
  ): { ok: boolean; value: any } {
    if (this.caller !== this.state.tokenAdmin)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (approved) this.state.approvedMinters.add(minter);
    else this.state.approvedMinters.delete(minter);
    return { ok: true, value: Cl.bool(true) };
  }
}

describe("CarbonSavingsToken", () => {
  let token: CarbonSavingsTokenMock;

  beforeEach(() => {
    token = new CarbonSavingsTokenMock();
    token.reset();
    token.caller = "ST1ADMIN";
  });

  it("mints tokens successfully by admin", () => {
    const result = token.mint(1000000n, "ST1USER");
    expect(result.ok).toBe(true);
    expect(token.getBalance("ST1USER")).toBe(1000000n);
    expect(token.getTotalSupply()).toBe(1000000n);
  });

  it("rejects mint by non-approved", () => {
    token.caller = "ST2HACKER";
    const result = token.mint(1000n, "ST1USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MINT_NOT_ALLOWED);
  });

  it("approves and uses minter", () => {
    token.approveMinter("ST1MINTER", true);
    token.caller = "ST1MINTER";
    const result = token.mint(500000n, "ST1USER");
    expect(result.ok).toBe(true);
    expect(token.getBalance("ST1USER")).toBe(500000n);
  });

  it("enforces max supply", () => {
    token.state.totalSupply = MAX_SUPPLY - 500n;
    const result = token.mint(1000n, "ST1USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_SUPPLY_EXCEEDED);
  });

  it("transfers tokens correctly", () => {
    token.mint(2000000n, "ST1USER");
    token.caller = "ST1USER";
    const result = token.transfer(500000n, "ST1USER", "ST2USER", null);
    expect(result.ok).toBe(true);
    expect(token.getBalance("ST2USER")).toBe(500000n);
    expect(token.getBalance("ST1USER")).toBe(1500000n);
  });

  it("locks and blocks transfer", () => {
    token.mint(1000000n, "ST1USER");
    token.caller = "ST1USER";
    token.lockTokens(500000n, 100n);
    const result = token.transfer(600000n, "ST1USER", "ST2USER", null);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_TOKEN_LOCKED);
  });

  it("unlocks after duration", () => {
    token.mint(1000000n, "ST1USER");
    token.caller = "ST1USER";
    token.lockTokens(500000n, 10n);
    token.blockHeight += 15;
    token.unlockTokens();
    const result = token.transfer(500000n, "ST1USER", "ST2USER", null);
    expect(result.ok).toBe(true);
  });

  it("changes admin", () => {
    token.setAdmin("ST2NEWADMIN");
    expect(token.state.tokenAdmin).toBe("ST2NEWADMIN");
  });
});
