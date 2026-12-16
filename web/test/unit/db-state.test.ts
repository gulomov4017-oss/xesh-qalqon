import { describe, expect, it } from 'vitest';

import { licenceFiles } from '../../src/ui/db-state';

describe('licenceFiles', () => {
  it('knows the published sources', () => {
    expect(licenceFiles('EMBER2024')).toEqual({ notice: 'db/NOTICE.txt', licence: 'db/LICENSE-EMBER2024.txt' });
    expect(licenceFiles('SAMPLE')).toBeUndefined();
  });

  it('finds nothing for names of Object members (the source is untrusted text)', () => {
    for (const source of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '']) {
      expect(licenceFiles(source), source).toBeUndefined();
    }
  });
});
