const words = {
  title: ['Anhänge', 'Attachments', '附件'],
  preview: ['Textvorschau', 'Preview text', '文本预览'],
  closePreview: ['Vorschau schließen', 'Close preview', '关闭预览'],
  previewError: [
    'Textvorschau nicht verfügbar. Du kannst die Datei herunterladen.',
    'Text preview unavailable. You can download the file.',
    '无法预览文本。你可以下载文件。',
  ],
  download: ['Herunterladen', 'Download', '下载'],
  downloadNamed: [
    'Anhang herunterladen · {file}',
    'Download attachment · {file}',
    '下载附件 · {file}',
  ],
  loading: [
    'Anhang wird geladen …',
    'Downloading attachment …',
    '正在下载附件…',
  ],
  failed: [
    'Der Anhang konnte nicht geladen werden. Versuche es erneut.',
    'The attachment could not be downloaded. Try again.',
    '无法下载附件。请重试。',
  ],
  unavailable: [
    'Die Anhänge sind derzeit nicht verfügbar. Öffne das Original erneut, um den Zugriff zu prüfen.',
    'Attachments are currently unavailable. Reopen the original to check access.',
    '附件暂时不可用。请重新打开原始邮件以检查访问权限。',
  ],
  noDownload: [
    'Der Download ist in dieser Ansicht nicht verfügbar.',
    'Downloads are unavailable in this view.',
    '此视图不支持下载。',
  ],
  omittedOne: [
    'Eine Datei konnte für diese Profilansicht nicht bereitgestellt werden.',
    'One file could not be made available in this profile view.',
    '此档案视图无法提供一份文件。',
  ],
  omittedMany: [
    '{count} Dateien konnten für diese Profilansicht nicht bereitgestellt werden.',
    '{count} files could not be made available in this profile view.',
    '此档案视图无法提供 {count} 份文件。',
  ],
} as const;

export function assignedMailAttachmentText(language?: string) {
  const column = language?.startsWith('zh')
    ? 2
    : language?.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof words) => words[key][column];
}
