import { startDebugTiming } from './debugTiming';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';

export type ConsoleState = 'idle' | 'connecting' | 'starting' | 'compiling' | 'running' | 'stopping' | 'finished' | 'failed' | 'busy' | 'error' | 'detached';
export const CONSOLE_LANGUAGES = new Set(['py', 'cpp', 'java', 'js', 'bash', 'dart', 'go', 'rust', 'php']);

export type ConsoleOutputChunk = { text: string; stream: 'stdout' | 'stderr' };

const CONNECTION_TIMEOUT_MS = 15_000;
const MIN_READY_WINDOW_MS = 3_000;
// Browsers can queue a second upgrade to the same endpoint behind the first.
const FIRST_HANDSHAKE_TIMEOUT_MS = 2_500;
// The gateway issues a 30s ticket. Budget reuse from the request and leave
// time for the start frame to reach the gateway.
const TICKET_SEND_WINDOW_MS = 28_000;
// The room allows 30s for startup, including up to 2.5s for its start acknowledgement.
const SHARED_STARTUP_TIMEOUT_MS = 27_000;
// Local ticket acquisition may refresh credentials before making the request.
const LOCAL_TICKET_TIMEOUT_MS = 60_000;
const LOCAL_CONNECTION_STARTUP_TIMEOUT_MS = 30_000;

type ConsoleConnection = {
  socket: WebSocket;
  startSent: boolean;
  timeout?: number;
};

export function appendConsoleOutput(previous: ConsoleOutputChunk[], text: string, stream: 'stdout' | 'stderr'): ConsoleOutputChunk[] {
  if (!text) return previous;
  const chunks = previous.slice();
  let data = text;
  const last = chunks[chunks.length - 1];
  if (last?.stream === stream) {
    chunks[chunks.length - 1] = { stream, text: last.text + data };
  } else chunks.push({ stream, text: data });
  let excess = chunks.reduce((total, chunk) => total + chunk.text.length, 0) - 1048576;
  while (excess > 0 && chunks.length) {
    if (chunks[0].text.length <= excess) excess -= chunks.shift()!.text.length;
    else { chunks[0] = { ...chunks[0], text: chunks[0].text.slice(excess) }; excess = 0; }
  }
  return chunks.slice(-1024);
}

export function useConsoleExecution() {
  const [state, setState] = useState<ConsoleState>('idle');
  const [outputChunks, setOutputChunks] = useState<ConsoleOutputChunk[]>([]);
  const transcript = outputChunks.map(chunk => chunk.text).join('');
  const [message, setMessage] = useState('');
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  const connection = useRef<ConsoleConnection | null>(null);
  const pendingTicket = useRef<{ timeout: number; cancel: () => void }>();
  const debug = useRef<ReturnType<typeof startDebugTiming>>();
  const active = useRef(false);
  const generation = useRef(0);
  const deadline = useRef(0);
  const isRunning = ['connecting','starting','compiling','running','stopping'].includes(state);

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))), 250);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const send = useCallback((type: 'input' | 'eof' | 'interrupt' | 'stop', data?: string) => {
    const current = connection.current;
    if (!current?.startSent || current.socket.readyState !== WebSocket.OPEN) return false;
    if (type === 'input') debug.current?.sent();
    current.socket.send(JSON.stringify(data === undefined ? { type } : { type, data }));
    return true;
  }, []);

  const resetTransport = useCallback(() => {
    const ticketRequest = pendingTicket.current;
    pendingTicket.current = undefined;
    window.clearTimeout(ticketRequest?.timeout);
    ticketRequest?.cancel();
    const current = connection.current;
    connection.current = null;
    window.clearTimeout(current?.timeout);
    current?.socket.close();
  }, []);

  const stop = useCallback(() => {
    if (!active.current) return;
    debug.current?.finish('cancelled');
    setState('stopping');
    if (!send('stop')) {
      generation.current++;
      resetTransport();
      active.current = false;
      setState('finished');
      setMessage('Остановлено');
    }
  }, [resetTransport, send]);

  const start = useCallback(async (program: string, lang: string, mode: 'local' | 'shared' | 'debug' = 'local') => {
    if (active.current || !CONSOLE_LANGUAGES.has(lang)) return;
    active.current = true;
    const timing = mode === 'debug' ? startDebugTiming() : undefined;
    debug.current = timing;
    const run = ++generation.current;
    const ticketTimeout = mode === 'shared' ? SHARED_STARTUP_TIMEOUT_MS : LOCAL_TICKET_TIMEOUT_MS;
    const startedAt = Date.now();
    const reuseDeadline = startedAt + TICKET_SEND_WINDOW_MS;
    setOutputChunks([]); setMessage(''); setExitCode(null); setRemaining(0);
    setState('connecting');
    deadline.current = 0;
    const reportConnectionFailure = (startSent = false) => {
      timing?.finish('failed');
      active.current = false;
      setState('error');
      setMessage(startSent
        ? 'Соединение прервано. Запуск остановлен; повторите его вручную.'
        : 'Не удалось подключиться к консоли. Повторите запуск.');
    };
    const cancelled = new Promise<undefined>(resolve => {
      const timeout = window.setTimeout(() => {
        if (run !== generation.current) return;
        generation.current++;
        resetTransport();
        reportConnectionFailure();
      }, ticketTimeout);
      pendingTicket.current = { timeout, cancel: () => resolve(undefined) };
    });
    try {
      const ticket = await Promise.race([api.consoleTicket(), cancelled]);
      if (!ticket || run !== generation.current) return;
      resetTransport();
      timing?.mark('ticket');
      const startupDeadline = mode === 'shared'
        ? startedAt + SHARED_STARTUP_TIMEOUT_MS
        : Date.now() + LOCAL_CONNECTION_STARTUP_TIMEOUT_MS;
      const url = api.consoleSocketUrl();
      const connect = (isBackup: boolean) => {
        const now = Date.now();
        const connectionBudget = Math.min(CONNECTION_TIMEOUT_MS, startupDeadline - now);
        // A stalled upgrade in Chrome can otherwise hold the debugger for 15s.
        // Preserve the original attempt if a late ticket leaves no retry budget.
        const retryEarly = mode === 'shared' || (mode === 'debug' &&
          reuseDeadline - now >= FIRST_HANDSHAKE_TIMEOUT_MS + MIN_READY_WINDOW_MS);
        const handshakeLimit = isBackup
          ? reuseDeadline - now
          : retryEarly ? FIRST_HANDSHAKE_TIMEOUT_MS : CONNECTION_TIMEOUT_MS;
        const handshakeBudget = Math.min(connectionBudget, handshakeLimit);
        if (connectionBudget < MIN_READY_WINDOW_MS || handshakeBudget <= 0) {
          reportConnectionFailure();
          return;
        }
        let ws: WebSocket;
        try {
          ws = new WebSocket(url);
        } catch {
          reportConnectionFailure();
          return;
        }
        const current: ConsoleConnection = { socket: ws, startSent: false };
        connection.current = current;
        const isCurrent = () => generation.current === run && connection.current === current;
        const fail = () => {
          if (!isCurrent()) return;
          resetTransport();
          // The ticket is consumed only by start. Once sent, the server may
          // already have received the program even if no reply arrives.
          if (!current.startSent && !isBackup) {
            timing?.mark('retry');
            connect(true);
          } else {
            reportConnectionFailure(current.startSent);
          }
        };
        current.timeout = window.setTimeout(fail, handshakeBudget);
        ws.onopen = () => {
          if (!isCurrent() || current.startSent) return;
          const openedAt = Date.now();
          const earliestReadyDeadline = openedAt + MIN_READY_WINDOW_MS;
          if ((isBackup && openedAt >= reuseDeadline) || earliestReadyDeadline > startupDeadline) {
            fail();
            return;
          }
          window.clearTimeout(current.timeout);
          const timeToReady = Math.max(now + connectionBudget, earliestReadyDeadline) - openedAt;
          current.timeout = window.setTimeout(fail, timeToReady);
          timing?.mark('socket');
          current.startSent = true;
          try {
            ws.send(JSON.stringify({ type: 'start', ticket: ticket.ticket, program, lang, ...(mode === 'debug' ? {debug:true} : {}) }));
          } catch {
            fail();
          }
        };
        ws.onmessage = ({ data }) => {
          if (!isCurrent() || !current.startSent) return;
          try {
            const event = JSON.parse(data);
            if (event.type === 'ready') {
              timing?.mark('admission');
              deadline.current = Date.now() + event.seconds * 1000;
              setRemaining(event.seconds);
              setState(previous => previous === 'stopping' ? previous : 'starting');
              window.clearTimeout(current.timeout);
            } else if (event.type === 'state' && ['starting','compiling','running'].includes(event.state)) {
              if (event.state === 'starting') timing?.mark('sandbox');
              if (event.state === 'running') timing?.mark('spawn');
              setState(previous => previous === 'stopping' ? previous : event.state);
            } else if (event.type === 'output' && typeof event.data === 'string') {
              timing?.output();
              // Render only text. Never interpret terminal output as HTML/links.
              setOutputChunks(previous => appendConsoleOutput(previous, event.data, event.stream === 'stderr' ? 'stderr' : 'stdout'));
            } else if (event.type === 'finished' || event.type === 'error') {
              timing?.finish(event.type === 'finished' ? 'finished' : event.code === 'execution_busy' ? 'busy' : 'failed');
              resetTransport();
              active.current = false;
              setState(event.type === 'error' ? (event.code === 'execution_busy' ? 'busy' : 'error') : event.result === false && event.code !== 'stopped' ? 'failed' : 'finished');
              setExitCode(typeof event.exit_code === 'number' ? event.exit_code : null);
              setMessage(event.message || event.comment || 'Программа завершена');
            }
          } catch {
            fail();
          }
        };
        ws.onclose = fail;
        ws.onerror = fail;
      };
      connect(false);
    } catch (error) {
      if (run !== generation.current) return;
      resetTransport();
      timing?.finish('failed');
      active.current = false; setState('error');
      setMessage(error instanceof Error ? error.message : 'Не удалось подключиться к консоли');
    }
  }, [resetTransport]);

  useEffect(() => () => {
    generation.current++;
    active.current = false;
    debug.current?.finish('cancelled');
    send('stop');
    resetTransport();
  }, [resetTransport, send]);

  return { state, transcript, outputChunks, message, exitCode, remaining, isRunning, start, stop, send, clear: () => setOutputChunks([]) };
}
