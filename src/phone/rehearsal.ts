import { PhoneError, PhoneService, type PhoneSessionStore } from './service.ts';
import { readSession } from './session.ts';
import type { PhoneSession } from './types.ts';

const STORAGE_PREFIX = 'vakya.phone-rehearsal.v1:';

type RehearsalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Reading sessionStorage can throw when a browser blocks site data. */
function tabStorage(): RehearsalStorage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * One typed rehearsal per handover, kept in this tab. The text in memory is the
 * working copy; tab storage only lets a reload continue the same session.
 */
export class RehearsalStore implements PhoneSessionStore {
  private payload: string | null = null;
  private kept = false;
  private readonly key: string;

  constructor(
    handoverId: string,
    private readonly storage: RehearsalStorage | null,
  ) {
    this.key = STORAGE_PREFIX + handoverId;
    try {
      const saved = storage?.getItem(this.key);
      if (!saved) return;
      const session = readSession(JSON.parse(saved));
      if (session.mode !== 'rehearsal' || session.state.id !== handoverId) return;
      this.payload = JSON.stringify(session);
      this.kept = true;
    } catch {
      // Unreadable saved data is ignored. The person starts a new session instead.
    }
  }

  /** False when a reload would lose the current session. */
  get survivesReload(): boolean {
    return this.kept;
  }

  create(session: PhoneSession): string {
    this.write(session);
    return '';
  }

  get(id: string): PhoneSession | undefined {
    const session = this.payload ? (JSON.parse(this.payload) as PhoneSession) : undefined;
    return session?.id === id ? session : undefined;
  }

  save(session: PhoneSession): void {
    if (!this.get(session.id))
      throw new PhoneError(404, 'This rehearsal is no longer open. Start a new session.');
    this.write(session);
  }

  clear(): void {
    this.payload = null;
    this.forgetSaved();
  }

  private write(session: PhoneSession): void {
    this.payload = JSON.stringify(session);
    try {
      this.storage?.setItem(this.key, this.payload);
      this.kept = !!this.storage;
    } catch {
      // Never let a reload bring back an older check than the one on screen.
      this.forgetSaved();
    }
  }

  private forgetSaved(): void {
    this.kept = false;
    try {
      this.storage?.removeItem(this.key);
    } catch {
      /* Nothing is kept. */
    }
  }
}

/** Typed rehearsal with the server's own checks and prompts, and no network requests. */
export class Rehearsal extends PhoneService<RehearsalStore> {
  constructor(handoverId: string, storage: RehearsalStorage | null = tabStorage()) {
    super(new RehearsalStore(handoverId, storage));
  }
}
