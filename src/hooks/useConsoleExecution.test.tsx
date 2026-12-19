import { act, renderHook } from '@testing-library/react';
import { api } from '../services/api';
import { useConsoleExecution } from './useConsoleExecution';
jest.mock('../services/api',()=>({api:{consoleTicket:jest.fn(),consoleSocketUrl:()=> 'ws://localhost/console'}}));
class Socket {
  static OPEN=1; readyState=1; send=jest.fn(); close=jest.fn();
  onopen:any; onmessage:any; onclose:any; onerror:any;
  static instances:Socket[]=[];
  constructor(){Socket.instances.push(this);}
  event(event:object){this.onmessage({data:JSON.stringify(event)});}
}
beforeEach(()=>{Socket.instances=[]; (global as any).WebSocket=Socket; (api.consoleTicket as jest.Mock).mockResolvedValue({ticket:'opaque'});});

test('snapshot starts once; streams output, input, EOF and stop; waits for finished',async()=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('print(input())','py'); await result.current.start('other','py');});
  expect(Socket.instances).toHaveLength(1);
  const ws=Socket.instances[0];
  act(()=>ws.onopen());
  expect(JSON.parse(ws.send.mock.calls[0][0])).toMatchObject({program:'print(input())',type:'start',ticket:'opaque'});
  act(()=>{ws.event({type:'ready',seconds:30});ws.event({type:'state',state:'running'});ws.event({type:'output',data:'Имя: '});});
  expect(result.current.transcript).toBe('Имя: ');
  act(()=>{result.current.send('input','');result.current.send('eof');result.current.stop();});
  expect(result.current.isRunning).toBe(true);
  act(()=>ws.event({type:'finished',exit_code:0,comment:'Готово'}));
  expect(result.current.isRunning).toBe(false);expect(result.current.exitCode).toBe(0);
});

test('closing a live connection does not replay the program',async()=>{
  const {result,unmount}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('x','py');});
  const ws=Socket.instances[0];
  act(()=>ws.onopen());
  act(()=>ws.onclose());
  expect(result.current.state).toBe('error');
  expect(Socket.instances).toHaveLength(1);
  unmount();
  expect(ws.send).toHaveBeenCalledTimes(1);
});

test('a fast shared connection never opens a backup',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py','shared');});
    const first=Socket.instances[0];
    act(()=>{first.onopen(); first.event({type:'ready',seconds:30});});
    act(()=>jest.advanceTimersByTime(2500));
    expect(Socket.instances).toHaveLength(1);
    expect(first.send).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('a stalled shared connection opens one replacement and ignores late events from the first socket',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py','shared');});
    const first=Socket.instances[0];
    act(()=>jest.advanceTimersByTime(2500));
    expect(Socket.instances).toHaveLength(2);
    expect(first.close).toHaveBeenCalledTimes(1);
    const backup=Socket.instances[1];
    act(()=>{backup.onopen(); first.onopen(); first.onclose();});
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(first.send).not.toHaveBeenCalled();
    expect(backup.send).toHaveBeenCalledTimes(1);
    act(()=>backup.onerror());
    expect(Socket.instances).toHaveLength(2);
    expect(result.current.state).toBe('error');
  } finally {
    jest.useRealTimers();
  }
});

test('a slow replacement has the full handshake window',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py','shared');});
    const first=Socket.instances[0];
    act(()=>jest.advanceTimersByTime(2500));
    const backup=Socket.instances[1];
    act(()=>jest.advanceTimersByTime(6000));
    expect(backup.close).not.toHaveBeenCalled();
    act(()=>{backup.onopen(); backup.event({type:'ready',seconds:30});});
    expect(first.send).not.toHaveBeenCalled();
    expect(backup.send).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('stopping a replacement prevents either socket from starting',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py','shared');});
    act(()=>jest.advanceTimersByTime(2500));
    expect(Socket.instances).toHaveLength(2);
    act(()=>result.current.stop());
    for (const ws of Socket.instances) {
      act(()=>ws.onopen());
      expect(ws.close).toHaveBeenCalledTimes(1);
      expect(ws.send).not.toHaveBeenCalled();
    }
    expect(result.current.state).toBe('finished');
  } finally {
    jest.useRealTimers();
  }
});

test('retries a stalled handshake with the unused ticket and sends the program once',async()=>{
  jest.useFakeTimers();
  try {
    const {result,unmount}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py');});
    const stalled=Socket.instances[0];
    act(()=>jest.advanceTimersByTime(15000));
    expect(result.current.state).toBe('connecting');
    expect(stalled.close).toHaveBeenCalledTimes(1);
    expect(Socket.instances).toHaveLength(2);
    act(()=>{stalled.onopen(); stalled.onclose();});
    expect(stalled.send).not.toHaveBeenCalled();
    const retry=Socket.instances[1];
    act(()=>{retry.onopen(); retry.event({type:'ready',seconds:30});});
    expect(retry.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(retry.send.mock.calls[0][0])).toMatchObject({type:'start',ticket:'opaque'});
    expect(result.current.state).toBe('starting');
    unmount();
    expect(retry.send).toHaveBeenLastCalledWith('{"type":"stop"}');
  } finally {
    jest.useRealTimers();
  }
});

test('a slow first handshake still has time to acknowledge the only start frame',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py');});
    const ws=Socket.instances[0];
    act(()=>jest.advanceTimersByTime(14900));
    expect(ws.close).not.toHaveBeenCalled();
    act(()=>{ws.onopen(); jest.advanceTimersByTime(2000);});
    expect(ws.close).not.toHaveBeenCalled();
    act(()=>ws.event({type:'ready',seconds:30}));
    expect(Socket.instances).toHaveLength(1);
    expect(ws.send).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe('starting');
  } finally {
    jest.useRealTimers();
  }
});

test('gives up after two connection errors before sending a program',async()=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('print(1)','py');});
  const first=Socket.instances[0];
  act(()=>{first.onerror(); first.onclose();});
  const retry=Socket.instances[1];
  expect(retry).toBeDefined();
  act(()=>{retry.onerror(); retry.onclose();});
  expect(Socket.instances).toHaveLength(2);
  expect(first.send).not.toHaveBeenCalled();
  expect(retry.send).not.toHaveBeenCalled();
  expect(result.current.state).toBe('error');
});

test('allows a slow second handshake without replaying on a missing ready frame',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py','shared');});
    act(()=>jest.advanceTimersByTime(2500));
    const retry=Socket.instances[1];
    act(()=>jest.advanceTimersByTime(7000));
    expect(retry.close).not.toHaveBeenCalled();
    act(()=>retry.onopen());
    expect(retry.send).toHaveBeenCalledTimes(1);
    act(()=>jest.advanceTimersByTime(8000));
    expect(result.current.state).toBe('error');
    expect(Socket.instances).toHaveLength(2);
  } finally {
    jest.useRealTimers();
  }
});

test('a late ticket and a stalled connection cannot send a program after the room startup budget',async()=>{
  jest.useFakeTimers();
  try {
    (api.consoleTicket as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
      window.setTimeout(() => resolve({ticket:'late-ticket'}), 8000);
    }));
    const {result}=renderHook(()=>useConsoleExecution());
    act(()=>{void result.current.start('print(1)','py','shared');});
    await act(async()=>{await jest.advanceTimersByTimeAsync(8000);});
    act(()=>jest.advanceTimersByTime(15000));
    const retry=Socket.instances[1];
    act(()=>jest.advanceTimersByTime(5000));
    act(()=>retry.onopen());
    expect(Socket.instances).toHaveLength(2);
    expect(retry.send).not.toHaveBeenCalled();
    expect(result.current.state).toBe('error');
  } finally {
    jest.useRealTimers();
  }
});

test('does not send a program when the retry opens too late for acknowledgement',async()=>{
  jest.useFakeTimers();
  try {
    const {result}=renderHook(()=>useConsoleExecution());
    await act(async()=>{await result.current.start('print(1)','py','shared');});
    act(()=>jest.advanceTimersByTime(15000));
    const retry=Socket.instances[1];
    act(()=>jest.advanceTimersByTime(11900));
    act(()=>retry.onopen());
    expect(retry.send).not.toHaveBeenCalled();
    expect(result.current.state).toBe('error');
  } finally {
    jest.useRealTimers();
  }
});

test('a local console allows its first handshake after a slow credential and ticket request',async()=>{
  jest.useFakeTimers();
  try {
    (api.consoleTicket as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
      window.setTimeout(() => resolve({ticket:'late-ticket'}), 28000);
    }));
    const {result}=renderHook(()=>useConsoleExecution());
    act(()=>{void result.current.start('print(1)','py');});
    await act(async()=>{await jest.advanceTimersByTimeAsync(28000);});
    const ws=Socket.instances[0];
    act(()=>jest.advanceTimersByTime(14900));
    act(()=>{ws.onopen(); ws.event({type:'ready',seconds:30});});
    expect(ws.send).toHaveBeenCalledTimes(1);
    expect(result.current.state).toBe('starting');
  } finally {
    jest.useRealTimers();
  }
});

test('a late local retry accounts for time spent waiting for the ticket response',async()=>{
  jest.useFakeTimers();
  try {
    (api.consoleTicket as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
      window.setTimeout(() => resolve({ticket:'late-ticket'}), 10000);
    }));
    const {result}=renderHook(()=>useConsoleExecution());
    act(()=>{void result.current.start('print(1)','py');});
    await act(async()=>{await jest.advanceTimersByTimeAsync(10000);});
    act(()=>jest.advanceTimersByTime(15000));
    const retry=Socket.instances[1];
    act(()=>jest.advanceTimersByTime(3500));
    act(()=>retry.onopen());
    expect(retry.send).not.toHaveBeenCalled();
    expect(result.current.state).toBe('error');
  } finally {
    jest.useRealTimers();
  }
});

test('a ticket request that never answers cannot hold the console open or start it later',async()=>{
  jest.useFakeTimers();
  try {
    let provideTicket: (ticket: {ticket: string}) => void;
    (api.consoleTicket as jest.Mock).mockImplementationOnce(() => new Promise(resolve => {
      provideTicket = resolve;
    }));
    const {result}=renderHook(()=>useConsoleExecution());
    const settled = jest.fn();
    act(()=>{void result.current.start('old','py','shared').then(settled);});
    await act(async()=>{await jest.advanceTimersByTimeAsync(27000);});
    expect(result.current.state).toBe('error');
    expect(settled).toHaveBeenCalledTimes(1);
    expect(Socket.instances).toHaveLength(0);

    await act(async()=>{await result.current.start('new','py');});
    await act(async()=>{provideTicket({ticket:'late-ticket'});});
    expect(Socket.instances).toHaveLength(1);
    const ws=Socket.instances[0];
    act(()=>ws.onopen());
    expect(JSON.parse(ws.send.mock.calls[0][0])).toMatchObject({type:'start',program:'new',ticket:'opaque'});
  } finally {
    jest.useRealTimers();
  }
});

test('stopping a pending ticket releases the caller before the server replies',async()=>{
  (api.consoleTicket as jest.Mock).mockImplementationOnce(() => new Promise(()=>{}));
  const {result}=renderHook(()=>useConsoleExecution());
  const settled = jest.fn();
  await act(async()=>{
    void result.current.start('old','py').then(settled);
    result.current.stop();
  });
  expect(result.current.state).toBe('finished');
  expect(settled).toHaveBeenCalledTimes(1);
  expect(Socket.instances).toHaveLength(0);
});

test('stopping a pending handshake prevents a retry and a late start',async()=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('print(1)','py');});
  const ws=Socket.instances[0];
  act(()=>{result.current.stop(); ws.onopen(); ws.onclose();});
  expect(ws.send).not.toHaveBeenCalled();
  expect(Socket.instances).toHaveLength(1);
  expect(result.current.state).toBe('finished');
});

test('keeps output channel identity after failure and clears both channels together',async()=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('bad','py');});
  const ws=Socket.instances[0];
  act(()=>{
    ws.onopen();
    ws.event({type:'output',stream:'stdout',data:'Число: a\n'});
    ws.event({type:'output',stream:'stderr',data:'Traceback\n'});
    ws.event({type:'output',stream:'stderr',data:'ValueError\n'});
    ws.event({type:'finished',result:false,code:'exited',exit_code:1});
  });
  expect(result.current.outputChunks).toEqual([
    {stream:'stdout',text:'Число: a\n'},
    {stream:'stderr',text:'Traceback\nValueError\n'}
  ]);
  expect(result.current.state).toBe('failed');
  act(()=>result.current.clear());
  expect(result.current.outputChunks).toEqual([]);
  expect(result.current.transcript).toBe('');
});

test('bounds alternating channel metadata as well as output text',()=>{
  const {appendConsoleOutput}=require('./useConsoleExecution');
  let chunks:any[]=[];
  for(let i=0;i<2000;i++) chunks=appendConsoleOutput(chunks,'x',i%2?'stderr':'stdout');
  expect(chunks).toHaveLength(1024);
  chunks=appendConsoleOutput(chunks,'y'.repeat(1100000),'stderr');
  expect(chunks.reduce((size:number,chunk:any)=>size+chunk.text.length,0)).toBeLessThanOrEqual(1048576);
});

test('normalized stdout prompt stays neutral before a traceback',async()=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('x','py');});
  const ws=Socket.instances[0];
  act(()=>{ws.onopen(); ws.event({type:'output',stream:'stdout',data:'Число: '});});
  expect(result.current.outputChunks[0].stream).toBe('stdout');
  act(()=>result.current.send('input','a'));
  act(()=>{
    ws.event({type:'output',stream:'stdout',data:'a\n'});
    ws.event({type:'output',stream:'stderr',data:'Traceback\nValueError\n'});
    ws.event({type:'finished',result:false,exit_code:1});
  });
  expect(result.current.outputChunks).toEqual([
    {stream:'stdout',text:'Число: a\n'},
    {stream:'stderr',text:'Traceback\nValueError\n'}
  ]);
});

test('compiler diagnostics without trailing newline are never treated as an input prompt',()=>{
  const {appendConsoleOutput}=require('./useConsoleExecution');
  expect(appendConsoleOutput([],'compiler error: unfinished','stderr')).toEqual([{stream:'stderr',text:'compiler error: unfinished'}]);
});

test('capacity refusal stays a retryable busy state rather than a connection failure',async()=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('x','py');});
  const ws=Socket.instances[0];
  act(()=>{ws.onopen(); ws.event({type:'error',code:'execution_busy',message:'Все места заняты'});});
  expect(result.current.state).toBe('busy');
  expect(result.current.isRunning).toBe(false);
  expect(result.current.message).toBe('Все места заняты');
});

test.each(['input','eof','interrupt','stop'] as const)('diagnostics retain their channel after %s and successful exit',async(command)=>{
  const {result}=renderHook(()=>useConsoleExecution());
  await act(async()=>{await result.current.start('x','py');});
  const ws=Socket.instances[0];
  act(()=>{ws.onopen(); ws.event({type:'output',stream:'stderr',data:'warning\n'});});
  act(()=>result.current.send(command, command === 'input' ? '12' : undefined));
  act(()=>ws.event({type:'finished',result:true,exit_code:0}));
  expect(result.current.outputChunks).toEqual([{stream:'stderr',text:'warning\n'}]);
});

test('debug timing isolates stages, omits private data and ignores user think time', async () => {
  const original = global.fetch;
  const post = jest.fn().mockResolvedValue({});
  global.fetch = post;
  jest.useFakeTimers();
  try {
    const {result, unmount} = renderHook(() => useConsoleExecution());
    await act(async () => { await result.current.start('secret', 'py', 'debug'); });
    const ws = Socket.instances[0];
    act(() => {
      ws.onopen();
      ws.event({type:'ready', seconds:30});
      jest.advanceTimersByTime(5100);
      ws.event({type:'state', state:'starting'});
      ws.event({type:'state', state:'running'});
      ws.event({type:'output', data:'private'});
      jest.advanceTimersByTime(6000);
      result.current.send('input', 'hidden');
      ws.event({type:'output', data:'private'});
    });
    unmount();
    expect(post).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/secret|opaque|private|hidden/);
    expect(post.mock.calls[0][1].body).toContain('waiting');
    expect(JSON.parse(post.mock.calls[1][1].body).events).toContainEqual({event:'sandbox',durationMs:5100});
  } finally { global.fetch = original; jest.useRealTimers(); }
});

test('debug replaces only an unopened socket after 2.5s and never replays start', async () => {
  jest.useFakeTimers();
  try {
    const {result, unmount} = renderHook(() => useConsoleExecution());
    await act(async () => { await result.current.start('x', 'py', 'debug'); });
    const first = Socket.instances[0];
    act(() => jest.advanceTimersByTime(2499));
    expect(Socket.instances).toHaveLength(1);
    act(() => jest.advanceTimersByTime(1));
    expect(first.close).toHaveBeenCalledTimes(1);
    const second = Socket.instances[1];
    act(() => { first.onopen(); second.onopen(); first.onclose(); second.onerror(); });
    expect(first.send).not.toHaveBeenCalled();
    expect(second.send).toHaveBeenCalledTimes(1);
    expect(Socket.instances).toHaveLength(2);
    unmount();
  } finally { jest.useRealTimers(); }
});
