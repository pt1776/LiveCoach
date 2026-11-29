export type Role = 'user' | 'coach';
export type Source = 'voice' | 'text';
export interface Entry {
  id: string;
  role: Role;
  source: Source;
  text: string;
  final: boolean;
}
export interface HistoryTurn {
  role: 'user' | 'model';
  text: string;
}

/** The single chat history shared by spoken and typed turns. */
export class Transcript {
  private list: Entry[] = [];
  private listeners = new Set<() => void>();

  entries(): readonly Entry[] {
    return this.list;
  }

  appendPartial(role: Role, source: Source, chunk: string): void {
    const open = this.openEntry(role);
    if (open) {
      this.replace(open.id, { ...open, text: open.text + chunk });
    } else {
      this.list = [...this.list, { id: crypto.randomUUID(), role, source, text: chunk, final: false }];
    }
    this.emit();
  }

  finalize(role: Role): void {
    const open = this.openEntry(role);
    if (!open) return;
    this.replace(open.id, { ...open, final: true });
    this.emit();
  }

  addFinal(role: Role, source: Source, text: string): void {
    this.list = [...this.list, { id: crypto.randomUUID(), role, source, text, final: true }];
    this.emit();
  }

  toHistory(maxEntries = 20): HistoryTurn[] {
    return this.list
      .filter((e) => e.final && e.text.trim() !== '')
      .slice(-maxEntries)
      .map((e) => ({ role: e.role === 'coach' ? 'model' : 'user', text: e.text }));
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private openEntry(role: Role): Entry | undefined {
    for (let i = this.list.length - 1; i >= 0; i--) {
      if (this.list[i].role === role && !this.list[i].final) return this.list[i];
    }
    return undefined;
  }

  private replace(id: string, next: Entry): void {
    this.list = this.list.map((e) => (e.id === id ? next : e));
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
