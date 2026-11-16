// E0-AI-01 thin adapter: UTF-8 JSONL over stdin/stdout, one frame per line. stdout carries protocol frames only;
// diagnostics go to stderr. The loop is fully synchronous so that fault hooks can block inside a transaction.
import { readFileSync, readSync, writeSync } from 'node:fs';
import { Kernel, type OpOutcome, type Result } from './src/kernel.js';
import { FaultHooks, parseHookPlan, type HookFrame, type HookPlanItem, type HookTransport } from './src/hooks.js';
import { parseTrustedContext } from './src/authority.js';
import { isPlainObject } from './src/canonical.js';
import { KernelError, PROTOCOL } from './src/types.js';

// ------------------------------------------------------------------ framed I/O

const readBuffer = Buffer.alloc(1 << 16);
let pending = Buffer.alloc(0);
const queued: Record<string, unknown>[] = [];
let eof = false;

function writeLine(obj: unknown): void {
  const data = Buffer.from(JSON.stringify(obj) + '\n', 'utf8');
  let offset = 0;
  while (offset < data.length) {
    offset += writeSync(1, data, offset, data.length - offset);
  }
}

function diag(msg: string): void {
  try {
    writeSync(2, msg + '\n');
  } catch {
    /* stderr closed */
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));

function readFrame(): Record<string, unknown> | null {
  for (;;) {
    const next = queued.shift();
    if (next !== undefined) return next;
    if (eof) return null;
    let n = 0;
    try {
      n = readSync(0, readBuffer, 0, readBuffer.length, null);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EAGAIN' || code === 'EWOULDBLOCK') {
        Atomics.wait(sleeper, 0, 0, 5);
        continue;
      }
      if (code === 'EOF') {
        eof = true;
        continue;
      }
      throw e;
    }
    if (n === 0) {
      eof = true;
      flushPending();
      continue;
    }
    pending = Buffer.concat([pending, readBuffer.subarray(0, n)]);
    let idx: number;
    while ((idx = pending.indexOf(10)) >= 0) {
      const line = pending.subarray(0, idx).toString('utf8');
      pending = pending.subarray(idx + 1);
      pushLine(line);
    }
  }
}

function flushPending(): void {
  if (pending.length > 0) {
    pushLine(pending.toString('utf8'));
    pending = Buffer.alloc(0);
  }
}

function pushLine(rawLine: string): void {
  const line = rawLine.replace(/\r$/, '');
  if (line.trim() === '') return;
  try {
    const v = JSON.parse(line) as unknown;
    if (isPlainObject(v)) queued.push(v);
    else queued.push({ __malformed: true, raw: line });
  } catch {
    queued.push({ __malformed: true, raw: line });
  }
}

// ------------------------------------------------------------------ hook transport

let currentRequestId: unknown = null;

const transport: HookTransport = {
  emit(frame: HookFrame): void {
    writeLine({ protocol: PROTOCOL, requestId: currentRequestId, hook: frame });
  },
  wait(frame: HookFrame): 'continue' | 'terminate' {
    const deferred: Record<string, unknown>[] = [];
    for (;;) {
      const f = readFrame();
      if (f === null) {
        // Parent closed stdin while we were paused: treat as terminate (simulated crash), nothing is committed by us.
        return 'terminate';
      }
      const resp = f['hookResponse'];
      if (isPlainObject(resp) && (resp['hookId'] === undefined || resp['hookId'] === frame.hookId)) {
        queued.unshift(...deferred);
        return resp['action'] === 'terminate' ? 'terminate' : 'continue';
      }
      deferred.push(f);
    }
  },
  terminate(): never {
    diag('hook: terminating process (simulated crash)');
    try {
      process.kill(process.pid, 'SIGKILL');
    } catch {
      /* fall through */
    }
    process.exit(137);
  },
};

function loadInitialPlan(): HookPlanItem[] {
  let raw: unknown = null;
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--fault-plan=')) raw = JSON.parse(arg.slice('--fault-plan='.length));
    if (arg.startsWith('--fault-plan-file=')) raw = JSON.parse(readFileSync(arg.slice('--fault-plan-file='.length), 'utf8'));
  }
  const env = process.env['E0_FAULT_PLAN'];
  if (raw === null && env !== undefined && env !== '') raw = JSON.parse(env);
  const plan = parseHookPlan(raw);
  if (plan === null) {
    diag('fault plan malformed; ignored');
    return [];
  }
  return plan;
}

const hooks = new FaultHooks(loadInitialPlan(), transport);
const kernel = new Kernel(hooks);

// ------------------------------------------------------------------ dispatch

function errorFromException(e: unknown): Result {
  if (e instanceof KernelError) {
    return { status: 'error', code: e.code, retryable: e.retryable, knownCommitState: e.knownCommitState, message: e.message };
  }
  const code = (e as { code?: unknown }).code;
  diag('unexpected failure: ' + (e instanceof Error ? e.stack ?? e.message : String(e)));
  return {
    status: 'error',
    code: typeof code === 'string' ? 'storage_error:' + code : 'internal_error',
    retryable: false,
    knownCommitState: 'unknown',
    message: e instanceof Error ? e.message : String(e),
  };
}

function handle(frame: Record<string, unknown>): { result: Result; outcome: OpOutcome | null } {
  const command = frame['command'];
  const inputRaw = frame['input'];
  const input: Record<string, unknown> = isPlainObject(inputRaw) ? inputRaw : {};
  const planRaw = input['faultPlan'] ?? input['hooks'];
  if ((command === 'create' || command === 'open' || command === 'armFaults') && planRaw !== undefined) {
    const plan = parseHookPlan(planRaw);
    if (plan === null) return { result: { status: 'error', code: 'invalid_request', retryable: false, knownCommitState: 'known_not_committed', message: 'fault plan malformed' }, outcome: null };
    hooks.setPlan(plan);
  }
  try {
    switch (command) {
      case 'create':
        return { result: kernel.create(input), outcome: null };
      case 'open':
        return { result: kernel.open(input), outcome: null };
      case 'close':
        return { result: kernel.close(), outcome: null };
      case 'armFaults':
        return { result: { status: 'armed', hooks: hooks.armed() }, outcome: null };
      case 'appendOriginal':
      case 'acceptControl':
      case 'pinRead':
      case 'readById':
      case 'readPage':
      case 'rebuildDerived':
      case 'inspectStatus': {
        const ctx = parseTrustedContext(frame['trustedContext']);
        if (ctx === null) {
          return { result: { status: 'rejected', code: 'invalid_context', retryable: false, knownCommitState: 'known_not_committed' }, outcome: null };
        }
        switch (command) {
          case 'appendOriginal': {
            const o = kernel.appendOriginal(ctx, input);
            return { result: o.result, outcome: o };
          }
          case 'acceptControl': {
            const o = kernel.acceptControl(ctx, input);
            return { result: o.result, outcome: o };
          }
          case 'pinRead': {
            const o = kernel.pinRead(ctx, input);
            return { result: o.result, outcome: o };
          }
          case 'readById': {
            const o = kernel.readById(ctx, input);
            return { result: o.result, outcome: o };
          }
          case 'readPage': {
            const o = kernel.readPage(ctx, input);
            return { result: o.result, outcome: o };
          }
          case 'rebuildDerived':
            return { result: kernel.rebuildDerived(ctx, input), outcome: null };
          default:
            return { result: kernel.inspectStatus(ctx, input), outcome: null };
        }
      }
      default:
        return { result: { status: 'error', code: 'unknown_command', retryable: false, knownCommitState: 'known_not_committed', message: 'unknown command ' + String(command) }, outcome: null };
    }
  } catch (e) {
    return { result: errorFromException(e), outcome: null };
  }
}

function main(): void {
  for (;;) {
    const frame = readFrame();
    if (frame === null) break;
    if (frame['__malformed'] === true) {
      writeLine({ protocol: PROTOCOL, requestId: null, result: { status: 'error', code: 'protocol_error', retryable: false, knownCommitState: 'known_not_committed', message: 'malformed JSON line' } });
      continue;
    }
    if (frame['hookResponse'] !== undefined) {
      diag('stray hookResponse ignored');
      continue;
    }
    const requestId = frame['requestId'];
    currentRequestId = requestId ?? null;
    if (frame['protocol'] !== PROTOCOL || requestId === undefined || requestId === null) {
      writeLine({ protocol: PROTOCOL, requestId: requestId ?? null, result: { status: 'error', code: 'protocol_error', retryable: false, knownCommitState: 'known_not_committed', message: 'protocol/requestId missing' } });
      continue;
    }
    const { result, outcome } = handle(frame);
    writeLine({ protocol: PROTOCOL, requestId, result });
    if (outcome !== null && outcome.hook !== null && hooks.armed()) {
      // F06: receipt has been written synchronously; the parent may now terminate this process.
      hooks.check({ hookId: 'F06', operationClass: outcome.hook.operationClass, identity: outcome.hook.identity, stage: 'after-receipt-written' });
    }
    if (frame['command'] === 'close') {
      currentRequestId = null;
    }
  }
  if (process.env['E0_DIAG_RSS'] !== undefined) {
  // diagnostics only (stderr, never a protocol frame): peak and current memory of this coordinator process
  const mu = process.memoryUsage();
  process.stderr.write(JSON.stringify({ diag: 'resourceUsage', maxRSSKiB: process.resourceUsage().maxRSS, rssBytes: mu.rss, heapUsedBytes: mu.heapUsed }) + '\n');
}
kernel.closeQuietly();
}

main();
