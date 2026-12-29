const messages = {
  specialistLabel: ['Fachchat', 'Specialist chat', '专业聊天'],
  setup: ['Fachchat einrichten', 'Set up a specialist chat', '设置专业聊天'],
  search: ['Gespräche suchen', 'Search conversations', '搜索对话'],
  clear: ['Suche löschen', 'Clear search', '清除搜索'],
  noMatch: [
    'Kein passendes Gespräch.',
    'No matching conversations.',
    '没有匹配的对话。',
  ],
  offline: [
    'Antwort derzeit nicht verfügbar. Dein Entwurf bleibt in diesem Chat.',
    'No reply available right now. Your draft is still in this chat.',
    '暂时无法回复。草稿仍保留在此对话中。',
  ],
  history: ['Nachrichtenverlauf', 'Message history', '消息记录'],
  content: ['Inhalt der Textdatei', 'Text file contents', '文本文件内容'],
  pick: ['Textdatei auswählen', 'Choose text file', '选择文本文件'],
  wrongFile: [
    'Nur lesbare UTF-8-Textdateien (.txt) bis 8 KB.',
    'Choose a UTF-8 text file (.txt) up to 8 KB.',
    '请选择不超过 8 KB 的 UTF-8 文本文件 (.txt)。',
  ],
  notice: [
    'Beim Senden werden Dateiname und Text mit deiner Frage übermittelt.',
    'Sending shares the file name and text with your question.',
    '发送时将同时提交文件名、文本和你的问题。',
  ],
  confirmText: ['Text beifügen', 'Attach text', '附上文本'],
  preview: ['Textvorschau', 'Text preview', '文本预览'],
  remove: ['Text entfernen', 'Remove text', '移除文本'],
  welcome: [
    'Stelle eine Frage oder beschreibe dein Anliegen.',
    'Ask a question or describe what you need.',
    '提问或描述你的需求。',
  ],
  specialist: [
    'Stelle deine Frage direkt in diesem Fachchat.',
    'Ask your question in this specialist chat.',
    '在此专业聊天中直接提问。',
  ],
  empty: [
    'Für dich ist noch kein Chat freigegeben.',
    'You do not have access to any chats yet.',
    '你还没有可用的聊天。',
  ],
  links: [
    'Links bleiben im Gespräch als Text sichtbar.',
    'Links are shown as plain text in this conversation.',
    '链接在此对话中以纯文本显示。',
  ],
  stop: ['Warten beenden', 'Stop waiting', '停止等待'],
  sending: [
    'Antwort wird vorbereitet …',
    'Preparing a reply…',
    '正在准备回复…',
  ],
  uncertain: [
    'Keine Bestätigung erhalten. Du kannst dieselbe Nachricht erneut versuchen.',
    'No confirmation received. You can retry the same message.',
    '未收到确认。你可以重试同一条消息。',
  ],
  chats: ['Gespräche', 'Conversations', '对话'],
  home: ['Hauptchat', 'Main chat', '主聊天'],
  team: ['Fachchats', 'Specialist chats', '专业聊天'],
  logout: ['Abmelden', 'Sign out', '退出登录'],
  back: ['Zurück zu den Gesprächen', 'Back to conversations', '返回对话'],
  question: ['Wie kann ich helfen?', 'How can I help?', '我能帮你什么？'],
  write: ['Nachricht schreiben', 'Write a message', '输入消息'],
  send: ['Senden', 'Send', '发送'],
  loading: [
    'Gespräch wird geladen …',
    'Loading conversation…',
    '正在加载对话…',
  ],
  unavailable: [
    'Das Gespräch ist nicht verfügbar.',
    'This conversation is unavailable.',
    '此对话不可用。',
  ],
  retry: ['Erneut versuchen', 'Try again', '重试'],
  you: ['Du', 'You', '你'],
} as const;

export function officeChatText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof messages) => messages[key][index];
}
export type ChatText = ReturnType<typeof officeChatText>;
