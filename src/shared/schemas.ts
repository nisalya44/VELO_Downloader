import { z } from 'zod'

const coordinate = z.number().int().min(0).max(32768)

/** Validates untrusted layout payloads arriving over IPC. */
export const pageBoundsSchema = z.strictObject({
  x: coordinate,
  y: coordinate,
  width: coordinate,
  height: coordinate
})