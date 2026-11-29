import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs build helper
import { decodeVoskWorker, patchVoskWorker, sliceFunction } from './vosk-worker-patch.mjs';

const original = decodeVoskWorker(readFileSync('node_modules/vosk-browser/dist/vosk.js', 'utf8')) as string;
const patched = patchVoskWorker(original) as string;

/** Builds embind's helpers from a worker source, with the few globals they reference stubbed. */
function load(source: string) {
  const names = ['makeLegalFunctionName', 'createNamedFunction', 'new_', 'craftInvokerFunction', '__emval_get_method_caller'];
  const code = names.map((n) => sliceFunction(source, n)).join('\n');
  const env = {
    throwBindingError: (m: string) => {
      throw new Error(m);
    },
    runDestructors: vi.fn((d: unknown[]) => (d.length = 0)),
    __emval_lookupTypes: (_n: number, types: unknown[]) => types,
    __emval_addMethodCaller: (fn: unknown) => fn,
    char_0: 48,
    char_9: 57,
  };
  // eslint-disable-next-line no-new-func -- tests run in Node, not under the extension CSP
  const make = new Function(...Object.keys(env), `${code}\nreturn { craftInvokerFunction, __emval_get_method_caller };`);
  return { ...make(...Object.values(env)), env };
}

const wire = (name: string, dtor?: ((v: unknown) => void) | null) => ({
  name,
  destructorFunction: dtor,
  toWireType: (d: unknown[] | null, v: unknown) => {
    if (d) d.push(`ptr:${String(v)}`);
    return `w(${String(v)})`;
  },
  fromWireType: (v: unknown) => `r(${String(v)})`,
});

describe('vosk worker patch', () => {
  it('removes every runtime code generation site', () => {
    expect(original).toMatch(/new_\(Function/);
    expect(patched).not.toMatch(/new_\(Function|new Function\(|\beval\(/);
  });

  const cases = [
    { title: 'free function, per-arg destructors, returns', classType: null, types: () => [wire('int'), null, wire('int', null), wire('str', vi.fn())] },
    { title: 'class method, destructor stack, void', classType: {}, types: () => [wire('void'), wire('This', null), wire('arr', undefined)] },
    { title: 'class method, no args, returns', classType: {}, types: () => [wire('bool'), wire('This', null)] },
  ];

  it.each(cases)('craftInvokerFunction matches the original: $title', ({ classType, types }) => {
    const run = (impl: ReturnType<typeof load>) => {
      const t = types();
      const calls: unknown[][] = [];
      const invoker = (...a: unknown[]) => {
        calls.push(a);
        return 42;
      };
      const fn = impl.craftInvokerFunction('Thing.method', t, classType, invoker, 'TARGET');
      const args = t.slice(2).map((_, i) => `a${i}`);
      const result = fn.apply('SELF', args);
      const dtorCalls = t.map((x) => (x && typeof x.destructorFunction === 'function' ? (x.destructorFunction as any).mock?.calls : null));
      let arityError = '';
      try {
        fn.apply('SELF', [...args, 'extra']);
      } catch (e) {
        arityError = (e as Error).message;
      }
      return { result, calls, dtorCalls, arityError, runDestructors: impl.env.runDestructors.mock.calls.length };
    };
    expect(run(load(patched))).toEqual(run(load(original)));
  });

  it('__emval_get_method_caller matches the original', () => {
    const run = (impl: ReturnType<typeof load>) => {
      const deleted: unknown[] = [];
      const types = [
        { name: 'int', isVoid: false, toWireType: (_d: unknown, v: unknown) => `w(${String(v)})` },
        { name: 'a', argPackAdvance: 8, readValueFromPointer: (p: number) => `v@${p}` },
        { name: 'b', argPackAdvance: 8, readValueFromPointer: (p: number) => `v@${p}`, deleteObject: (o: unknown) => deleted.push(o) },
      ];
      const caller = impl.__emval_get_method_caller(3, types);
      const handle = { m(this: unknown, x: unknown, y: unknown) { return `${this === handle}:${String(x)},${String(y)}`; } };
      return { out: caller(handle, 'm', [], 100), deleted };
    };
    expect(run(load(patched))).toEqual(run(load(original)));
  });
});
