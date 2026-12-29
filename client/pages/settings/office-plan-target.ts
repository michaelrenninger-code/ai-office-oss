import { createContext } from 'react';
export const PlanTarget = createContext<{
  record?: (label: string, value: string) => void;
  host: HTMLDivElement | null;
  track: (pending: boolean) => void;
} | null>(null);
