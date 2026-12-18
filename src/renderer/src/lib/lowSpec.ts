/** Weak PCs (4 GB RAM or 4 threads or fewer) get a lighter look: no animation, no blur effects. */
export function isLowSpecPc(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const memory = nav.deviceMemory ?? 8
  const threads = nav.hardwareConcurrency || 8
  return memory <= 4 || threads <= 4
}
