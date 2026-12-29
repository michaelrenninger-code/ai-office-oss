export function websiteHost(value: string) {
  const raw = value.trim();
  if (!raw || /[@\\\s]/.test(raw)) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    const host = url.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/\.$/, '');
    return !url.port &&
      host.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
      !/(^|\.)(localhost|internal|local|test|invalid|example)$/.test(host)
      ? host
      : '';
  } catch {
    return '';
  }
}
