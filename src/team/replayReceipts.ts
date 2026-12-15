// One signed command per delivery attempt. A lost answer must not enqueue a
// second replay. An intentional second tap gets a different request id.
export class ReplayReceipts<T> {
  private readonly entries = new Map<string, { at: number; answer: Promise<T> }>();

  deliver(id: string | undefined, send: () => Promise<T>, now = Date.now()): Promise<T> {
    if (!id || id.length > 100) return send();
    for (const [key, item] of this.entries) {
      if (now - item.at > 180_000) this.entries.delete(key);
    }
    const previous = this.entries.get(id);
    if (previous) return previous.answer;
    const answer = send();
    if (this.entries.size >= 256) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(id, { at: now, answer });
    return answer;
  }
}
