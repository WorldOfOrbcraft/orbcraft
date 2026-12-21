// Reproducible build for native/radiation-cuda/m1-cuda.exe.
//
//   bun native/radiation-cuda/build.ts          build PTX/CUBIN (if needed) + m1-cuda.exe
//   bun native/radiation-cuda/build.ts ptx      recompile PTX/CUBIN from kernels/m1_periodic.cu and update ptx.sha256
//   bun native/radiation-cuda/build.ts check    verify ptx.sha256 matches kernels/m1_periodic.cu and ptx/*.ptx
//
// Kernel compiler: nvcc (CUDA_PATH or PATH) when installed, otherwise NVRTC (ORBCRAFT_NVRTC, CUDA_PATH,
// or Python site-packages torch/lib / nvidia/cuda_nvrtc). Always compiled in FP64 with --fmad=false and no fast math.
// Host compiler: MSVC cl.exe (located via vswhere.exe or standard Visual Studio install paths) + Windows 10/11 SDK.
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {delimiter, dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const crateDir = dirname(fileURLToPath(import.meta.url))
const kernelSourceRel = 'kernels/m1_periodic.cu'
const kernelSourcePath = resolve(crateDir, kernelSourceRel)
const ptxDir = resolve(crateDir, 'ptx')
const buildDir = resolve(crateDir, 'build')
const stampPath = resolve(crateDir, 'ptx.sha256')
const exePath = resolve(crateDir, process.platform === 'win32' ? 'm1-cuda.exe' : 'm1-cuda')

export const ptxArchitectures = ['compute_120', 'compute_89', 'compute_86', 'compute_75'] as const
export const cubinArchitectures = [{cc: 120, arch: 'sm_120'}] as const
export const nvrtcOptions = ['--std=c++17', '--fmad=false'] as const

const readLf = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const ptxRelPath = (arch: string) => `ptx/m1_periodic.${arch}.ptx`

function findNvcc(): string | undefined {
  const candidates = [
    process.env.CUDA_PATH && join(process.env.CUDA_PATH, 'bin', process.platform === 'win32' ? 'nvcc.exe' : 'nvcc'),
    'nvcc',
  ]
  for (const c of candidates) {
    if (!c) continue
    try {
      execFileSync(c, ['--version'], {stdio: 'ignore'})
      return c
    } catch {}
  }
  return undefined
}

function findNvrtc(): string | undefined {
  const env = process.env.ORBCRAFT_NVRTC
  if (env && existsSync(env)) return env

  const searchDirs: string[] = []
  if (process.env.CUDA_PATH) {
    searchDirs.push(join(process.env.CUDA_PATH, 'bin'), join(process.env.CUDA_PATH, 'lib64'))
  }

  // Probe active Python site-packages (without importing torch) just like native/impact-cuda.
  for (const py of [process.env.ORBCRAFT_PYTHON, 'python', 'python3'].filter(Boolean) as string[]) {
    try {
      const out = execFileSync(py, ['-c', 'import sys, json; print(json.dumps(sys.path))'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const paths = JSON.parse(out) as string[]
      for (const root of paths) {
        if (!root || !existsSync(root)) continue
        searchDirs.push(
          join(root, 'torch', 'lib'),
          join(root, 'nvidia', 'cuda_nvrtc', 'bin'),
          join(root, 'nvidia', 'cuda_nvrtc', 'lib'),
        )
      }
      break
    } catch {}
  }

  const found: string[] = []
  for (const dir of searchDirs) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir)) {
      const lower = entry.toLowerCase()
      const isWinMatch = process.platform === 'win32' && /^nvrtc64_\d+_\d+\.dll$/.test(lower)
      const isUnixMatch = process.platform !== 'win32' && /^libnvrtc\.so/.test(lower)
      if ((isWinMatch || isUnixMatch) && !lower.includes('builtins') && !lower.includes('.alt.')) {
        found.push(join(dir, entry))
      }
    }
  }
  return found.sort().at(-1)
}

async function openNvrtc(dllPath: string) {
  type Ffi = {
    dlopen(path: string, symbols: Record<string, {args: string[], returns: string}>): {
      symbols: Record<string, (...args: unknown[]) => number>
    }
    ptr(view: ArrayBufferView): number
  }
  const {dlopen, ptr} = (await import('bun:' + 'ffi')) as Ffi
  process.env.PATH = dirname(dllPath) + delimiter + (process.env.PATH ?? '')
  const lib = dlopen(dllPath, {
    nvrtcVersion: {args: ['ptr', 'ptr'], returns: 'i32'},
    nvrtcCreateProgram: {args: ['ptr', 'ptr', 'ptr', 'i32', 'ptr', 'ptr'], returns: 'i32'},
    nvrtcCompileProgram: {args: ['u64', 'i32', 'ptr'], returns: 'i32'},
    nvrtcGetProgramLogSize: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetProgramLog: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetPTXSize: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetPTX: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetCUBINSize: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcGetCUBIN: {args: ['u64', 'ptr'], returns: 'i32'},
    nvrtcDestroyProgram: {args: ['ptr'], returns: 'i32'},
  })
  const maj = new Int32Array(1), min = new Int32Array(1)
  lib.symbols.nvrtcVersion(ptr(maj), ptr(min))
  const cstr = (s: string) => Buffer.from(s + '\0')

  return {
    version: `${maj[0]}.${min[0]}`,
    compile(source: string, name: string, args: string[], wantCubin: boolean): Uint8Array {
      const handle = new BigUint64Array(1)
      const srcBuf = cstr(source), nameBuf = cstr(name)
      if (lib.symbols.nvrtcCreateProgram(ptr(handle), ptr(srcBuf), ptr(nameBuf), 0, null, null)) {
        throw Error('nvrtcCreateProgram failed')
      }
      const argBufs = args.map(cstr)
      const argPtrs = new BigUint64Array(argBufs.map(b => BigInt(ptr(b))))
      const rc = lib.symbols.nvrtcCompileProgram(handle[0], args.length, ptr(argPtrs))
      const size = new BigUint64Array(1)
      lib.symbols.nvrtcGetProgramLogSize(handle[0], ptr(size))
      const logBuf = Buffer.alloc(Number(size[0]))
      lib.symbols.nvrtcGetProgramLog(handle[0], ptr(logBuf))
      const log = logBuf.toString('utf8').replace(/\0+$/, '').trim()
      if (rc !== 0) {
        lib.symbols.nvrtcDestroyProgram(ptr(handle))
        throw Error(`NVRTC failed for ${name} (${args.join(' ')}):\n${log}`)
      }
      if (wantCubin) {
        lib.symbols.nvrtcGetCUBINSize(handle[0], ptr(size))
        const out = Buffer.alloc(Number(size[0]))
        lib.symbols.nvrtcGetCUBIN(handle[0], ptr(out))
        lib.symbols.nvrtcDestroyProgram(ptr(handle))
        return new Uint8Array(out)
      }
      lib.symbols.nvrtcGetPTXSize(handle[0], ptr(size))
      const out = Buffer.alloc(Number(size[0]))
      lib.symbols.nvrtcGetPTX(handle[0], ptr(out))
      lib.symbols.nvrtcDestroyProgram(ptr(handle))
      const text = out.toString('utf8').replace(/\0+$/, '').replaceAll('\r\n', '\n')
      if (text.includes('fma.')) {
        throw Error(`Unexpected fma instruction in compiled PTX for ${args.join(' ')}`)
      }
      return Buffer.from(text, 'utf8')
    },
  }
}

function expectedStamp(compilerLabel: string): string {
  const lines = [`# ${compilerLabel} ${nvrtcOptions.join(' ')}`]
  lines.push(`${sha256(readLf(kernelSourcePath))}  ${kernelSourceRel}`)
  for (const arch of ptxArchitectures) {
    const rel = ptxRelPath(arch)
    lines.push(`${sha256(readLf(resolve(crateDir, rel)))}  ${rel}`)
  }
  return lines.join('\n') + '\n'
}

export function checkPtxStamp(): boolean {
  if (!existsSync(stampPath)) return false
  for (const arch of ptxArchitectures) {
    if (!existsSync(resolve(crateDir, ptxRelPath(arch)))) return false
  }
  const stamp = readLf(stampPath)
  const firstLine = stamp.split('\n', 1)[0]
  if (!firstLine.startsWith('# ')) return false
  const compilerLabel = firstLine.slice(2).split(' --')[0]
  return stamp === expectedStamp(compilerLabel)
}

async function compileKernels(): Promise<{compiler: string, cubinPaths: {cc: number, arch: string, path: string}[]}> {
  const nvcc = findNvcc()
  const nvrtcPath = nvcc ? undefined : findNvrtc()
  if (!nvcc && !nvrtcPath) {
    throw Error('Neither nvcc nor NVRTC (ORBCRAFT_NVRTC / torch/lib / nvidia-cuda-nvrtc) was found')
  }

  mkdirSync(ptxDir, {recursive: true})
  mkdirSync(buildDir, {recursive: true})

  const srcText = readLf(kernelSourcePath)
  let compilerLabel = ''
  const cubinPaths: {cc: number, arch: string, path: string}[] = []

  if (nvcc) {
    const ver = execFileSync(nvcc, ['--version'], {encoding: 'utf8'}).match(/release ([\d.]+)/)?.[1] ?? '?'
    compilerLabel = `nvcc ${ver}`
    for (const arch of ptxArchitectures) {
      const out = resolve(crateDir, ptxRelPath(arch))
      execFileSync(nvcc, ['-ptx', `-arch=${arch}`, ...nvrtcOptions, kernelSourcePath, '-o', out], {stdio: 'inherit'})
      writeFileSync(out, readLf(out).replace(/[ \t]+$/gm, '').trimEnd() + '\n')
    }
    for (const c of cubinArchitectures) {
      const out = resolve(buildDir, `m1_periodic.${c.arch}.cubin`)
      try {
        execFileSync(nvcc, ['-cubin', `-arch=${c.arch}`, ...nvrtcOptions, kernelSourcePath, '-o', out], {stdio: 'inherit'})
        cubinPaths.push({cc: c.cc, arch: c.arch, path: out})
      } catch {}
    }
  } else {
    const rtc = await openNvrtc(nvrtcPath!)
    let releaseTag = rtc.version
    for (const arch of ptxArchitectures) {
      const bytes = rtc.compile(srcText, 'm1_periodic.cu', [`--gpu-architecture=${arch}`, ...nvrtcOptions], false)
      const ptxText = Buffer.from(bytes).toString('utf8')
      const m = ptxText.match(/release ([\d.]+)/)
      if (m) releaseTag = m[1]
      writeFileSync(resolve(crateDir, ptxRelPath(arch)), ptxText.replace(/[ \t]+$/gm, '').trimEnd() + '\n')
    }
    compilerLabel = `nvrtc ${releaseTag}`
    for (const c of cubinArchitectures) {
      const out = resolve(buildDir, `m1_periodic.${c.arch}.cubin`)
      try {
        const bytes = rtc.compile(srcText, 'm1_periodic.cu', [`--gpu-architecture=${c.arch}`, ...nvrtcOptions], true)
        writeFileSync(out, bytes)
        cubinPaths.push({cc: c.cc, arch: c.arch, path: out})
      } catch {}
    }
  }

  writeFileSync(stampPath, expectedStamp(compilerLabel))
  return {compiler: compilerLabel, cubinPaths}
}

function formatByteArray(bytes: Uint8Array, indent = '  '): string {
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 16) {
    const slice = bytes.subarray(i, Math.min(i + 16, bytes.length))
    chunks.push(indent + Array.from(slice, b => `0x${b.toString(16).padStart(2, '0')}`).join(', '))
  }
  return chunks.join(',\n')
}

function generateEmbeddedHeader() {
  mkdirSync(buildDir, {recursive: true})
  const lines: string[] = [
    '// Generated by native/radiation-cuda/build.ts. Do not edit by hand.',
    '#pragma once',
    '#include <cstddef>',
    '',
    'struct M1EmbeddedCubin {',
    '  int cc;',
    '  const char* target;',
    '  const unsigned char* data;',
    '  size_t size;',
    '};',
    '',
    'struct M1EmbeddedPtx {',
    '  int minCc;',
    '  const char* target;',
    '  const char* ptx;',
    '};',
    '',
  ]

  const activeCubins: {cc: number, arch: string, sym: string, size: number}[] = []
  for (const c of cubinArchitectures) {
    const p = resolve(buildDir, `m1_periodic.${c.arch}.cubin`)
    if (existsSync(p)) {
      const bytes = readFileSync(p)
      const sym = `M1_CUBIN_${c.arch.toUpperCase()}`
      lines.push(`static const unsigned char ${sym}[] = {\n${formatByteArray(bytes)}\n};`)
      lines.push('')
      activeCubins.push({cc: c.cc, arch: c.arch, sym, size: bytes.length})
    }
  }

  lines.push(`static const M1EmbeddedCubin M1_EMBEDDED_CUBINS[] = {`)
  if (activeCubins.length === 0) {
    lines.push('  {0, "", nullptr, 0}')
  } else {
    for (const c of activeCubins) {
      lines.push(`  {${c.cc}, "${c.arch}", ${c.sym}, ${c.size}},`)
    }
  }
  lines.push('};')
  lines.push(`static constexpr size_t M1_EMBEDDED_CUBIN_COUNT = ${activeCubins.length};`)
  lines.push('')

  const ptxEntries: {minCc: number, arch: string, sym: string}[] = []
  for (const arch of ptxArchitectures) {
    const minCc = Number(arch.replace('compute_', ''))
    const sym = `M1_PTX_${arch.toUpperCase()}`
    const raw = Buffer.concat([Buffer.from(readLf(resolve(crateDir, ptxRelPath(arch))), 'utf8'), Buffer.from([0])])
    lines.push(`static const unsigned char ${sym}[] = {\n${formatByteArray(raw)}\n};`)
    lines.push('')
    ptxEntries.push({minCc, arch, sym})
  }

  lines.push('static const M1EmbeddedPtx M1_EMBEDDED_PTXS[] = {')
  for (const p of ptxEntries) {
    lines.push(`  {${p.minCc}, "${p.arch}", reinterpret_cast<const char*>(${p.sym})},`)
  }
  lines.push('};')
  lines.push(`static constexpr size_t M1_EMBEDDED_PTX_COUNT = ${ptxEntries.length};`)
  lines.push('')

  writeFileSync(resolve(buildDir, 'm1_embedded_kernels.h'), lines.join('\n'))
}

function findMsvcToolchain() {
  const vswhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe'
  let vsRoot = ''
  if (existsSync(vswhere)) {
    try {
      vsRoot = execFileSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], {encoding: 'utf8'}).trim()
    } catch {}
  }
  if (!vsRoot) {
    for (const year of ['18', '2022', '2019']) {
      for (const ed of ['Community', 'Professional', 'Enterprise', 'BuildTools']) {
        const cand = `C:\\Program Files\\Microsoft Visual Studio\\${year}\\${ed}`
        if (existsSync(cand)) { vsRoot = cand; break }
      }
      if (vsRoot) break
    }
  }
  if (!vsRoot) throw Error('Visual Studio C++ toolchain not found')

  const msvcBase = join(vsRoot, 'VC', 'Tools', 'MSVC')
  const msvcVers = readdirSync(msvcBase).filter(v => existsSync(join(msvcBase, v, 'bin', 'Hostx64', 'x64', 'cl.exe'))).sort()
  if (msvcVers.length === 0) throw Error(`No Hostx64/x64 cl.exe found under ${msvcBase}`)
  const msvcDir = join(msvcBase, msvcVers.at(-1)!)

  const sdkRoot = 'C:\\Program Files (x86)\\Windows Kits\\10'
  const sdkIncBase = join(sdkRoot, 'Include')
  const sdkLibBase = join(sdkRoot, 'Lib')
  const sdkVers = readdirSync(sdkIncBase)
    .filter(v => existsSync(join(sdkIncBase, v, 'ucrt')) && existsSync(join(sdkLibBase, v, 'um', 'x64', 'kernel32.lib')))
    .sort()
  if (sdkVers.length === 0) throw Error(`No Windows 10/11 SDK found under ${sdkRoot}`)
  const sdkVer = sdkVers.at(-1)!

  return {
    cl: join(msvcDir, 'bin', 'Hostx64', 'x64', 'cl.exe'),
    includes: [
      join(msvcDir, 'include'),
      join(sdkIncBase, sdkVer, 'ucrt'),
      join(sdkIncBase, sdkVer, 'um'),
      join(sdkIncBase, sdkVer, 'shared'),
    ],
    libDirs: [
      join(msvcDir, 'lib', 'x64'),
      join(sdkLibBase, sdkVer, 'ucrt', 'x64'),
      join(sdkLibBase, sdkVer, 'um', 'x64'),
    ],
    msvcVersion: msvcVers.at(-1)!,
    sdkVersion: sdkVer,
  }
}

function buildExecutable() {
  const tc = findMsvcToolchain()
  mkdirSync(buildDir, {recursive: true})
  const args = [
    '/nologo',
    '/O2',
    '/fp:precise',
    '/std:c++17',
    '/EHsc',
    '/W4',
    '/DNDEBUG',
    `/I${buildDir}`,
    `/I${resolve(crateDir, 'src')}`,
    ...tc.includes.map(d => `/I${d}`),
    `/Fo${buildDir}\\`,
    resolve(crateDir, 'src', 'm1_cuda.cpp'),
    resolve(crateDir, 'src', 'main.cpp'),
    '/link',
    ...tc.libDirs.map(d => `/LIBPATH:${d}`),
    'kernel32.lib',
    `/OUT:${exePath}`,
  ]
  execFileSync(tc.cl, args, {cwd: crateDir, stdio: 'inherit'})
  return tc
}

const mode = process.argv[2] ?? 'all'
if (mode === 'check') {
  if (!checkPtxStamp()) {
    throw Error('PTX stamp mismatch or missing PTX. Run bun native/radiation-cuda/build.ts ptx')
  }
  console.log('PTX check OK')
} else if (mode === 'ptx') {
  const {compiler, cubinPaths} = await compileKernels()
  console.log(`Compiled PTX (${compiler}) and ${cubinPaths.length} CUBIN(s)`)
} else if (mode === 'all' || mode === 'exe') {
  let kernelInfo = 'verified cached PTX'
  const needCubin = cubinArchitectures.some(c => !existsSync(resolve(buildDir, `m1_periodic.${c.arch}.cubin`)))
  const cubinStale = cubinArchitectures.some(c => {
    const p = resolve(buildDir, `m1_periodic.${c.arch}.cubin`)
    return !existsSync(p) || statSync(p).mtimeMs < statSync(kernelSourcePath).mtimeMs
  })
  if (!checkPtxStamp() || (needCubin || cubinStale)) {
    try {
      const {compiler, cubinPaths} = await compileKernels()
      kernelInfo = `${compiler} (${ptxArchitectures.length} PTX, ${cubinPaths.length} CUBIN)`
    } catch (e) {
      if (!checkPtxStamp()) throw e
      kernelInfo = 'verified cached PTX (NVRTC/nvcc not present for CUBIN)'
    }
  }
  generateEmbeddedHeader()
  const tc = buildExecutable()
  console.log(`Built ${exePath} (MSVC ${tc.msvcVersion}, SDK ${tc.sdkVersion}, kernels: ${kernelInfo})`)
} else {
  throw Error('Usage: bun native/radiation-cuda/build.ts [all|ptx|check|exe]')
}
