// Helpers that make vosk-browser's Web Worker loadable from a Chrome MV3 extension page.
// MV3 forbids blob: workers and any runtime code generation (eval / Function). vosk-browser embeds
// its worker as base64 (started from a blob: URL), and Emscripten's embind builds small wrapper
// functions from strings. These helpers extract the worker and swap those builders for closures
// that behave the same (verified against the originals in vosk-worker-patch.test.ts).

/** Decodes the worker source embedded in vosk-browser's dist/vosk.js. */
export function decodeVoskWorker(voskJs) {
  const m = voskJs.match(/createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/);
  if (!m) throw new Error('vosk worker payload not found; vosk-browser layout changed');
  const decoded = Buffer.from(m[1], 'base64').toString('utf8');
  return decoded.substring(decoded.indexOf('\n', 10) + 1); // same slicing as vosk's createURL()
}

/** Returns the full source of `function name(...) {...}`, matching braces outside string literals. */
export function sliceFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`function ${name} not found in vosk worker`);
  if (source.indexOf(`function ${name}(`, start + 1) !== -1) throw new Error(`function ${name} defined twice`);
  let depth = 0;
  let quote = null;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

const REPLACEMENTS = {
  // Only used eval to give wrappers a readable name.
  createNamedFunction: `function createNamedFunction(name,body){return function(){"use strict";return body.apply(this,arguments)}}`,

  // Same behaviour as embind's generated invoker: wire args, call, run destructors, unwire result.
  craftInvokerFunction: `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
var argCount=argTypes.length;
if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!");}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;
var needsDestructorStack=false;
for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}
var returns=argTypes[0].name!=="void";
var expected=argCount-2;
var dtors=[];
for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){dtors[i]=argTypes[i].destructorFunction;}
return function(){
if(arguments.length!==expected){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expected+" args!");}
var destructors=needsDestructorStack?[]:null;
var invokerArgs=[cppTargetFunc];
var thisWired;
if(isClassMethodFunc){thisWired=argTypes[1].toWireType(destructors,this);invokerArgs.push(thisWired);}
var wired=new Array(expected);
for(var i=0;i<expected;++i){wired[i]=argTypes[i+2].toWireType(destructors,arguments[i]);invokerArgs.push(wired[i]);}
var rv=cppInvokerFunc.apply(null,invokerArgs);
if(needsDestructorStack){runDestructors(destructors);}
else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){if(dtors[i]!==null){dtors[i](i===1?thisWired:wired[i-2]);}}}
if(returns){return argTypes[0].fromWireType(rv);}
}}`,

  // Same behaviour as embind's generated emval method caller.
  __emval_get_method_caller: `function __emval_get_method_caller(argCount,argTypes){
var types=__emval_lookupTypes(argCount,argTypes);
var retType=types[0];
var invokerFunction=function(handle,name,destructors,args){
var offset=0;var callArgs=new Array(argCount-1);
for(var i=0;i<argCount-1;++i){callArgs[i]=types[i+1].readValueFromPointer(offset?args+offset:args);offset+=types[i+1]["argPackAdvance"];}
var rv=handle[name].apply(handle,callArgs);
for(var i=0;i<argCount-1;++i){if(types[i+1]["deleteObject"]){types[i+1].deleteObject(callArgs[i]);}}
if(!retType.isVoid){return retType.toWireType(destructors,rv);}
};
return __emval_addMethodCaller(invokerFunction)}`,
};

/** Replaces embind's code-generating helpers; throws if any runtime code generation remains. */
export function patchVoskWorker(body) {
  let out = body;
  for (const [name, replacement] of Object.entries(REPLACEMENTS)) {
    out = out.replace(sliceFunction(out, name), () => replacement);
  }
  if (/new_\(Function|new Function\(|\beval\(/.test(out)) throw new Error('vosk worker still generates code at runtime');
  return out;
}
