// A design bookmark may refer to a record, never to an arbitrary redirect.
// Keep filters and draft contents in the source tab. Route grants and record
// authorization still apply when opening the reference again.
export function designRecordPath(pathname: string) {
  const match =
    /^\/(companies|contacts)(?:\/([a-zA-Z0-9_-]{1,128})(?:\/([a-zA-Z0-9_-]{1,64}))?)?\/?$/u.exec(
      pathname,
    );
  if (!match) return;
  const [, subject, record, tab] = match;
  return { subject, ...(record ? { record } : {}), ...(tab ? { tab } : {}) };
}

export function designReturnPath(
  parent: '/companies' | '/contacts',
  params: URLSearchParams,
) {
  const record = params.get('record');
  const tab = params.get('tab');
  if (
    params.get('subject') !== parent.slice(1) ||
    !record ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(record) ||
    (tab !== null && !/^[a-zA-Z0-9_-]{1,64}$/u.test(tab))
  )
    return parent;
  return parent + '/' + record + (tab ? '/' + tab : '');
}
