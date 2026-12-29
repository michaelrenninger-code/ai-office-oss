import { createContext, type ReactNode } from 'react';
export const MailLinksContext = createContext<
  | ((
      id: string | undefined,
      detail: boolean,
      addresses: readonly string[],
    ) => ReactNode)
  | null
>(null);
