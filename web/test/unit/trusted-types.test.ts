import { describe, expect, it } from 'vitest';

import { checkScriptUrl, ScriptUrlRefused } from '../../src/security/trusted-types';

const BASE = 'https://xq.example/xesh-qalqon/index.html';

describe('checkScriptUrl', () => {
  it('resolves this site’s own scripts', () => {
    expect(checkScriptUrl('assets/scan.worker-abc.js', BASE)).toBe('https://xq.example/xesh-qalqon/assets/scan.worker-abc.js');
    expect(checkScriptUrl('./sw.js', BASE)).toBe('https://xq.example/xesh-qalqon/sw.js');
    expect(checkScriptUrl('https://xq.example/xesh-qalqon/sw.js', BASE)).toBe('https://xq.example/xesh-qalqon/sw.js');
  });

  it('refuses everything else', () => {
    for (const bad of [
      'https://evil.example/sw.js',
      '//evil.example/sw.js',
      'http://xq.example/xesh-qalqon/sw.js', // other scheme = other origin
      'https://user:pw@xq.example/sw.js',
      'data:text/javascript,alert(1)',
      'blob:https://xq.example/0b5c3a1e-0000-4000-8000-000000000000',
      // eslint-disable-next-line no-script-url -- an input that must be refused
      'javascript:alert(1)',
      'http://[::1',
    ]) {
      expect(() => checkScriptUrl(bad, BASE), bad).toThrow(ScriptUrlRefused);
    }
  });
});
