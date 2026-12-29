import { useTranslation } from '@nocobase/i18n/client';
import { useMemo } from 'react';
import { toText, useCrmText } from './api.js';

export function useRecordMailLabels() {
  const { text } = useCrmText();
  const { t } = useTranslation('@nocobase/app-plugin-mail');
  return useMemo(
    () => ({
      attachmentCount: (count: number) =>
        t('workspace.attachmentCount', {
          count,
          defaultValue: '{{count}} attachments',
        }),
      conversation: (count: number) =>
        t('workspace.conversation', {
          count,
          defaultValue: '{{count}} messages',
        }),
      loadMore: t('workspace.loadEarlier', { defaultValue: 'Load earlier' }),
      noSubject: t('workspace.noSubject', { defaultValue: '(No subject)' }),
      selectMessage: t('workspace.selectMessage', {
        defaultValue: 'Select a message',
      }),
      unknownSender: t('workspace.unknownSender', {
        defaultValue: 'Unknown sender',
      }),
      labels: t('workspace.labels', { defaultValue: 'Labels' }),
      note: t('workspace.note', { defaultValue: 'Note' }),
      notePlaceholder: t('workspace.notePlaceholder', {
        defaultValue: 'Add a note',
      }),
      saveNote: t('workspace.saveNote', { defaultValue: 'Save note' }),
      todo: t('workspace.todo', { defaultValue: 'To do' }),
      close: toText(text('close')),
    }),
    [t, text],
  );
}
