import { useApiClient } from '@nocobase/app-client';
import {
  AuthorizationClient,
  type AuthorizationRequirement,
} from '@nocobase/app-plugin-authorization/client';
import { useChatPanel } from '@nocobase/app-plugin-agents/client/chat';
import { useAuthentication } from '@nocobase/app-plugin-authentication/client';
import { useDemoMode } from '@nocobase/app-plugin-demo-mode/client';
import { Sparkles } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useLocation } from 'react-router';
import { Button } from '#components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '#components/ui/popover';
import { Textarea } from '#components/ui/textarea';
import { useRouteAccess, useRouteTrail } from '../../routing/route-context.js';
import { settingsCapability } from '../../routing/settings-capability.js';
import { routeKey } from '../../routing/route-navigation.js';
import {
  settingsAssistantPage,
  type SettingsAssistantPage,
} from '../../../server/providers/crm-agents/assistant-settings-pages.js';
import {
  contextOf,
  modelKey,
  useAssistantModelChoices,
  useCrmSubmit,
  type ModelChoice,
} from './agent-chat/ask.js';
import {
  useCrmText,
  useLiveSessionUserId,
  useMetadata,
  type Metadata,
} from './api.js';

const questionLabel: Readonly<Record<string, string>> = {
  de: 'KI zu dieser Seite fragen',
  en: 'Ask AI about this page',
  zh: '向 AI 询问此页面',
};

export function SettingsAssistantDock(): ReactElement | null {
  const location = useLocation();
  const trail = useRouteTrail();
  const { denied, loading } = useRouteAccess();
  const active = trail.findLast(({ route }) => Boolean(route.componentLoader));
  const binding = active && settingsAssistantPage(active.route.path);
  if (
    !active ||
    !binding ||
    !trail.some(
      ({ route }) =>
        route.surface === 'systemSettings' ||
        route.surface === 'personalSettings',
    ) ||
    loading ||
    trail.some(({ route }) => denied.has(routeKey(route)))
  )
    return null;

  const checks = trail.flatMap(({ route }) => {
    const extra = settingsCapability(route);
    return [
      ...(route.componentLoader && route.authz !== 'skip' ? [route.authz] : []),
      ...(extra ? [extra] : []),
    ];
  });
  // Send the registered path pattern as the only page context.
  return (
    <SettingsAssistantEntry
      key={location.key}
      route={active.route.path}
      checks={checks}
      binding={binding}
    />
  );
}

function SettingsAssistantEntry({
  route,
  checks,
  binding,
}: {
  route: string;
  checks: readonly AuthorizationRequirement[];
  binding: SettingsAssistantPage;
}): ReactElement | null {
  const { session, isPending } = useAuthentication();
  const liveUserId = useLiveSessionUserId();
  const { data: meta, isError, isPlaceholderData } = useMetadata();
  const readySession = !isPending && session && session.user.id === liveUserId;
  const currentWorkspace =
    readySession &&
    !isError &&
    !isPlaceholderData &&
    meta?.userId === liveUserId;
  const demo = useDemoMode();
  const panel = useChatPanel();
  const [model] = useAssistantModelChoices(
    Boolean(currentWorkspace && meta?.chat && !demo),
  );
  const { text, language } = useCrmText();
  if (
    !readySession ||
    !currentWorkspace ||
    !meta ||
    panel.open ||
    meta.settings.assistantDock === false ||
    meta.assistantSwitch === false ||
    (meta.assistant && !meta.chat)
  )
    return null;

  const allowedModel = !demo && meta.assistant && meta.chat ? model : undefined;
  const label = questionLabel[language.split('-')[0]] ?? questionLabel.en;
  return (
    <div data-office-settings-question='' className='pointer-events-none absolute inset-x-0 bottom-16 z-20 flex justify-end px-3'>
      <Popover key={session.session.id}>
        <PopoverTrigger
          render={
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='pointer-events-auto rounded-full bg-card shadow-sm'
            />
          }
        >
          <Sparkles aria-hidden className='size-4 text-primary' />
          {label}
        </PopoverTrigger>
        <PopoverContent
          side='top'
          align='end'
          className='w-80 max-w-[calc(100vw-1.5rem)]'
        >
          <PopoverTitle>{label}</PopoverTitle>
          {allowedModel ? (
            <SettingsQuestion
              key={modelKey(allowedModel)}
              route={route}
              checks={checks}
              source={binding.source}
              userId={session.user.id}
              model={allowedModel}
              label={label}
            />
          ) : (
            <PopoverDescription>
              {text(demo ? 'agentPanel.demoSite' : 'agentChat.offline.noModel')}
            </PopoverDescription>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

type QuestionError =
  | 'agentPanel.sendFailed'
  | 'errors.forbidden'
  | 'errors.unauthorized'
  | 'agentChat.offline.noModel';

function SettingsQuestion({
  route,
  checks,
  source,
  userId,
  model,
  label,
}: {
  route: string;
  checks: readonly AuthorizationRequirement[];
  source: string;
  userId: string;
  model: ModelChoice;
  label: string;
}): ReactElement {
  const { text } = useCrmText();
  const api = useApiClient();
  const { client: authentication } = useAuthentication();
  const submit = useCrmSubmit();
  const panel = useChatPanel();
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<QuestionError>();
  const blocked = Boolean(error && error !== 'agentPanel.sendFailed');
  const inFlight = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function send() {
    const content = value.trim();
    if (!active.current || inFlight.current || blocked || !content) return;
    inFlight.current = true;
    setPending(true);
    setError(undefined);
    const fail = (reason: QuestionError = 'agentPanel.sendFailed') => {
      if (!active.current) return;
      setError(reason);
      setPending(false);
      inFlight.current = false;
    };
    try {
      // The shell's snapshot can still be valid in this tab after the server
      // changed a grant. Read a fresh snapshot without resetting the shell.
      const authorization = new AuthorizationClient(api);
      const [allowed, result] = await Promise.all([
        Promise.all(checks.map((check) => authorization.can(check))),
        api.request<{ data: Metadata }>({ path: 'workspace' }),
      ]);
      if (!active.current) return;
      const { data: workspace } = result;
      if (
        workspace.userId !== userId ||
        authentication.useSession.get().data?.user.id !== userId
      )
        return fail('errors.unauthorized');
      if (
        allowed.includes(false) ||
        workspace.settings.assistantDock === false ||
        workspace.assistantSwitch === false
      )
        return fail('errors.forbidden');
      if (
        !workspace.chat ||
        !workspace.assistantModels?.includes(modelKey(model))
      )
        return fail('agentChat.offline.noModel');

      const submitted = submit({
        content,
        context: contextOf(route, []),
        attachments: [],
        conversationId: null,
        source,
        model,
        created: ({ id }) => {
          if (!active.current) return;
          panel.clearPinned();
          panel.openChat({ conversationId: id, view: 'chat' });
          panel.focusComposer();
        },
        failed: fail,
      });
      if (!submitted) fail();
    } catch {
      fail();
    }
  }

  return (
    <form
      className='grid gap-2'
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
        aria-label={label}
        rows={3}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        disabled={pending || blocked}
      />
      {error ? <p role='alert'>{text(error)}</p> : null}
      <Button
        type='submit'
        className='justify-self-end'
        size='sm'
        disabled={pending || blocked || !value.trim()}
      >
        {text('send')}
      </Button>
    </form>
  );
}
