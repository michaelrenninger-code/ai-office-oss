const text = {
  instruction: ['Gespeicherte Anweisung', 'Saved instruction', '已保存的指令'],
  flow: ['Ablauffassung', 'Flow revision', '流程版本'],
  unavailable: [
    'Für diesen Auftrag ist keine Anweisungsprüfung verfügbar.',
    'Instruction review is unavailable for this request.',
    '此请求无法进行指令检查。',
  ],
  stale: [
    'Auftrag oder Regeln wurden geändert. Prüfe den aktuellen Stand erneut.',
    'The request or its rules have changed. Check the current version again.',
    '请求或规则已更改，请重新检查当前版本。',
  ],
  ruleConflict: [
    'Freigegebene Regeln widersprechen sich. Prüfe die betroffenen Vorgaben.',
    'Approved rules disagree. Review the applicable rules.',
    '已批准的规则互相矛盾，请检查适用规则。',
  ],
  knowledgeUnavailable: [
    'Pflichtwissen ist für diesen Auftrag gesperrt.',
    'Required knowledge is restricted for this request.',
    '此请求的必需知识受限。',
  ],
  instructionConflict: [
    'Die gespeicherte Anweisung widerspricht der Freigabe.',
    'The saved instruction conflicts with the approval.',
    '已保存的指令与批准不符。',
  ],
};
export function instructionReviewText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return (key: keyof typeof text) => text[key][index];
}
