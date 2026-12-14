// CUDA backend build: kernels -> committed PTX, crate -> local N-API addon.
//
//   bun native/cuda/build.ts ptx     compile kernels/*.cu to ptx/*.ptx and rewrite ptx.sha256
//   bun native/cuda/build.ts addon   cargo build the addon into native/cuda/build/
//   bun native/cuda/build.ts check   verify ptx.sha256 against sources and PTX (no compiler needed)
//
// PTX compiler: nvcc from the CUDA Toolkit when it is on PATH or under
// CUDA_PATH, otherwise NVRTC from ORBCRAFT_NVRTC (path to nvrtc64_*.dll /
// libnvrtc.so, e.g. the nvidia-cuda-nvrtc-cu12 wheel). Runtime needs neither:
// the driver JIT-compiles the committed PTX.
//
// TODO(0.23): switch hashing to native/stamp.ts once the raster line lands it.
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {delimiter, dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const crate = 'native/cuda'
export const architectures = ['compute_75', 'compute_86', 'compute_89', 'compute_120'] as const
export const options = ['--fmad=false', '-default-device', '-std=c++17']
const kernels = ['production']
const stampPath = resolve(root, crate, 'ptx.sha256')
const text = (path: string) => readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n')
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const ptxPath = (kernel: string, arch: string) => `${crate}/ptx/${kernel}.${arch}.ptx`

function nvcc(): string | undefined {
  const candidates = [process.env.CUDA_PATH && join(process.env.CUDA_PATH, 'bin', process.platform === 'win32' ? 'nvcc.exe' : 'nvcc'), 'nvcc']
  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      execFileSync(candidate, ['--version'], {stdio: 'ignore'})
      return candidate
    } catch {}
  }
}

async function nvrtc(path: string) {
  // Typed locally: tsconfig.scripts.json has no Bun types, and this file must stay importable from tests.
  type Ffi = {
    dlopen(path: string, symbols: Record<string, {args: string[], returns: string}>): {symbols: Record<string, (...args: unknown[]) => number>}
    ptr(view: ArrayBufferView): number
  }
  const {dlopen, ptr} = await import('bun:' + 'ffi') as Ffi
  // nvrtc loads its builtins library from the same folder through the search path.
  process.env.PATH = dirname(path) + delimiter + (process.env.PATH ?? '')
  const lib = dlopen(path, {
    nvrtcVersion: {args: ['ptr', 'ptr'], returns: 'i32'},
    nvrtcCreateProgram: {args: ['ptr', 'ptr', 'ptr', 'i32', 'ptr', 'ptr'], returns: 'i32'},
    nvrtcCompileProgram: {args: ['u64', 'i32', 'ptr'], returns: 'i32'},
    nvrtcGetProgramLogSize: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetProgramLog: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetPTXSize: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetPTX: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcDestroyProgram: {args: ['ptr'], returns: 'i32'},
  })
  const major = new Int32Array(1), minor = new Int32Array(1)
  lib.symbols.nvrtcVersion(ptr(major), ptr(minor))
  const cstr = (s: string) => Buffer.from(s + '\0')
  return {
    version: `nvrtc ${major[0]}.${minor[0]}`,
    compile(source: string, name: string, args: string[]) {
      const handle = new BigUint64Array(1)
      const src = cstr(source), file = cstr(name)
      if (lib.symbols.nvrtcCreateProgram(ptr(handle), ptr(src), ptr(file), 0, null, null)) throw Error('nvrtcCreateProgram failed')
      const strings = args.map(cstr)
      const table = new BigUint64Array(strings.map(s => BigInt(ptr(s))))
      const status = lib.symbols.nvrtcCompileProgram(handle[0], args.length, ptr(table))
      const size = new BigUint64Array(1)
      lib.symbols.nvrtcGetProgramLogSize(handle[0], ptr(size))
      const log = Buffer.alloc(Number(size[0]))
      lib.symbols.nvrtcGetProgramLog(handle[0], ptr(log))
      const message = log.toString('utf8').replace(/\0+$/, '').trim()
      if (status) {
        lib.symbols.nvrtcDestroyProgram(ptr(handle))
        throw Error(`NVRTC failed for ${name} (${args.join(' ')}):\n${message}`)
      }
      lib.symbols.nvrtcGetPTXSize(handle[0], ptr(size))
      const out = Buffer.alloc(Number(size[0]))
      lib.symbols.nvrtcGetPTX(handle[0], ptr(out))
      lib.symbols.nvrtcDestroyProgram(ptr(handle))
      return out.toString('utf8').replace(/\0+$/, '')
    },
  }
}

function digest(compiler: string) {
  const lines = [`# ${compiler} ${options.join(' ')}`]
  for (const kernel of kernels) {
    const source = `${crate}/kernels/${kernel}.cu`
    lines.push(`${sha(text(source))}  ${source}`)
    for (const arch of architectures) lines.push(`${sha(text(ptxPath(kernel, arch)))}  ${ptxPath(kernel, arch)}`)
  }
  return lines.join('\n') + '\n'
}

export function check() {
  if (!existsSync(stampPath)) throw Error('Missing native/cuda/ptx.sha256. Run bun native/cuda/build.ts ptx.')
  const stamp = readFileSync(stampPath, 'utf8').replaceAll('\r\n', '\n')
  const compiler = stamp.split('\n', 1)[0].slice(2).split(' --')[0]
  if (stamp !== digest(compiler)) throw Error('CUDA PTX does not match its sources. Run bun native/cuda/build.ts ptx.')
}

async function ptx() {
  const toolkit = nvcc()
  const library = process.env.ORBCRAFT_NVRTC
  if (!toolkit && !library) throw Error('Neither nvcc nor ORBCRAFT_NVRTC is available to compile PTX')
  mkdirSync(resolve(root, crate, 'ptx'), {recursive: true})
  let compiler = ''
  for (const kernel of kernels) {
    const source = `${crate}/kernels/${kernel}.cu`
    for (const arch of architectures) {
      const out = resolve(root, ptxPath(kernel, arch))
      let code: string
      if (toolkit) {
        const version = execFileSync(toolkit, ['--version'], {encoding: 'utf8'}).match(/release ([\d.]+)/)?.[1] ?? '?'
        compiler = `nvcc ${version}`
        execFileSync(toolkit, ['-ptx', `-arch=${arch}`, '--fmad=false', '-std=c++17', resolve(root, source), '-o', out], {stdio: 'inherit'})
        code = readFileSync(out, 'utf8')
      } else {
        const rtc = await nvrtc(library!)
        code = rtc.compile(text(source), `${kernel}.cu`, [`-arch=${arch}`, ...options])
        // nvrtcVersion is unreliable across wheels; the PTX header names the toolkit release.
        compiler = `nvrtc ${code.match(/release ([\d.]+)/)?.[1] ?? rtc.version.slice(6)}`
      }
      writeFileSync(out, code.replaceAll('\r\n', '\n'))
    }
  }
  writeFileSync(stampPath, digest(compiler))
}

function addon() {
  execFileSync('cargo', ['build', '--release', '--manifest-path', `${crate}/Cargo.toml`, '--target-dir', `${crate}/target`],
    {cwd: root, stdio: 'inherit'})
  const ext = process.platform === 'win32' ? 'dll' : process.platform === 'darwin' ? 'dylib' : 'so'
  const prefix = process.platform === 'win32' ? '' : 'lib'
  mkdirSync(resolve(root, crate, 'build'), {recursive: true})
  copyFileSync(resolve(root, crate, `target/release/${prefix}orbcraft_cuda.${ext}`),
    resolve(root, crate, `build/orbcraft-cuda.${process.platform}-${process.arch}.node`))
}

if (import.meta.main) {
  const mode = process.argv[2]
  if (mode === 'ptx') await ptx()
  else if (mode === 'addon') { check(); addon() }
  else if (mode === 'check') check()
  else throw Error('Usage: bun native/cuda/build.ts ptx|addon|check')
}
