const en = {
  preview: 'Preview spam quarantine',
  reconcile: 'Check quarantine status',
  restore: 'Return to original folder',
  quarantine: 'Move this message to quarantine',
  except: 'Keep as an exception',
  cancel: 'Close preview',
  mailbox: 'Mailbox',
  fromFolder: 'Current folder',
  toFolder: 'Destination folder',
  sender: 'From',
  recipient: 'To',
  subject: 'Subject',
  waiting: 'Checking message…',
  protected:
    'This message stays in place. Quarantine requires a direct incoming message.',
  unavailable: 'This mailbox or message is unavailable for quarantine.',
  changed:
    'The message or its folders changed. Open the message again to review it.',
  pending:
    'The move is blocked until the mailbox confirms where the message was filed.',
  excepted: 'This message is kept as an exception.',
  quarantined:
    'Message moved to AI Office Quarantine. Open it there to preview a return.',
  restored: 'Message returned to its original folder.',
  notRecorded: 'No quarantine action is recorded for this message.',
  confirmationUnverified:
    'The confirmation result is unknown. Check the quarantine status before continuing.',
  failed: 'The mailbox could not be checked. Try again.',
};
const de: typeof en = {
  preview: 'Spam-Quarantäne prüfen',
  reconcile: 'Quarantänestatus abgleichen',
  restore: 'In den ursprünglichen Ordner zurücklegen',
  quarantine: 'Diese Nachricht in Quarantäne verschieben',
  except: 'Als Ausnahme behalten',
  cancel: 'Vorschau schließen',
  mailbox: 'Postfach',
  fromFolder: 'Aktueller Ordner',
  toFolder: 'Zielordner',
  sender: 'Von',
  recipient: 'An',
  subject: 'Betreff',
  waiting: 'Nachricht wird geprüft …',
  protected:
    'Diese Nachricht bleibt im Ordner. Quarantäne ist nur für direkt empfangene Nachrichten verfügbar.',
  unavailable:
    'Für dieses Postfach oder diese Nachricht ist keine Quarantäne verfügbar.',
  changed:
    'Die Nachricht oder ihre Ordner haben sich geändert. Öffne die Nachricht erneut zur Prüfung.',
  pending: 'Die Verschiebung bleibt gesperrt, bis der Ablageort belegt ist.',
  excepted: 'Die Nachricht bleibt als Ausnahme erhalten.',
  quarantined:
    'Die Nachricht liegt in „AI Office Quarantine“. Öffne sie dort für die Vorschau zur Rücknahme.',
  restored: 'Die Nachricht liegt wieder im ursprünglichen Ordner.',
  notRecorded: 'Für diese Nachricht ist keine Quarantäneaktion verzeichnet.',
  confirmationUnverified:
    'Das Ergebnis der Bestätigung ist unklar. Gleiche zuerst den Quarantänestatus ab.',
  failed: 'Das Postfach ließ sich nicht prüfen. Versuche es erneut.',
};
const zh: typeof en = {
  preview: '预览垃圾邮件隔离',
  reconcile: '核对隔离状态',
  restore: '移回原文件夹',
  quarantine: '将此邮件移入隔离文件夹',
  except: '保留为例外',
  cancel: '关闭预览',
  mailbox: '邮箱',
  fromFolder: '当前文件夹',
  toFolder: '目标文件夹',
  sender: '发件人',
  recipient: '收件人',
  subject: '主题',
  waiting: '正在检查邮件…',
  protected: '此邮件会保留在原处。隔离仅适用于直接收到的邮件。',
  unavailable: '此邮箱或邮件暂不支持隔离。',
  changed: '邮件或文件夹已更改。请重新打开邮件以查看。',
  pending: '在邮箱确认邮件位置之前，移动将保持锁定。',
  excepted: '此邮件已作为例外保留。',
  quarantined:
    '邮件已移入 AI Office Quarantine。在该文件夹中打开邮件可预览还原。',
  restored: '邮件已移回原文件夹。',
  notRecorded: '此邮件没有隔离操作记录。',
  confirmationUnverified: '无法确认操作结果。请先核对隔离状态。',
  failed: '无法核对邮箱。请重试。',
};

export const mailQuarantineCopy = { en, de, zh } as const;
