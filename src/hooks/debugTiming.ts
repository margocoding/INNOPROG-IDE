type Stage = 'ticket' | 'socket' | 'admission' | 'sandbox' | 'spawn' | 'first_output';
type Outcome = 'startup' | 'failed' | 'busy' | 'cancelled' | 'finished';
type Sample = { event: Stage | Outcome | 'retry' | 'waiting' | 'slow_command'; durationMs: number };

const elapsed = (since: number) => Math.min(120000, Math.max(0, Math.round(performance.now() - since)));

function report(events: Sample[]) {
  // Best effort only. Never pass the ticket, command, source, output or page URL.
  if (typeof fetch !== 'function') return;
  void fetch('/debug-diagnostics', {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, events }),
  }).catch(() => {});
}

export function startDebugTiming() {
  const started = performance.now();
  let last = started;
  let done = false;
  let command: number | undefined;
  let slowReports = 0;
  const samples: Sample[] = [];
  const watchdog = window.setTimeout(() => {
    report([...samples, { event: 'waiting', durationMs: elapsed(started) }]);
  }, 5000);

  function mark(event: Stage | 'retry') {
    if (done || samples.some(s => s.event === event)) return;
    samples.push({ event, durationMs: elapsed(last) });
    if (event !== 'retry') last = performance.now();
  }
  function finish(event: Outcome) {
    if (command !== undefined) {
      const durationMs = elapsed(command);
      command = undefined;
      if (event !== 'cancelled' && durationMs >= 3000 && slowReports < 3) {
        slowReports++;
        report([{ event: 'slow_command', durationMs }]);
      }
    }
    if (done) return;
    window.clearTimeout(watchdog);
    done = true;
    report([...samples, { event, durationMs: elapsed(started) }]);
  }
  return {
    mark, finish,
    sent() { if (done) command = performance.now(); },
    output() {
      if (done && command === undefined) return;
      mark('first_output');
      finish('startup');
    },
  };
}
