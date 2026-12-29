// Inputs are projections of authorized records, never a client-supplied grant.
// Re-read the records and check write access separately before applying a proposal.
interface Scope {
  tenantId: string;
  profileId: string;
  sourceId: string;
  numberRangeId: string;
  customerNumber: string;
  plantId?: string;
}

interface Original extends Scope {
  accountId: string;
  messageId: string;
  documentId: string;
  location: string;
  sender: string;
  orderNumber: string;
  lineNumber: string;
  receivedAt: number;
}

interface OrderLine extends Scope {
  relationshipId: string;
  companyId: string;
  contactId: string;
  contactCompanyId: string;
  roleAddress: string;
  contactActive: boolean;
  validFrom: number;
  validUntil?: number;
  orderNumber: string;
  orderId: string;
  lineNumber: string;
  lineId: string;
  tableId: string;
  requestedDateFieldId: string;
  confirmedDateFieldId: string;
  confirmedDate: string | null;
}

function present(...values: string[]) {
  return values.every(
    (value) => typeof value === 'string' && value.trim().length > 0,
  );
}

function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function proposeDeliveryDate(
  original: Original,
  lines: readonly OrderLine[],
  requestedDate: string,
) {
  const {
    tenantId,
    profileId,
    sourceId,
    numberRangeId,
    customerNumber,
    plantId,
    accountId,
    messageId,
    documentId,
    location,
    sender,
    orderNumber,
    lineNumber,
    receivedAt,
  } = original;
  if (
    !present(
      tenantId,
      profileId,
      sourceId,
      numberRangeId,
      customerNumber,
      accountId,
      messageId,
      documentId,
      location,
      sender,
      orderNumber,
      lineNumber,
    ) ||
    !Number.isSafeInteger(receivedAt) ||
    !validDate(requestedDate) ||
    !/^[^@\s]+@[^@\s]+$/.test(sender)
  ) {
    return { kind: 'clarify', reason: 'invalidEvidence' } as const;
  }
  const matches = lines.filter(
    (row) =>
      row.tenantId === tenantId &&
      row.profileId === profileId &&
      row.sourceId === sourceId &&
      row.numberRangeId === numberRangeId &&
      row.customerNumber === customerNumber &&
      row.plantId === plantId &&
      (plantId === undefined || present(plantId)) &&
      row.validFrom <= receivedAt &&
      (row.validUntil === undefined || receivedAt < row.validUntil) &&
      row.orderNumber === orderNumber &&
      row.lineNumber === lineNumber,
  );
  const [row] = matches;
  if (!row || matches.length !== 1)
    return { kind: 'clarify', reason: row ? 'ambiguous' : 'missing' } as const;
  if (
    !row.contactActive ||
    row.contactCompanyId !== row.companyId ||
    row.roleAddress !== sender ||
    !present(
      row.companyId,
      row.relationshipId,
      row.contactId,
      row.orderId,
      row.lineId,
      row.tableId,
      row.requestedDateFieldId,
      row.confirmedDateFieldId,
    ) ||
    row.requestedDateFieldId === row.confirmedDateFieldId
  ) {
    return { kind: 'clarify', reason: 'conflict' } as const;
  }
  return {
    kind: 'proposal',
    original: { ...original },
    relationshipId: row.relationshipId,
    companyId: row.companyId,
    contactId: row.contactId,
    plantId: row.plantId,
    orderId: row.orderId,
    confirmedDate: row.confirmedDate,
    target: {
      tableId: row.tableId,
      rowId: row.lineId,
      fieldId: row.requestedDateFieldId,
      value: requestedDate,
    },
  } as const;
}
