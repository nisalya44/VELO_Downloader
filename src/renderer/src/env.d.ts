/// <reference types="vite/client" />
import type { VeloApi } from '@shared/types'

declare global {
  interface Window {
    velo: VeloApi
  }
}

export {}