import { randomBytes } from "node:crypto";

export interface IssuedPairingTicket {
  ticket: string;
  connectionId: string;
  nodeName: string;
  pairingToken: string;
  expiresAt: string;
  expiresAtMs: number;
}

export const PAIRING_TICKET_TTL_MS = 60_000;
const MAX_ACTIVE_TICKETS = 64;

/**
 * Short-lived, single-use in-memory ticket store for zero-copy 1-click pairing
 * between the authenticated Dashboard and the local TrendPublish Companion extension.
 */
export class PairingTicketStore {
  private readonly tickets = new Map<string, IssuedPairingTicket>();

  issue(
    input: {
      connectionId: string;
      nodeName: string;
      pairingToken: string;
    },
    ttlMs = PAIRING_TICKET_TTL_MS,
    nowMs = Date.now(),
  ): IssuedPairingTicket {
    this.pruneExpired(nowMs);
    if (this.tickets.size >= MAX_ACTIVE_TICKETS) {
      const oldestKey = this.tickets.keys().next().value;
      if (oldestKey) this.tickets.delete(oldestKey);
    }
    const ticket = `tp_pair_${randomBytes(24).toString("hex")}`;
    const expiresAtMs = nowMs + ttlMs;
    const record: IssuedPairingTicket = {
      ticket,
      connectionId: input.connectionId,
      nodeName: input.nodeName,
      pairingToken: input.pairingToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
    };
    this.tickets.set(ticket, record);
    return record;
  }

  /** Atomically validates and consumes a ticket so it can never be replayed. */
  consume(ticket: string, nowMs = Date.now()): IssuedPairingTicket | null {
    this.pruneExpired(nowMs);
    const normalized = ticket.trim();
    if (!normalized) return null;
    const record = this.tickets.get(normalized);
    if (!record) return null;
    this.tickets.delete(normalized);
    if (record.expiresAtMs <= nowMs) return null;
    return record;
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, record] of this.tickets) {
      if (record.expiresAtMs <= nowMs) {
        this.tickets.delete(key);
      }
    }
  }
}

export const defaultPairingTicketStore = new PairingTicketStore();

export function generatePairingToken(): string {
  return `tp_ext_${randomBytes(24).toString("hex")}`;
}
