import { availableParallelism, freemem } from 'node:os'
import { availableMemory } from 'node:process'
import { spawn } from 'node:child_process'

const MiB = 1024 ** 2
// The host still needs memory for the kernel, Docker and serving requests.
// A small container on a healthy host doesn't need to reserve this twice.
const hostReserve = 272 * MiB

// BuildKit starts each RUN in a new container. Recheck after each dependency
// installation, counting both the builder's cgroup and remaining host memory.
export function budget(bytes, cpus, hostBytes = freemem()) {
  const free = Math.floor(Math.min(bytes, hostBytes) / MiB)
  if (hostBytes < 640 * MiB) throw Error('主机可用内存不足 640 MiB。请释放内存后重新构建。')
  if (free < 448) throw Error('构建容器可用内存不足 448 MiB。请提高构建内存限额。')
  const workers = Math.min(cpus, free < 1024 ? 1 : free < 2048 ? 2 : free < 4096 ? 4 : 8)
  const heap = free < 1024 ? 128 : Math.min(2048, Math.floor(free / 256) * 128)
  return { free, workers, heap, sockets: Math.min(12, workers * 3) }
}

function run(command, args) {
  const { free, workers, heap, sockets } = budget(availableMemory(), availableParallelism())
  console.log(
    `Orbit build · ${free} MiB available · workers=${workers} · heap=${heap} MiB · sockets=${sockets}`,
  )
  const child = spawn(command, args, {
    detached: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...(free < 1024 && { MALLOC_ARENA_MAX: '2', MALLOC_TRIM_THRESHOLD_: '131072' }),
      NODE_OPTIONS: '--max-old-space-size=' + heap + (free < 1024 ? ' --max-semi-space-size=2' : ''),
      RAYON_NUM_THREADS: String(workers),
      TOKIO_WORKER_THREADS: String(workers),
      UV_THREADPOOL_SIZE: String(workers),
      npm_config_maxsockets: String(sockets),
    },
  })

  // V8's heap limit does not cover native bundler allocations. Protect other
  // services if host memory drops substantially during this particular step.
  const monitor = setInterval(() => {
    if (freemem() >= hostReserve) return
    clearInterval(monitor)
    console.error(`Orbit 构建已停止，主机可用内存低于 ${hostReserve / MiB} MiB。请释放内存后重试。`)
    process.kill(-child.pid, 'SIGKILL')
  }, 100)
  child.on('exit', (code) => {
    clearInterval(monitor)
    process.exitCode = code ?? 1
  })
}

if (import.meta.main) {
  try {
    run(process.argv[2], process.argv.slice(3))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
