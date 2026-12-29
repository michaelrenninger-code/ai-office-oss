import { createContext, type ComponentType, type Ref } from 'react';

// Embedded editors can run outside the application router. Only the shell owns route prompts.
export interface ShellDraftProps {
  dirty: boolean;
  busy: boolean;
  approved: Ref<(proceed: () => void) => void>;
}
export const ShellDraft = createContext<ComponentType<ShellDraftProps> | null>(
  null,
);
