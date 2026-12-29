import type { officeOriginalText } from '../../locales/office-original.js';
import type { OfficeOriginal } from './office-original-picker.js';

export function officeOriginalSummary(
  original: OfficeOriginal,
  language: string,
  copy: ReturnType<typeof officeOriginalText>,
) {
  const attachment = !!original.mail?.attachmentId;
  const time = original.calendar && Date.parse(original.calendar.start);
  const appointment =
    time !== undefined && Number.isFinite(time)
      ? new Intl.DateTimeFormat(language, {
          dateStyle: 'medium',
          timeStyle: 'short',
          timeZone: 'UTC',
        }).format(time) + ' UTC'
      : undefined;
  const version = original.version;
  const readableVersion =
    version.length <= 24 && !/^[a-f0-9]{12,}$/iu.test(version);
  return [
    copy(attachment ? 'attachment' : original.kind),
    appointment,
    readableVersion ? copy('version') + ' ' + version : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
}
