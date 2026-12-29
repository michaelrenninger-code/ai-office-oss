import {
  ClientApplicationContext,
  useClientApplication,
  type ClientApplication,
} from '@nocobase/app-client';
import {
  MailExtensionRegistry,
  type MailMessageAsideProps,
  type MailSlotDefinition,
  mailClientToken,
  mailExtensionsToken,
} from '@nocobase/app-plugin-mail/client';
import type { ServiceToken } from '@nocobase/service-provider';
import { useMemo, type ReactNode } from 'react';
import {
  useSessionMailClient,
  type MailAuthorizationStarted,
} from './mail-session-client.js';

export function MailSessionClient({
  children,
  messageAside,
  additionalMessageAside,
  onAuthorization,
}: {
  children: ReactNode;
  messageAside?: MailSlotDefinition<MailMessageAsideProps>;
  additionalMessageAside?: MailSlotDefinition<MailMessageAsideProps>;
  onAuthorization?: MailAuthorizationStarted;
}) {
  const app = useClientApplication();
  const mail = useSessionMailClient(onAuthorization);
  const scoped = useMemo(() => {
    const base =
      (messageAside || additionalMessageAside) &&
      app.services.has(mailExtensionsToken)
        ? app.services.resolve(mailExtensionsToken)
        : undefined;
    let extensions: typeof base;
    if (base) {
      const asides = new MailExtensionRegistry<
        MailSlotDefinition<MailMessageAsideProps>
      >('Mail message aside', (entry) => entry.name);
      for (const aside of base.slots.messageAside.list()) asides.add(aside);
      if (messageAside) asides.add(messageAside);
      if (additionalMessageAside) asides.add(additionalMessageAside);
      extensions = Object.create(base, {
        slots: { value: { ...base.slots, messageAside: asides } },
      }) as typeof base;
    }
    const services: ClientApplication['services'] = {
      has: app.services.has.bind(app.services),
      resolveIfCreated: <T,>(token: ServiceToken<T>) =>
        token === mailClientToken
          ? (mail as unknown as T)
          : extensions && token === mailExtensionsToken
            ? (extensions as unknown as T)
            : app.services.resolveIfCreated(token),
      resolve: <T,>(token: ServiceToken<T>) =>
        token === mailClientToken
          ? (mail as unknown as T)
          : extensions && token === mailExtensionsToken
            ? (extensions as unknown as T)
            : app.services.resolve(token),
    };
    return Object.create(app, {
      services: { value: services },
    }) as ClientApplication;
  }, [app, mail, messageAside, additionalMessageAside]);
  return (
    <ClientApplicationContext.Provider value={scoped}>
      {children}
    </ClientApplicationContext.Provider>
  );
}
