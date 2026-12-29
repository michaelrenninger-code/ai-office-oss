import { specimen } from './office-sales-fixture.js';
import { example } from './office-round-data.js';
// Two offline fixtures: an IMAP-style RFC 822 literal and a Graph-style JSON message.
// No OAuth, remote mailbox, network or mail transport.
export function exampleMail(id: number, reply: boolean) {
  const x = specimen(id),
    event = example(id);
  const mailbox = 'einkauf-test@office.invalid';
  const key = x.account + '|' + event.source.tracking;
  const subject = x.subject;
  const items = [
    [
      'M-' + id,
      '2027-01-04',
      'Ausgang',
      'Guten Tag ' +
        x.name +
        ',\n\n' +
        x.question +
        '\n\nFreundliche Grüße\nVertrieb',
    ],
    [event.mail, '2027-01-05', 'Abwesenheit', event.evidence],
  ];
  if (x.confirmed || reply)
    items.push([
      'P-' + id,
      '2027-01-08',
      'Persönlich',
      x.confirmed
        ? x.reply
        : 'Eine persönliche Antwort wurde manuell vermerkt. Der Wortlaut fehlt.',
    ]);
  return items.map(([ref, day, kind, body], n) => {
    const from = n ? x.email : mailbox,
      to = n ? mailbox : x.email;
    const filename =
      kind === 'Persönlich' && x.confirmed && x.rfq
        ? 'Anfrage-' + id + '.txt'
        : '';
    const file = filename
      ? 'RFQ-' +
        id +
        ' · ' +
        x.product +
        '\n01 · ' +
        x.part +
        ' · Rev. A\n02 · ' +
        x.part +
        ' · Rev. B\nWerkstoff ' +
        x.material +
        ' · Frist 14.01.2027'
      : '';
    const providerId = key + '|' + ref;
    const common = {
      ref,
      day,
      kind,
      providerId,
      manual: kind === 'Persönlich' && !x.confirmed,
      thread: key,
      original: event.source.original,
      folder: n ? 'Eingang' : 'Gesendet',
    };
    if (x.account.startsWith('IMAP')) {
      const literal = [
        'From: ' + from,
        'To: ' + to,
        'Subject: ' + subject,
        'Message-ID: <' + ref + '@office.invalid>',
        '',
        '' + body,
      ].join('\r\n');
      const [header, ...parts] = literal.split('\r\n\r\n');
      const fields = Object.fromEntries(
        header
          .split('\r\n')
          .map(
            (line) =>
              [
                line.slice(0, line.indexOf(':')),
                line.slice(line.indexOf(':') + 2),
              ] as const,
          ),
      );
      const attachment = Buffer.from(file, 'utf8').toString('base64');
      return {
        ...common,
        from: fields.From,
        to: fields.To,
        subject: fields.Subject,
        body: parts.join('\r\n\r\n'),
        filename,
        file: Buffer.from(attachment, 'base64').toString('utf8'),
      };
    }
    const json = {
      sender: { emailAddress: { address: from } },
      toRecipients: [{ emailAddress: { address: to } }],
      subject,
      body: { content: body },
      attachments: filename
        ? [
            {
              name: filename,
              contentBytes: Buffer.from(file).toString('base64'),
            },
          ]
        : [],
    };
    const a = json.attachments[0];
    return {
      ...common,
      from: json.sender.emailAddress.address,
      to: json.toRecipients[0].emailAddress.address,
      subject: json.subject,
      body: json.body.content,
      filename: a?.name || '',
      file: a ? Buffer.from(a.contentBytes, 'base64').toString('utf8') : '',
    };
  });
}
