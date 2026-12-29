export const useCrmText = () => ({
  language: 'de-DE',
  text: (key: string) =>
    ({
      trialDay: 'Tag im Test',
      trialFile: 'Datei',
      trialFileSource: 'Quellordner',
      desk_reset: 'Zurücksetzen',
    })[key] ?? key,
});

export const useCrmApi =
  () => async (path: string, method: string, body?: unknown) => {
    const response = await fetch('/' + path, {
      method,
      body: JSON.stringify(body),
    });
    if (!response.ok) throw Error('Rejected test request');
    return response.json();
  };
