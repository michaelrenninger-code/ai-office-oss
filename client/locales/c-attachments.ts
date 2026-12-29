const en = {
  files: 'Select attachments',
  guidance: 'Up to 10 files, 1 MB per file and 2 MB in total.',
  copy: 'The selected files will be stored as independent copies.',
  share:
    'The selected files remain linked to the source assignment. Removing this archive entry or withdrawing access ends the share.',
  download: 'Download attachment',
  previewPdf: 'Review PDF text',
  unavailable: 'Preview unavailable. Check access and reopen the profile.',
  tooLarge:
    'Text preview supports PDFs up to 512,000 bytes. Check the original file.',
  notice: 'Check against the original. OCR can misread dates and amounts.',
  page: 'Page',
  empty: 'No readable text',
  close: 'Close preview',
  confirm: 'Transfer selected text and attachments',
  revoke: 'Revoke share',
  confirmRevoke: 'Confirm revocation',
};
const de: typeof en = {
  files: 'Anhänge auswählen',
  guidance: 'Bis zu 10 Dateien, 1 MB je Datei und 2 MB insgesamt.',
  copy: 'Die ausgewählten Dateien werden als eigenständige Kopien gespeichert.',
  share:
    'Die ausgewählten Dateien bleiben mit der Quellzuordnung verknüpft. Beim Entfernen dieses Verlaufseintrags oder bei Zugriffsentzug endet die Freigabe.',
  download: 'Anhang herunterladen',
  previewPdf: 'PDF-Text prüfen',
  unavailable:
    'Vorschau nicht verfügbar. Bitte Zugriff prüfen und Profil erneut öffnen.',
  tooLarge:
    'Die Textvorschau unterstützt PDFs bis 512.000 Byte. Bitte die Originaldatei prüfen.',
  notice:
    'Mit dem Original vergleichen. Die Texterkennung kann Daten und Beträge falsch lesen.',
  page: 'Seite',
  empty: 'Kein lesbarer Text',
  close: 'Vorschau schließen',
  confirm: 'Text und ausgewählte Anhänge übernehmen',
  revoke: 'Freigabe widerrufen',
  confirmRevoke: 'Widerruf bestätigen',
};
const zh: typeof en = {
  files: '选择附件',
  guidance: '最多选择 10 个文件。每个文件限 1 MB，总量限 2 MB。',
  copy: '所选文件将保存为独立副本。',
  share:
    '所选文件仍与原始归属关联。移除此历史记录或撤销访问权限后，共享即结束。',
  download: '下载附件',
  previewPdf: '查看 PDF 文本',
  unavailable: '预览不可用。请检查权限并重新打开档案。',
  tooLarge: '文本预览仅支持不超过 512,000 字节的 PDF。请检查原件。',
  notice: '请与原件核对。文字识别可能误读日期和金额。',
  page: '页',
  empty: '没有可读文本',
  close: '关闭预览',
  confirm: '转移文本与所选附件',
  revoke: '撤销共享',
  confirmRevoke: '确认撤销',
};

export function archiveAttachmentText(locale: string) {
  switch (locale.split('-')[0]) {
    case 'de':
      return de;
    case 'zh':
      return zh;
    default:
      return en;
  }
}
