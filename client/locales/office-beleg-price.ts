import type { PriceIssue } from '../../server/providers/crm/office-beleg-target.js';

const labels = {
  status: [
    'Kaufmännische Gegenprobe · zur Prüfung',
    'Commercial check · for review',
    '商务核对 · 待审核',
  ],
  sources: ['Fundstellen anzeigen', 'Show sources', '查看来源'],
  priceSource: ['Bestellpreis', 'Order price', '订购价格'],
  deliverySource: ['Teillieferung', 'Partial delivery', '部分交付'],
  invoiced: ['Rechnungsbetrag', 'Invoice amount', '发票金额'],
  credited: ['Gutschrift', 'Credit', '贷项'],
  invoiceNet: [
    'Rechnungsbetrag nach Gutschrift',
    'Invoice amount after credit',
    '扣除贷项后的发票金额',
  ],
  against: ['Zur Rechnungsposition', 'Applied to invoice line', '对应发票行'],
  quantityField: ['Menge', 'Quantity', '数量'],
  unitField: ['Einheit', 'Unit', '单位'],
  amountField: ['Betrag', 'Amount', '金额'],
  currencyField: ['Währung', 'Currency', '币种'],
  clarification: [
    'Kaufmännische Klärung erforderlich',
    'Commercial clarification required',
    '需要澄清商务数据',
  ],
} as const;

const reasons = {
  assignment: [
    'Original und Bestellposition eindeutig zuordnen.',
    'Confirm which order line belongs to the original.',
    '请确认原件对应的订单行。',
  ],
  storno: [
    'Storno prüfen und den gültigen Stand bestätigen.',
    'Review the cancellation and confirm the current version.',
    '请核对取消记录并确认当前版本。',
  ],
  drawing: [
    'Zeichnungsfassung prüfen.',
    'Check the drawing revision.',
    '请核对图纸版本。',
  ],
  currency: [
    'Währung oder Umrechnung klären.',
    'Clarify the currency or conversion.',
    '请确认币种或换算规则。',
  ],
  delivery: [
    'Liefermenge, Einheit oder Korrekturkette klären.',
    'Clarify the delivered quantity, unit, or correction history.',
    '请确认交付数量、单位或更正链。',
  ],
  settlement: [
    'Rechnung und Gutschrift betrags- und positionsgenau abgleichen.',
    'Match invoice and credit amounts and line references.',
    '请逐行核对发票与贷项的金额和引用。',
  ],
  source: [
    'Original, Fassung oder Fundstelle erneut prüfen.',
    'Recheck the original, version, or source location.',
    '请重新核对原件、版本或来源位置。',
  ],
  threshold: ['Grenzwert prüfen.', 'Check the threshold.', '请核对阈值。'],
  pricing: [
    'Bestellwerte oder Preisbasis abgleichen.',
    'Check the order values or price basis.',
    '请核对订单值或计价基准。',
  ],
} satisfies Record<PriceIssue['reason'], readonly [string, string, string]>;

export function belegPriceText(language: string) {
  const index = language.startsWith('de')
    ? 0
    : language.startsWith('zh')
      ? 2
      : 1;
  return {
    label: (key: keyof typeof labels) => labels[key][index],
    reason: (key: PriceIssue['reason']) => reasons[key][index],
  };
}
