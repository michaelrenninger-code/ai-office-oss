const en = {
  source: 'Original message',
  attachment: 'Review attachment',
  preview: 'Local preparation',
  recipient: 'Recipient',
  sender: 'Sender',
  account: 'Account',
  signature: 'Signature',
  withoutAttachment: 'Without attachment',
  noSignature: 'No signature',
  notSet: 'Unspecified',
  missingRecipient: 'Choose exactly one recipient.',
  blocked: 'Action or source is unavailable.',
  attachmentMissing:
    'The current context has no authorized attachment evidence.',
  back: 'Back',
};

export function mailPreviewText(language?: string): typeof en {
  if (language && !language.startsWith('de')) return en;
  return {
    source: 'Originalnachricht',
    attachment: 'Anhang prüfen',
    preview: 'Lokale Vorbereitung',
    recipient: 'Empfänger',
    sender: 'Absender',
    account: 'Konto',
    signature: 'Signatur',
    withoutAttachment: 'Ohne Anhang',
    noSignature: 'Ohne Signatur',
    notSet: 'Nicht angegeben',
    missingRecipient: 'Bitte genau einen Empfänger auswählen.',
    blocked: 'Aktion oder Quelle nicht freigegeben.',
    attachmentMissing:
      'Kein freigegebener Positionsnachweis im aktuellen Bezug.',
    back: 'Zurück',
  };
}
