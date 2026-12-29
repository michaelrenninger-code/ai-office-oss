import { describe, expect, it } from 'vitest';
import {
  designRecordPath,
  designReturnPath,
} from '../../client/components/crm/design-return.js';

describe('design source records', () => {
  it.each(['/companies', '/contacts'] as const)(
    'keeps the record and tab for %s',
    (parent) => {
      for (const suffix of ['', '/contact-12', '/contact-12/history']) {
        const path = parent + suffix;
        const params = new URLSearchParams(designRecordPath(path));
        expect(designReturnPath(parent, params)).toBe(path);
      }
      expect(designReturnPath(parent, new URLSearchParams())).toBe(parent);
    },
  );
  it('only accepts local entity-specific record and tab references', () => {
    for (const path of [
      '/tasks/1',
      '/companies/../tasks',
      '/contacts/x/detail/more',
      '/contacts/x?q=hidden',
    ])
      expect(designRecordPath(path)).toBeUndefined();
    for (const query of [
      'subject=companies&record=1',
      'subject=contacts&record=../tasks',
      'subject=contacts&record=x&tab=..',
      'subject=contacts&record=x&tab=%2Fother',
    ])
      expect(designReturnPath('/contacts', new URLSearchParams(query))).toBe(
        '/contacts',
      );
  });
});
