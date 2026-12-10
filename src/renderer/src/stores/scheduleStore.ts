import { create } from 'zustand'
import type { ScheduleState } from '@shared/schedule'

interface ScheduleStoreState {
  /** The schedule as the main process last reported it. Null until the first answer arrives. */
  state: ScheduleState | null
  setState: (state: ScheduleState) => void
}

export const useScheduleStore = create<ScheduleStoreState>()((set) => ({
  state: null,
  setState: (state) => set({ state })
}))
