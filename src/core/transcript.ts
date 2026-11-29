export type Role = 'user' | 'coach';
export type Source = 'voice' | 'text';
export interface Entry {
  id: string;
  role: Role;
  source: Source;
  text: string;
  final: boolean;
  /** v0.2: detail shown in the chat (math, code, drafts), not spoken. */
  markdown?: string;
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

  /** Attaches chat-only detail to the open entry of that role (opening an empty one if needed). */
  setMarkdown(role: Role, markdown: string): void {
    if (!this.openEntry(role)) this.list = [...this.list, { id: crypto.randomUUID(), role, source: 'text', text: '', final: false }];
    const open = this.openEntry(role)!;
    this.replace(open.id, { ...open, markdown });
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
      .map((e) => ({ e, text: [e.text.trim(), e.markdown?.trim()].filter(Boolean).join('\n') }))
      .filter(({ e, text }) => e.final && text !== '')
      .slice(-maxEntries)
      .map(({ e, text }) => ({ role: e.role === 'coach' ? 'model' : 'user', text }));
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private openEntry(role: Role): Entry | undefined {
    return this.list.findLast((e) => e.role === role && !e.final);
  }

  private replace(id: string, next: Entry): void {
    this.list = this.list.map((e) => (e.id === id ? next : e));
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
