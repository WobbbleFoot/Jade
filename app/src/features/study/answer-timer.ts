/**
 * Measures how long the user looks at a card before answering (`CardAnswer.millisecondsTaken`).
 * Time while the window is hidden doesn't count (P11.04). Pure: callers pass the clock.
 */
export class AnswerTimer {
  private accumulated = 0;
  private since: number | null = null;
  private hidden = false;
  private running = false;

  start(now: number): void {
    this.accumulated = 0;
    this.running = true;
    this.since = this.hidden ? null : now;
  }

  setHidden(hidden: boolean, now: number): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (!this.running) return;
    if (hidden && this.since !== null) {
      this.accumulated += now - this.since;
      this.since = null;
    } else if (!hidden) {
      this.since = now;
    }
  }

  elapsed(now: number): number {
    return this.accumulated + (this.since === null ? 0 : Math.max(0, now - this.since));
  }
}
